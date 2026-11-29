'use strict';
// 夜间批处理：cron 三班（北京 20:00/00:00/04:00 → UTC 12:00/16:00/20:00）调用 processTextBatch。
// 每班 ≤500 条、50 条/请求、每条截断 2000 字——缓存前缀只计一次，摊薄 50 条。
// 结果应用：pass → ai_approved；reject → ai_rejected + remove_content（AI 不下 warn，误伤虚构世界观内容时人工可恢复）；
//   escalate / severity≥2 / confidence<0.7 → needs_human（AI 只粗筛，人工兜底）。
// 降级（绝不硬下线）：预算耗尽 → 全部 needs_human；批次重试 3 次仍败 → needs_human；
//   图像 IMS 未配置/5xx/超时 → needs_human（图像不先发后审，默认不上线）。
// v2 差异：resolveItem 的 actor 'admin' → 'staff'（D4）。

const { applyDecision, releasePendingPost } = require('./pipeline');
const { readModerationPreview } = require('./preview');
const { FLASH, buildHandoff, moderationEnabled } = require('./handoff');
const { articleSources, classifyImages, prepareImages, isVideoSource, videoPoints } = require('./flash-vision');
const textClient = require('./text');

const BATCH_MAX = 500;    // 每班上限
const CHUNK_SIZE = 50;    // 一条请求审一批
const TEXT_TRUNC = 2000;  // 每条截断（DeepSeek 输入上限保护 + 成本钳制）

// AI 结果 → 本地判定：reject 即下架；pass 需 severity<2 且 confidence≥0.7，否则人工
function toVerdict(r) {
  if (r.verdict === 'reject' && r.confidence >= 0.7) return 'reject';
  if (r.verdict === 'pass' && r.severity < 2 && r.confidence >= 0.7) return 'approve';
  return 'needs_human';
}

function markNeedsHuman(db, item, reasonCode, info) {
  const handoff = buildHandoff(reasonCode, info);
  db.prepare("UPDATE moderation_items SET status = ?, ai_result = ? WHERE id = ? AND status NOT IN ('human_approved','human_rejected')")
    .run('needs_human', JSON.stringify({ reasonCode, handoff }), item.id);
  return { verdict: 'needs_human' };
}

const FLASH_BUDGET_RATES = { in: 0.30 * 7.2, cached: 0.006 * 7.2, out: 1.20 * 7.2 };
function recordFlash(budget, feature, usage, meta = {}) {
  budget.record(feature, usage, {
    ...meta, provider: 'deepseek', rates: FLASH_BUDGET_RATES,
    priceSnapshot: { rates: FLASH_BUDGET_RATES, provider: 'deepseek', model: FLASH, estimatedAtPeak: true, usdCny: 7.2 },
  });
}

// 单条判定落库 + 副作用（媒体帖 approve → 上线；reject → 下架）
function resolveItem(db, cfg, item, verdictInfo, actor) {
  const { verdict, reasonCode, labels, severity } = verdictInfo;
  const iso = new Date().toISOString();
  const aiResult = JSON.stringify({ verdict, reasonCode, labels, severity, actor });
  const actorType = actor === 'admin' ? 'staff' : 'ai'; // v2：admin 主体 = staff
  if (verdict === 'approve') {
    const result = db.prepare("UPDATE moderation_items SET status = ?, ai_result = ?, resolved_at = ? WHERE id = ? AND status NOT IN ('human_approved','human_rejected')")
      .run(actorType === 'staff' ? 'human_approved' : 'ai_approved', aiResult, iso, item.id);
    if (result.changes && item.target_type === 'post') releasePendingPost(db, item.target_id, iso);
    return;
  }
  if (verdict === 'reject') {
    const result = db.prepare("UPDATE moderation_items SET status = ?, ai_result = ?, resolved_at = ? WHERE id = ? AND status NOT IN ('human_approved','human_rejected')")
      .run(actorType === 'staff' ? 'human_rejected' : 'ai_rejected', aiResult, iso, item.id);
    if (result.changes) applyDecision(db, cfg, { itemId: item.id, action: 'remove_content', actor: actorType, reasonCode });
    return;
  }
  const reason = reasonCode === 'parse_miss' ? reasonCode :
    verdictInfo.confidence < 0.7 ? 'low_confidence' : severity >= 2 ? 'rule_review' : 'ai_escalate';
  markNeedsHuman(db, item, reason, {
    model: FLASH, confidence: verdictInfo.confidence, summary: verdictInfo.reviewSummary,
    points: verdictInfo.uncertainPoints,
  });
}

// 通用文字处理：预算预检 → 50 条/请求 → 记账 + 逐条落库。rows 已按优先级排序。
async function processItems(ctx, rows, batchId) {
  const db = ctx.db;
  const cfg = ctx.config;
  const budget = ctx.moderation.budget;
  if (!rows.length) return { processed: 0 };
  if (!moderationEnabled(cfg)) {
    for (const it of rows) markNeedsHuman(db, it, 'external_ai_disabled', { technical: true });
    return { processed: rows.length, degraded: true, externalAiDisabled: true };
  }
  if (!budget.canSpend('moderation_text', new Date().toISOString())) {
    for (const it of rows) markNeedsHuman(db, it, 'budget_exhausted', { technical: true }); // 降级：退 L0+人工
    return { processed: rows.length, degraded: true };
  }
  let processed = 0;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = [];
    for (const item of rows.slice(i, i + CHUNK_SIZE)) {
      const preview = readModerationPreview(db, item);
      const sources = item.target_type === 'article'
        ? articleSources(db.prepare('SELECT content_json FROM articles WHERE id = ?').pluck().get(item.target_id))
        : (preview?.media || []).map(({ source }, index) => ({ source, location: '附件 ' + (index + 1) }));
      if (sources.some(({ source }) => isVideoSource(source))) {
        markNeedsHuman(db, item, 'video_requires_human', { points: videoPoints(sources) });
        processed++;
        continue;
      }
      const content = preview ? [...new Set([preview.title, preview.description, preview.text].filter(Boolean))].join('\n') : '';
      if (!content) {
        markNeedsHuman(db, item, 'missing_content', { technical: true });
        processed++;
      } else {
        chunk.push({ id: item.id, text: content.slice(0, TEXT_TRUNC) });
      }
    }
    if (!chunk.length) continue;
    try {
      const { results, usage, latencyMs } = await textClient.classifyBatch(cfg, ctx.moderation.fetchImpl, chunk, batchId);
      recordFlash(budget, 'moderation_text', usage, { batchId, latencyMs });
      for (const r of results) {
        const item = rows.find(x => x.id === r.id);
        if (!item) continue;
        resolveItem(db, cfg, item, { ...r, verdict: toVerdict(r) }, 'ai');
        processed++;
      }
    } catch (err) {
      console.error('[moderation] 批次失败 → needs_human:', err.message);
      for (const c of chunk) {
        const item = rows.find(x => x.id === c.id);
        if (item) markNeedsHuman(db, item, 'batch_failed', { model: FLASH, technical: true });
      }
      processed += chunk.length;
    }
  }
  return { processed };
}

function batchIdOf(prefix) {
  return prefix + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
}

// 三班入口：取全部 queued 文字项（优先级高的先审）
async function processTextBatch(ctx) {
  const rows = ctx.db.prepare("SELECT * FROM moderation_items WHERE kind = 'text' AND status = 'queued' "
    + 'ORDER BY priority DESC, created_at LIMIT ?').all(BATCH_MAX);
  return processItems(ctx, rows, batchIdOf('TB-'));
}

// 即时通道（举报高优先级 / 新号首发）：单条走同一管线
async function processImmediate(ctx, itemId) {
  const item = ctx.db.prepare("SELECT * FROM moderation_items WHERE id = ?").get(itemId);
  if (!item || item.status !== 'queued') return { processed: 0 };
  return processItems(ctx, [item], batchIdOf('IM-'));
}


const activeImages = new Set();

async function processImageItem(ctx, item) {
  const db = ctx.db;
  const cfg = ctx.config;
  if (activeImages.has(item.id)) return { verdict: 'running' };
  activeImages.add(item.id);
  try {
    const preview = readModerationPreview(db, item);
    const sources = (preview?.media || []).map(({ source, managedSource }, i) => ({ source: managedSource || source, location: '附件 ' + (i + 1) }));
    if (sources.some(({ source }) => isVideoSource(source))) {
      return markNeedsHuman(db, item, 'video_requires_human', { points: videoPoints(sources) });
    }
    if (!moderationEnabled(cfg)) return markNeedsHuman(db, item, 'external_ai_disabled', { technical: true });
    const budget = ctx.moderation.budget;
    if (!budget.canSpend('moderation_image', new Date().toISOString())) {
      return markNeedsHuman(db, item, 'budget_exhausted', { technical: true });
    }
    const { parts, points } = await prepareImages(sources, cfg.uploadDir, ctx);
    if (!parts.length) {
      return markNeedsHuman(db, item, sources.length ? 'media_unverified' : 'missing_content', { points, technical: true });
    }
    const started = Date.now();
    try {
      const result = await classifyImages(cfg, ctx.moderation.fetchImpl, { id: item.id, text: preview.text }, parts);
      recordFlash(budget, 'moderation_image', result.usage, { batchId: item.batch_id, latencyMs: Date.now() - started });
      const review = result.review;
      const verdict = toVerdict(review);
      if (points.length && verdict !== 'reject') {
        return markNeedsHuman(db, item, 'media_unverified', {
          model: FLASH, confidence: review.confidence, summary: review.reviewSummary,
          points: (Array.isArray(review.uncertainPoints) ? review.uncertainPoints : []).concat(points),
        });
      }
      resolveItem(db, cfg, item, { ...review, verdict }, 'ai');
      return { verdict };
    } catch {
      return markNeedsHuman(db, item, 'vision_failed', { model: FLASH, points, technical: true });
    }
  } finally {
    activeImages.delete(item.id);
  }
}

module.exports = { processTextBatch, processImmediate, processImageItem, processItems, resolveItem, markNeedsHuman, recordFlash, toVerdict, BATCH_MAX, CHUNK_SIZE };

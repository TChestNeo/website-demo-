'use strict';
// 文章（P6）：POST 直接 status='published'（2026-09-15 用户令去除「提交审核」段——
// 原 P7 管线从未接文章，pending 恒卡死；遗留 pending 由迁移 022 转 published）。
// GET 列表公开仅 published + 本人全部状态（遗留 pending 防御口径保留）；
// GET /:id 完整内容仅 published 或本人。content_json 存编辑器 draft 整体 JSON（零适配）。
// v0.2.55.0（用户「把文章的前端做好……搜索不到我发布过的文章」钦定：只搜文章/首页混入/普通阅读页/
// 点赞+收藏+评论）：GET /api/articles 加 q 标题模糊搜索（公开只搜 published）；meta 加 authorName 联查；
// 新增文章评论 GET/POST /api/articles/:id/comments（独立表 article_comments，见迁移 028）。

const { HttpError, sendJson, readJson } = require('../../http');
const { createContentTransfers } = require('../../fc-content-transfer');
const { assertStorageWritable } = require('../../fc-storage-pressure');
const { requireSession, authenticate } = require('../../middleware/auth');
const { requireTier } = require('../../tiers');
const { requiredEdgeTier } = require('../../fc-edge-access');
const { validateExtensionCards, personalPreviews } = require('../../fc-extension-cards');
const { replaceArticleImages, assertImageSources } = require('../../image-asset-access');
const { hasChangedCardBackgroundCodes } = require('../../fc-background-code');
const { insertWithId, pad6 } = require('../../ids');
const { canManageArticle, requireTeamPerm } = require('../../team-perms');
const { createModerationItem, l0Screen, applyDecision } = require('../../moderation/pipeline');
const { hashOf } = require('../../moderation/rules');
const { FLASH, buildHandoff, moderationEnabled } = require('../../moderation/handoff');
const { articleSources, isVideoSource, videoPoints, prepareImages } = require('../../moderation/flash-vision');
const { recordFlash } = require('../../moderation/queue');
const { gainTeamXp, loseTeamXp } = require('./team-xp'); // v10.28.52.0 团队 XP（发布/删除作品）
const { reviewArticle, smartSearch, extractArticleText } = require('../../ai/article-review'); // v0.2.59.23 审核+简介；v0.2.59.28 智能搜索

const MAX_TITLE = 120;
const INLINE_BYTES = 4 * 1024 * 1024 + 1024;
const MAX_COMMENT_LEN = 2000; // 与帖子评论同口径（social.js MAX_COMMENT_LEN）

// 获得类经验（social.js 模块内同名函数的小份拷贝——文章被评论 +10 同帖子口径；amount 未配置 = 不记）
function gainXp(c, userId, key) {
  const n = (((c.config || {}).xp || {}).gained || {})[key];
  if (!userId || !n) return;
  c.db.prepare('UPDATE users SET xp_gained = xp_gained + ? WHERE id = ?').run(n, userId);
}

function meta(db, row) {
  const author = db.prepare('SELECT display_name FROM users WHERE id = ?').get(row.author_id);
  return {
    id: row.id, title: row.title, status: row.status, authorId: row.author_id,
    authorName: author ? author.display_name : 'Anonymous',
    createdAt: row.created_at, updatedAt: row.updated_at,
    summary: row.summary || null, // v0.2.59.23 简介（DeepSeek Flash 发布时生成）
    viewCount: row.view_count || 0, // v0.2.59.28 排序「最热」用（与 /:id 同口径）
  };
}

// v0.2.59.23 发布时 DeepSeek Flash 审核 + 简介 + 检索摘要（违规拒绝；AI 故障/超时静默放行）
async function reviewAndSummarize(ctx, title, contentJson, userId, teamId) {
  const sources = articleSources(contentJson);
  const kind = sources.length ? 'image' : 'text';
  const text = extractArticleText(contentJson);
  const result = { violated: false, summary: null, searchBlob: null, kind, hold: false, handoff: null, approved: false };
  const transfer = (reason, info, hold) => ({ ...result, hold, handoff: buildHandoff(reason, info) });
  if (sources.some(({ source }) => isVideoSource(source))) {
    return transfer('video_requires_human', { points: videoPoints(sources) }, true);
  }
  const budget = ctx.moderation.budget;
  const feature = kind === 'image' ? 'moderation_image' : 'moderation_text';
  if (!moderationEnabled(ctx.config)) return transfer('external_ai_disabled', { technical: true }, Boolean(sources.length));
  if (!budget.canSpend(feature, new Date().toISOString())) {
    return transfer('budget_exhausted', { technical: true }, Boolean(sources.length));
  }

  assertImageSources(ctx.db, sources, userId, teamId);
  const { parts, points } = await prepareImages(sources, ctx.config.uploadDir, ctx);
  const started = Date.now();
  assertImageSources(ctx.db, sources, userId, teamId);
  try {
    const assessed = await reviewArticle(ctx, title, text, parts);
    recordFlash(budget, feature, assessed.usage, { latencyMs: Date.now() - started });
    result.violated = assessed.violated;
    result.summary = assessed.summary;
    result.searchBlob = assessed.searchBlob;
    const uncertain = assessed.escalate || (assessed.confidence !== null && assessed.confidence < 0.7);
    if (uncertain || points.length) {
      if (uncertain) result.violated = false;
      return transfer(uncertain ? 'ai_escalate' : 'media_unverified', {
        model: FLASH, confidence: assessed.confidence, summary: assessed.reviewSummary,
        points: (Array.isArray(assessed.uncertainPoints) ? assessed.uncertainPoints : []).concat(points),
      }, true);
    }
    result.approved = !result.violated;
    return result;
  } catch {
    return transfer(kind === 'image' ? 'vision_failed' : 'batch_failed', { model: FLASH, technical: true, points }, Boolean(sources.length));
  }
}

function saveArticleHandoff(db, id, previousId, title, contentJson, review, now) {
  const previous = previousId && db.prepare("SELECT id FROM moderation_items WHERE id = ? AND target_type = 'article' AND target_id = ? AND status IN ('needs_human','ai_approved')").get(previousId, id);
  if (!review.handoff && !review.approved) return null;
  const hash = hashOf(title + '\n' + contentJson);
  const status = review.handoff ? 'needs_human' : 'ai_approved';
  const stored = JSON.stringify(review.handoff
    ? { handoff: review.handoff, reasonCode: review.handoff.reasonCode }
    : { model: FLASH, verdict: 'approve' });
  const itemId = previous?.id || createModerationItem(db, { kind: review.kind, targetType: 'article', targetId: id, contentHash: hash, status });
  db.prepare('UPDATE moderation_items SET content_hash = ?, kind = ?, status = ?, ai_result = ?, created_at = ?, resolved_at = ? WHERE id = ?')
    .run(hash, review.kind, status, stored, now, review.handoff ? null : now, itemId);
  return itemId;
}

function commentRow(db, row) {
  const author = db.prepare('SELECT id, display_name, avatar_url FROM users WHERE id = ?').get(row.author_id);
  return {
    id: row.id,
    articleId: row.article_id,
    authorId: row.author_id,
    authorName: author ? author.display_name : 'Anonymous',
    avatarUrl: author ? author.avatar_url : null,
    content: row.content,
    status: row.status, // 前端据此提示「内容违反社区规则，已被拦截」
    createdAt: row.created_at,
  };
}

// 静默鉴权：登录返回用户行，未登录/封禁返回 null（匿名可读公开列表）
function softUser(db, req, res, ctx) {
  try { return authenticate(db, req, res, ctx); } catch (e) { return null; }
}

function validateArticleStyles(ctx, user, content, previous) {
  validateExtensionCards(ctx.db, user.id, content, previous);
  const edgeTier = requiredEdgeTier(content, previous);
  if (edgeTier) requireTier(ctx.db, ctx.config, user, edgeTier,
    edgeTier === 'premium' ? '自定义边缘需要 Premium 或以上订阅' : '官方边缘需要 Plus 或以上订阅');
  if (hasChangedCardBackgroundCodes(content, previous)) {
    requireTier(ctx.db, ctx.config, user, 'basic', '代码背景需要 Plus 或更高套餐');
  }
}

function register(router, ctx) {
  const db = ctx.db;
  const transfers = createContentTransfers(db);
  const checkSpace = (response, contentJson) => assertStorageWritable({ path: db.name || ctx.config.databasePath,
    expectedBytes: 32768 + 3 * Buffer.byteLength(contentJson), response });
  const scope = 'publication';
  transfers.routes(router, '/api/articles/uploads',
    (req, res) => [authenticate(db, req, res, ctx).id, scope], ctx.limiter);

  async function publication(req, userId, operation) {
    const transfer = transfers.read(await readJson(req, INLINE_BYTES), userId, scope, operation);
    if (!transfer.prior && (!transfer.body || typeof transfer.body !== 'object' || Array.isArray(transfer.body))) {
      throw new HttpError('VALIDATION', 'Invalid article body.');
    }
    return transfer;
  }

  router.add('POST', '/api/articles', requireSession(async (req, res, c) => {
    const w = (ctx.config.rateLimits || {}).articleWrite || { max: 10, windowMs: 3600000 };
    if (!ctx.limiter('art:user:' + c.user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '发布过于频繁');
    const transfer = await publication(req, c.user.id, 'publish:create');
    if (transfer.prior) return sendJson(res, 200, transfer.prior);
    const { body } = transfer;
    const title = String(body.title || '').trim();
    if (!title || title.length > MAX_TITLE) throw new HttpError('VALIDATION', `标题需 1-${MAX_TITLE} 字`);
    let contentJson = typeof body.contentJson === 'string'
      ? body.contentJson : JSON.stringify(body.contentJson || {});
    checkSpace(res, contentJson);
    validateArticleStyles(ctx, c.user, contentJson);
    // v0.2.59.23 DeepSeek Flash 审核 + 简介（违规拒绝；AI 故障静默放行）
    contentJson = personalPreviews(contentJson);
    // v10.28.52.0 团队频道发布（团队模式发布云端文章）+ v0.2.59.x 发布身份：
    // 显式 publishAs（personal|team，缺省 400）；team 需 teamId + team.publish 权限。
    const publishAs = String(body.publishAs || '');
    if (publishAs !== 'personal' && publishAs !== 'team') throw new HttpError('VALIDATION', '请选择发布身份');
    const teamId = publishAs === 'team' ? String(body.teamId || '').slice(0, 64) : null;
    if (publishAs === 'team' && !teamId) throw new HttpError('VALIDATION', '请选择发布团队');
    if (teamId) requireTeamPerm(db, teamId, c.user.id, 'team.publish');
    const review = await reviewAndSummarize(ctx, title, contentJson, c.user.id, teamId);
    if (review.violated) throw new HttpError('MODERATION', '内容疑似违规，请修改后重试');
    const iso = new Date().toISOString();
    const status = review.hold ? 'pending' : 'published';
    const response = db.transaction(() => {
      const user = authenticate(db, req, res, c);
      if (teamId) requireTeamPerm(db, teamId, user.id, 'team.publish');
      const prior = transfers.check(transfer);
      if (prior) return prior;
      validateArticleStyles(ctx, user, body.contentJson);
      const created = insertWithId(db, 'articles', ['author_id', 'team_id', 'title', 'content_json', 'summary', 'search_blob', 'status', 'created_at', 'updated_at'],
        [user.id, teamId, title, contentJson, review.summary, review.searchBlob, status, iso, iso], (s) => 'ART-' + pad6(s));
      replaceArticleImages(db, created.id, contentJson, user.id, teamId);
      const itemId = saveArticleHandoff(db, created.id, null, title, contentJson, review, iso);
      if (itemId) db.prepare('UPDATE articles SET moderation_item_id = ? WHERE id = ?').run(itemId, created.id);
      if (teamId) gainTeamXp(c, teamId, 'upload');
      const reply = { article: { id: created.id, title, status, createdAt: iso } };
      transfers.complete(transfer, reply);
      return reply;
    }).immediate();
    sendJson(res, 200, response);
  }));

  router.add('GET', '/api/articles', (req, res) => {
    const user = softUser(db, req, res, ctx);
    const q = String(req.query.q || '').trim().slice(0, 120);
    // v0.2.59.x 团队频道过滤：?teamId= 仅返回该团队作品（服务端按 team_id 授权过滤；非成员 403）
    const teamId = req.query.teamId ? String(req.query.teamId).slice(0, 64) : null;
    if (teamId) {
      if (!user) throw new HttpError('FORBIDDEN', '请先登录');
      // 读侧：团队成员即可查看团队作品（写入侧才需要 team.publish）
      const { memberAccess } = require('../../team-perms');
      if (!memberAccess(db, teamId, user.id).memberRow) throw new HttpError('FORBIDDEN', '你不是该团队成员');
      const rows = db.prepare("SELECT * FROM articles WHERE team_id = ? AND (status = 'published' OR author_id = ?) ORDER BY seq DESC LIMIT 100")
        .all(teamId, user.id);
      sendJson(res, 200, { articles: rows.map((r) => meta(db, r)), teamId });
      return;
    }
    // v0.2.59.28 排序：sort=hot → 浏览量降序（「最新/最热」切换）；默认最新（seq DESC）
    const orderBy = String(req.query.sort || '') === 'hot' ? 'view_count DESC, seq DESC' : 'seq DESC';
    if (q) {
      // v0.2.55.0：标题模糊搜索（LIKE 大小写不敏感；% 与 _ 通配转义防注入语义）。公开只搜 published。
      // v0.2.59.28：简介与检索摘要一并入匹配（关键词搜索更全）
      const like = '%' + q.replace(/[%_\\]/g, (ch) => '\\' + ch) + '%';
      const rows = db.prepare("SELECT * FROM articles WHERE status = 'published' AND (title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR search_blob LIKE ? ESCAPE '\\') ORDER BY " + orderBy + " LIMIT 50").all(like, like, like);
      sendJson(res, 200, { articles: rows.map((r) => meta(db, r)) });
      return;
    }
    const rows = user
      ? db.prepare("SELECT * FROM articles WHERE status = 'published' OR author_id = ? ORDER BY " + orderBy + " LIMIT 100").all(user.id)
      : db.prepare("SELECT * FROM articles WHERE status = 'published' ORDER BY " + orderBy + " LIMIT 100").all();
    sendJson(res, 200, { articles: rows.map((r) => meta(db, r)) });
  });

  // v0.2.59.28 智能搜索（用户「开启智能搜索的情况下描述文章来获取搜索目标」）：
  // 自然语言查询 + 已发布文章的标题/简介/检索摘要 → DeepSeek Flash 语义排序。
  // 降级：无 key / AI 故障 / 超时 → 关键词回退（标题/简介/摘要 LIKE），永不 500。
  router.add('POST', '/api/articles/search/smart', requireSession(async (req, res, c) => {
    const user = requireTier(db, ctx.config, c.user, 'basic', '智能搜索需要 Plus 或以上订阅');
    const w = (ctx.config.rateLimits || {}).smartSearch || { max: 10, windowMs: 60000 };
    if (!ctx.limiter('artsmart:user:' + user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '智能搜索太频繁，请稍候再试');
    const body = await readJson(req, 8 * 1024);
    const q = String(body.q || '').trim().slice(0, 300);
    if (!q) throw new HttpError('VALIDATION', '请输入搜索描述');
    const rows = db.prepare("SELECT * FROM articles WHERE status = 'published' ORDER BY seq DESC LIMIT 60").all();
    if (!rows.length) { sendJson(res, 200, { articles: [], smart: true, degraded: false }); return; }
    let ranked = null;
    let degraded = false;
    try {
      ranked = await smartSearch(ctx, q, rows);
      if (!ranked.length) degraded = true; // AI 判「无相关」= 语义空结果
    } catch (e) {
      degraded = true;
      ranked = null;
    }
    // v0.2.59.28.1：空数组也是「未命中」——AI 空结果同样走关键词回退（!ranked 对 [] 恒 false 的坑）
    if ((!ranked || !ranked.length) && degraded) {
      // 降级关键词回退（AI 不可用或未命中）
      const like = '%' + q.replace(/[%_\\]/g, (ch) => '\\' + ch) + '%';
      ranked = db.prepare("SELECT * FROM articles WHERE status = 'published' AND (title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR search_blob LIKE ? ESCAPE '\\') ORDER BY seq DESC LIMIT 20").all(like, like, like);
      degraded = true;
    }
    sendJson(res, 200, { articles: ranked.map((r) => meta(db, r)), smart: true, degraded });
  }));

  router.add('GET', '/api/articles/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM articles WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError('NOT_FOUND', '文章不存在');
    const user = softUser(db, req, res, ctx);
    if (row.status !== 'published' && (!user || user.id !== row.author_id)) {
      throw new HttpError('NOT_FOUND', '文章不存在'); // 未发布文章对非本人不可见（口径统一 404）
    }
    // v0.2.52.0：浏览自增（镜像 posts 口径）+ 实时互动字段。死计数列 like_count/favorite_count
    // 继续零读写（实时 count 与帖子口径一致，不双账）；likedByMe 复用 softUser，匿名恒 false。
    db.prepare('UPDATE articles SET view_count = view_count + 1 WHERE id = ?').run(row.id);
    const fresh = db.prepare('SELECT * FROM articles WHERE id = ?').get(row.id);
    const likeCount = db.prepare("SELECT count(*) AS n FROM content_likes WHERE target_type = 'article' AND target_id = ?").get(row.id).n;
    const favoriteCount = db.prepare("SELECT count(*) AS n FROM favorites WHERE target_type = 'article' AND target_id = ?").get(row.id).n;
    const likedByMe = user
      ? !!db.prepare("SELECT 1 FROM content_likes WHERE user_id = ? AND target_type = 'article' AND target_id = ?").get(user.id, row.id)
      : false;
    const favoritedByMe = user
      ? !!db.prepare("SELECT 1 FROM favorites WHERE user_id = ? AND target_type = 'article' AND target_id = ?").get(user.id, row.id)
      : false;
    sendJson(res, 200, {
      article: {
        ...meta(db, fresh), contentJson: JSON.parse(fresh.content_json),
        canEdit: Boolean(user && canManageArticle(db, fresh, user.id)),
        viewCount: fresh.view_count, likeCount, favoriteCount, likedByMe, favoritedByMe,
      },
    });
  });

  // v0.2.55.1: PUT 更新（本人）——编辑器「已发布文章再发布 = 更新原文章」，不再重复建文
  // （用户「为什么我点击public时他只是复制出新的一个文章？而不是发布？」）
  // 更新/删除团队名下内容的权限（v0.2.59.x）：
  //   作者本人（且仍具 team.publish）或拥有 team.content.manage 的成员；个人文章 = 作者本人（旧口径不变）。
  router.add('PUT', '/api/articles/:id', requireSession(async (req, res, c) => {
    const transfer = await publication(req, c.user.id, 'publish:update:' + req.params.id);
    const { body } = transfer;
    const draftPublisher = body?.draftPublisher;
    if (draftPublisher !== undefined && (typeof draftPublisher !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(draftPublisher))) {
      throw new HttpError('VALIDATION', '发布身份无效');
    }
    const checkArticle = (userId) => {
      const article = db.prepare('SELECT * FROM articles WHERE id = ?').get(req.params.id);
      if (!article || (draftPublisher && (article.author_id !== userId || (article.team_id || 'personal') !== draftPublisher))) {
        throw new HttpError('NOT_FOUND', '文章不存在');
      }
      if (!canManageArticle(db, article, userId)) {
        throw new HttpError('FORBIDDEN', article.team_id ? '你无权修改该团队作品' : '只能修改自己的文章');
      }
      return article;
    };
    const row = checkArticle(c.user.id);
    if (transfer.prior) return sendJson(res, 200, transfer.prior);
    const title = String(body.title || '').trim();
    if (!title || title.length > MAX_TITLE) throw new HttpError('VALIDATION', `标题需 1-${MAX_TITLE} 字`);
    let contentJson = typeof body.contentJson === 'string'
      ? body.contentJson : JSON.stringify(body.contentJson || {});
    checkSpace(res, contentJson);
    validateArticleStyles(ctx, c.user, contentJson, row.content_json);
    // v0.2.59.23 DeepSeek Flash 审核 + 简介（违规拒绝；AI 故障静默放行）
    contentJson = personalPreviews(contentJson);
    const review = await reviewAndSummarize(ctx, title, contentJson, c.user.id, row.team_id);
    if (review.violated) throw new HttpError('MODERATION', '内容疑似违规，请修改后重试');
    const iso = new Date().toISOString();
    const response = db.transaction(() => {
      const user = authenticate(db, req, res, c);
      const current = checkArticle(user.id);
      const prior = transfers.check(transfer);
      if (prior) return prior;
      if (current.updated_at !== row.updated_at || current.title !== row.title ||
          current.content_json !== row.content_json || current.status !== row.status ||
          current.moderation_item_id !== row.moderation_item_id) {
        throw new HttpError('CONFLICT', '文章状态已更新，请刷新后重试');
      }
      validateArticleStyles(ctx, user, body.contentJson, current.content_json);
      const itemId = saveArticleHandoff(db, row.id, current.moderation_item_id, title, contentJson, review, iso);
      let next = current.status;
      if (review.hold && next === 'published') next = 'pending';
      else if (review.approved && next === 'pending' && current.moderation_item_id) next = 'published';
      db.prepare('UPDATE articles SET title = ?, content_json = ?, summary = ?, search_blob = ?, status = ?, moderation_item_id = ?, updated_at = ? WHERE id = ?')
        .run(title, contentJson, review.summary, review.searchBlob, next, itemId, iso, row.id);
      replaceArticleImages(db, row.id, contentJson, user.id, current.team_id);
      const reply = { article: { id: row.id, title, status: next, updatedAt: iso } };
      transfers.complete(transfer, reply);
      return reply;
    }).immediate();
    sendJson(res, 200, response);
  }));

  // v0.2.55.1: DELETE 删除（本人）——FC 列表云端文章删除按钮（用户「我在FC里无法删除我创建的文章没有删除按钮」）。
  // article_comments FK 级联随删；content_likes/favorites 无 FK 的互动行顺手清（防孤儿脏数据）。
  router.add('DELETE', '/api/articles/:id', requireSession((req, res, c) => {
    const row = db.prepare('SELECT * FROM articles WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError('NOT_FOUND', '文章不存在');
    if (!canManageArticle(db, row, c.user.id)) {
      throw new HttpError('FORBIDDEN', row.team_id ? '你无权删除该团队作品' : '只能删除自己的文章');
    }
    db.transaction(() => {
      db.prepare("DELETE FROM content_likes WHERE target_type = 'article' AND target_id = ?").run(row.id);
      db.prepare("DELETE FROM favorites WHERE target_type = 'article' AND target_id = ?").run(row.id);
      db.prepare('DELETE FROM articles WHERE id = ?').run(row.id);
      if (row.team_id) loseTeamXp(c, row.team_id, 'upload'); // 删除团队作品 -24（少一个就收走）
    })();
    sendJson(res, 200, { deleted: true, id: row.id });
  }));

  // ── 文章评论（v0.2.55.0：一层结构无回复；先发后审 L0 同帖子评论口径）──
  router.add('GET', '/api/articles/:id/comments', (req, res) => {
    const art = db.prepare('SELECT id, status FROM articles WHERE id = ?').get(req.params.id);
    if (!art || art.status !== 'published') throw new HttpError('NOT_FOUND', '文章不存在或未公开');
    // 分页本轮不做（LIMIT 200 兜底，同帖子评论）
    const rows = db.prepare("SELECT * FROM article_comments WHERE article_id = ? AND status = 'visible' ORDER BY created_at ASC, seq ASC LIMIT 200").all(art.id);
    sendJson(res, 200, { comments: rows.map((r) => commentRow(db, r)) });
  });

  router.add('POST', '/api/articles/:id/comments', requireSession(async (req, res, c) => {
    const w = (ctx.config.rateLimits || {}).commentWrite || { max: 20, windowMs: 60000 };
    if (!ctx.limiter('acw:user:' + c.user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '评论过于频繁');
    const body = await readJson(req, 64 * 1024);
    const content = String(body.content || '').trim();
    if (!content || content.length > MAX_COMMENT_LEN) throw new HttpError('VALIDATION', `内容需 1-${MAX_COMMENT_LEN} 字符`);
    const art = db.prepare('SELECT * FROM articles WHERE id = ?').get(req.params.id);
    if (!art || art.status !== 'published') throw new HttpError('NOT_FOUND', '文章不存在或未公开');
    // 账号偏好跨设备生效：作者关闭评论后，其他用户不可评论；作者仍可在自己的文章下补充说明。
    if (art.author_id !== c.user.id) {
      const author = db.prepare('SELECT preferences FROM users WHERE id = ?').get(art.author_id);
      let preferences = {};
      if (author && author.preferences) {
        try { preferences = JSON.parse(author.preferences) || {}; } catch (e) { /* 坏 JSON 按无偏好处理 */ }
      }
      if (preferences.allow_comments === false) throw new HttpError('FORBIDDEN', '作者已关闭评论');
    }
    const iso = new Date().toISOString();
    // 处罚生效：禁言 / 发布受限（与帖子评论同口径）
    if (c.user.muted_until && c.user.muted_until > iso) throw new HttpError('RESTRICTED', '你已被禁言，暂时无法评论');
    if (c.user.rate_limited_until && c.user.rate_limited_until > iso) throw new HttpError('RESTRICTED', '发布频率受限，请稍后再试');
    // sha1 精确去重（24h 同作者同内容）——pipeline.isDuplicate 硬编码 posts 子查询，
    // 文章评论必须换表自写（复用会静默错查为帖重复）
    const hash = hashOf(content);
    const since = new Date(new Date(iso).getTime() - 24 * 3600 * 1000).toISOString();
    const dupN = db.prepare("SELECT count(*) AS n FROM moderation_items WHERE kind = 'text' AND content_hash = ? AND created_at > ? "
      + "AND target_id IN (SELECT id FROM article_comments WHERE author_id = ?)").get(hash, since, c.user.id).n;
    if (dupN > 0) throw new HttpError('RESTRICTED', '请勿重复发布相同内容');
    // L0 门禁同帖子纯文字口径：reject → removed+封号；hold → visible+l0_hold；pass → visible+queued 先发后审
    const l0 = l0Screen(content, ctx.moderation.blocklist);
    const commentStatus = l0.verdict === 'reject' ? 'removed' : 'visible';
    const { id } = insertWithId(db, 'article_comments', ['article_id', 'author_id', 'content', 'status', 'created_at'],
      [art.id, c.user.id, content, commentStatus, iso], (s) => 'ACM-' + pad6(s));
    // 获得评论 +10（removed 不记；自评不记）
    if (commentStatus !== 'removed' && art.author_id !== c.user.id) gainXp(c, art.author_id, 'comment');
    if (l0.verdict === 'reject') {
      const itemId = createModerationItem(db, {
        kind: 'text', targetType: 'article_comment', targetId: id, contentHash: hash,
        status: 'l0_hold', priority: 'high', ruleHits: l0.hits
      });
      applyDecision(db, ctx.config, { itemId, action: 'ban', actor: 'system', reasonCode: 'zero_tolerance', userId: c.user.id });
    } else if (l0.verdict === 'hold') {
      createModerationItem(db, {
        kind: 'text', targetType: 'article_comment', targetId: id, contentHash: hash,
        status: 'l0_hold', priority: 'normal', ruleHits: l0.hits
      });
    } else {
      createModerationItem(db, {
        kind: 'text', targetType: 'article_comment', targetId: id, contentHash: hash,
        status: 'queued', priority: 'normal', ruleHits: null
      });
    }
    const row = db.prepare('SELECT * FROM article_comments WHERE id = ?').get(id);
    sendJson(res, 200, { comment: commentRow(db, row), moderation: { verdict: l0.verdict, reasonCode: l0.reasonCode } });
  }));
}

module.exports = { register };

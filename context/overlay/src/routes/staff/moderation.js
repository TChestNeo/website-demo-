'use strict';
// Control Room 内容审核 staff 端点（v0.2.59.86 Phase 3）：
//   GET  /api/staff/moderation/queue?status&page        —— 待审队列（content.view；文本内容不含隐藏敏感列）
//   POST /api/staff/moderation/items/:id/decision       —— 队列决定（content.manage；写 → 审计 via applyDecision）
//   POST /api/staff/users/:id/penalty                   —— 用户处罚（users.manage；warn/mute/ban/restore/rate_limit/remove_content）
// 权限/审计/掩码全部服务端；前端不得传 staffId/roleId/价格/状态越权。

const { sendJson, HttpError, readJson } = require('../../http');
const { requirePerm } = require('../../middleware/staff-auth');
const { applyDecision, releasePendingPost, TARGET_TABLES } = require('../../moderation/pipeline');
const { readModerationPreview, readArticleMedia } = require('../../moderation/preview');
const { readDisplayBytes } = require('../public/image-assets');
const { getHandoff, handoffDocument } = require('../../moderation/handoff');
const { audit } = require('../../audit');
const { readReviewOverview, reviewWindow } = require('../../moderation/overview');
const { ACTIONS, listProfilePenalties, issueProfilePenalty, revokeProfilePenalty } = require('../../moderation/profile-penalties');

const PENALTY_ACTIONS = [...Object.keys(ACTIONS), 'restore', 'remove_content'];
const QUEUE_STATUS = ['l0_hold', 'queued', 'needs_human'];

function register(router, ctx) {
  const db = ctx.db;

  router.add('GET', '/api/staff/moderation/overview', requirePerm('content.view')((req, res) => {
    sendJson(res, 200, readReviewOverview(db, req.query.days === '30' ? 30 : 7));
  }));

  // 待审队列（纯读零审计；分页）
  router.add('GET', '/api/staff/moderation/queue', requirePerm('content.view')((req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    const requested = req.query.status;
    const status = QUEUE_STATUS.includes(requested) || ['ai_approved', 'human_approved'].includes(requested) ? requested : 'queued';
    const category = ['community', 'articles'].includes(req.query.category) ? req.query.category : null;
    const approved = requested === 'approved';
    const past = approved || status.endsWith('_approved');
    const group = category === 'articles' ? " AND target_type IN ('article','article_comment')" :
      category === 'community' ? " AND target_type NOT IN ('article','article_comment')" : '';
    const search = String(req.query.q || '').trim().slice(0, 120);
    const window = past && ['7', '30'].includes(req.query.days) ? reviewWindow(Number(req.query.days)) : null;
    const where = (approved ? "status IN ('ai_approved','human_approved')" : 'status = @status') + group
      + (window ? ' AND resolved_at >= @since AND resolved_at < @until' : '')
      + (search ? ` AND (
        instr(lower(id), lower(@query)) > 0 OR instr(lower(target_id), lower(@query)) > 0
        OR (target_type = 'article' AND EXISTS (SELECT 1 FROM articles WHERE id = target_id AND instr(lower(title), lower(@query)) > 0))
        OR (target_type = 'article_comment' AND EXISTS (SELECT 1 FROM article_comments c JOIN articles a ON a.id = c.article_id
          WHERE c.id = target_id AND (instr(lower(a.title), lower(@query)) > 0 OR instr(lower(c.content), lower(@query)) > 0)))
        OR (target_type = 'post' AND EXISTS (SELECT 1 FROM posts WHERE id = target_id AND instr(lower(content), lower(@query)) > 0))
      )` : '');
    const params = { ...(!approved && { status }), ...(search && { query: search }),
      ...(window && { since: window.since, until: window.until }) };
    const total = db.prepare('SELECT count(*) AS n FROM moderation_items WHERE ' + where).get(params).n;
    const order = past ? 'COALESCE(resolved_at, created_at) DESC, seq DESC' :
      "CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, created_at DESC, seq DESC";
    const rows = db.prepare(`SELECT * FROM moderation_items WHERE ${where} ORDER BY ${order} LIMIT @pageSize OFFSET @offset`)
      .all({ ...params, pageSize, offset: (page - 1) * pageSize });
    sendJson(res, 200, {
      items: rows.map((row) => {
        const preview = readModerationPreview(db, row);
        const excerpt = preview ? [preview.title, preview.description, preview.text !== preview.description && preview.text].filter(Boolean).join(' ').slice(0, 200) : '';
        return { ...row, content_preview: excerpt, preview, handoff: getHandoff(row) };
      }),
      total, page, pageSize
    });
  }));

  router.add('GET', '/api/staff/moderation/items/:id/handoff', requirePerm('content.view')((req, res) => {
    const item = db.prepare('SELECT * FROM moderation_items WHERE id = ?').get(req.params.id);
    const handoff = item && getHandoff(item);
    if (!handoff) throw new HttpError('NOT_FOUND', '没有可下载的审核交接文件');
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + item.id.replace(/[^A-Za-z0-9_-]/g, '') + '-handoff.txt"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('\ufeff' + handoffDocument(item, handoff));
  }));

  router.add('GET', '/api/staff/moderation/items/:id/media/:index', requirePerm('content.view')(async (req, res, c) => {
    const item = db.prepare('SELECT * FROM moderation_items WHERE id = ?').get(req.params.id);
    const index = Number(req.params.index);
    const file = item && Number.isSafeInteger(index) && index >= 0 && readArticleMedia(db, item, index);
    if (!file) throw new HttpError('NOT_FOUND', '无法预览此附件');
    const preview = file.assetId ? await readDisplayBytes(db, c.config, file.assetId, 30 * 1024 * 1024) : null;
    if (file.assetId && !preview) throw new HttpError('NOT_FOUND', '无法预览此附件');
    const content = preview?.bytes || Buffer.from(file.content, 'base64');
    res.writeHead(200, {
      'Content-Type': preview?.mime || file.mime,
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox",
    });
    res.end(content);
  }));

  // 队列决定：仅 content.manage；复用 applyDecision（写审计 + 阶梯处罚）
  router.add('POST', '/api/staff/moderation/items/:id/decision', requirePerm('content.manage')(async (req, res) => {
    const body = await readJson(req);
    const action = String(body.action || '');
    if (!PENALTY_ACTIONS.includes(action) && action !== 'pass') throw new HttpError('VALIDATION', '无效的审核动作');
    const reason = String(body.reasonCode || '').trim().slice(0, 100);
    if (!reason) throw new HttpError('VALIDATION', '必须填写处理理由');

    db.transaction(() => {
      const item = db.prepare('SELECT * FROM moderation_items WHERE id = ?').get(req.params.id);
      if (!item) throw new HttpError('NOT_FOUND', '审核项不存在');
      if (!QUEUE_STATUS.includes(item.status)) throw new HttpError('CONFLICT', '审核项已处理，请刷新队列');
      if (body.contentHash && body.contentHash !== item.content_hash) throw new HttpError('CONFLICT', '正文已更新，请重新查看内容');
      const now = new Date().toISOString();
      const approved = action === 'pass';
      if (!approved) {
        applyDecision(db, ctx.config, {
          itemId: item.id, actor: 'staff', actorId: req.staff.id, action,
          reasonCode: reason, notes: String(body.notes || '').slice(0, 500)
        });
      }
      db.prepare('UPDATE moderation_items SET status = ?, resolved_at = ? WHERE id = ?')
        .run(approved ? 'human_approved' : 'human_rejected', now, item.id);
      if (approved && item.target_type === 'post') releasePendingPost(db, item.target_id, now);
      if (approved && item.target_type === 'article') {
        db.prepare("UPDATE articles SET status = 'published', updated_at = ? WHERE id = ? AND moderation_item_id = ? AND status = 'pending'")
          .run(now, item.target_id, item.id);
      }
      audit(db, req, ctx, {
        action: 'moderation_decision', targetType: 'moderation_item', targetId: item.id,
        prev: { status: item.status }, next: { action, reasonCode: reason }, reason
      });
    })();
    sendJson(res, 200, { ok: true, action });
  }));

  router.add('GET', '/api/staff/users/:id/penalty', requirePerm('users.manage')((req, res) => {
    sendJson(res, 200, listProfilePenalties(db, req.params.id));
  }));

  router.add('POST', '/api/staff/users/:id/penalty/:penaltyId/revoke', requirePerm('users.manage')(async (req, res) => {
    const body = (await readJson(req)) || {};
    const penalty = revokeProfilePenalty(db, req, ctx, req.params.id, req.params.penaltyId, body);
    sendJson(res, 200, { ok: true, penalty });
  }));

  // Profile penalties require a specific clause, reason and current display-name confirmation.
  // Keep the legacy actions for content removal and restoration of untracked restrictions.
  router.add('POST', '/api/staff/users/:id/penalty', requirePerm('users.manage')(async (req, res) => {
    const userId = req.params.id;
    const body = (await readJson(req)) || {};
    const { action } = body;
    if (!PENALTY_ACTIONS.includes(action)) throw new HttpError('VALIDATION', '无效的处罚动作');
    if (Object.hasOwn(ACTIONS, action)) {
      const penalty = issueProfilePenalty(db, req, ctx, userId, body);
      return sendJson(res, 200, { ok: true, action, userId, penalty });
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) throw new HttpError('NOT_FOUND', '用户不存在');
    if (!String(body.reasonCode || '').trim()) throw new HttpError('VALIDATION', '必须填写处理理由');
    if (action === 'restore' && !['active', 'banned'].includes(user.status)) throw new HttpError('CONFLICT', '当前账户状态不能恢复');
    if (action === 'restore' && db.prepare('SELECT 1 FROM user_profile_penalties WHERE user_id = ? AND revoked_at IS NULL LIMIT 1').get(userId)) {
      throw new HttpError('CONFLICT', '请在用户档案逐条撤回已记录的处罚');
    }
    // remove_content 语义：必须带 targetType+targetId，事务确认内容真实存在且被隐藏——绝不「200 但什么都没删」
    let removedTarget = null;
    if (action === 'remove_content') {
      const targetType = String(body.targetType || '');
      const targetId = String(body.targetId || '');
      if (!Object.hasOwn(TARGET_TABLES, targetType)) throw new HttpError('VALIDATION', 'remove_content 必须指定有效内容类型');
      if (!targetId) throw new HttpError('VALIDATION', 'remove_content 必须指定 targetId');
      const row = db.prepare(`SELECT * FROM ${TARGET_TABLES[targetType]} WHERE id = ?`).get(targetId);
      if (!row) throw new HttpError('NOT_FOUND', '目标内容不存在，无法下架');
      removedTarget = { targetType, targetId };
    }
    applyDecision(db, ctx.config, {
      userId,
      actor: 'staff',
      actorId: req.staff.id,
      action,
      reasonCode: String(body.reasonCode).slice(0, 100),
      notes: String(body.notes || '').slice(0, 500),
      targetType: removedTarget ? removedTarget.targetType : undefined,
      targetId: removedTarget ? removedTarget.targetId : undefined
    });
    if (action === 'remove_content') {
      const after = db.prepare(`SELECT status FROM ${TARGET_TABLES[removedTarget.targetType]} WHERE id = ?`).get(removedTarget.targetId);
      if (!after || after.status !== 'hidden') throw new HttpError('INTERNAL', '内容下架未生效');
    }
    sendJson(res, 200, { ok: true, action, userId });
  }));
}

module.exports = { register, PENALTY_ACTIONS };

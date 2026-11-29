'use strict';
// Control Room 审计日志读取 + 哈希链校验（v0.2.59.88 补全）：
//   GET  /api/staff/audit?from&to&actor&action&targetType&result&page&pageSize —— 筛选 + 稳定分页（audit.view）
//   POST /api/staff/audit/verify —— 整链重算校验（audit.view；手动触发，纯读）
// 脱敏：ip 按角色掩码；reason 原文保留（审计理由非秘密）；prev/next 摘要原样（不含密码/令牌——
// 写入方已有脱敏约定）；响应不含 hash 之外的敏感字段。

const { sendJson } = require('../../http');
const { requirePerm, staffRoles } = require('../../middleware/staff-auth');
const { capabilities, maskIp } = require('../../middleware/mask');
const { verifyChain } = require('../../audit');

function register(router, ctx) {
  const db = ctx.db;

  router.add('GET', '/api/staff/audit', requirePerm('audit.view')((req, res) => {
    const q = req.query || {};
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 20));
    const where = [];
    const args = [];
    if (q.from) { where.push('created_at >= ?'); args.push(String(q.from).slice(0, 40)); }
    if (q.to) { where.push('created_at <= ?'); args.push(String(q.to).slice(0, 40)); }
    if (q.actor) { where.push('actor_id = ?'); args.push(String(q.actor).slice(0, 60)); }
    if (q.action) { where.push('action = ?'); args.push(String(q.action).slice(0, 60)); }
    if (q.targetType) { where.push('target_type = ?'); args.push(String(q.targetType).slice(0, 40)); }
    if (q.result) { where.push('result = ?'); args.push(String(q.result).slice(0, 20)); }
    const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = db.prepare('SELECT count(*) AS n FROM audit_log ' + whereSql).get(...args).n;
    const rows = db.prepare('SELECT * FROM audit_log ' + whereSql + ' ORDER BY seq DESC LIMIT ? OFFSET ?')
      .all(...args, pageSize, (page - 1) * pageSize);
    const c = capabilities(staffRoles(db, req.staff.id));
    sendJson(res, 200, {
      logs: rows.map((r) => ({
        id: r.id, seq: r.seq, actorType: r.actor_type, actorId: r.actor_id, action: r.action,
        targetType: r.target_type, targetId: r.target_id, reason: r.reason, result: r.result,
        ip: maskIp(c, r.ip), createdAt: r.created_at,
        prev: r.prev_value, next: r.new_value, hash: r.hash, prevHash: r.prev_hash
      })),
      total, page, pageSize
    });
  }));

  router.add('POST', '/api/staff/audit/verify', requirePerm('audit.view')((req, res) => {
    const result = verifyChain(db);
    sendJson(res, 200, result);
  }));
}

module.exports = { register };

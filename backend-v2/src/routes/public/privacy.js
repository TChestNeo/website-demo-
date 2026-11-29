'use strict';
// privacy.js — 数据与隐私设置 API（公开公测 P0）
// GET   /api/me/privacy          → 隐私/分析开关 + 删除状态
// PATCH /api/me/privacy          → 保存开关（服务端生效）
// POST  /api/me/export           → 创建一次性导出（限流 1/24h、审计）
// GET   /api/me/export?token=    → 一次性下载（权限校验、过期/已用 410）
// POST  /api/me/delete/cancel    → 撤销删除（30 天恢复期内）

const crypto = require('crypto');
const { HttpError, sendJson, readJson } = require('../../http');
const { requireSession } = require('../../middleware/auth');
const { insertWithId, pad6 } = require('../../ids');
const { buildExportPayload, userHash } = require('../../privacy-service');
const { audit } = require('../../audit');

const BOOL_KEYS = ['profilePublic', 'presencePublic', 'countryPublic', 'analyticsOptOut'];
const COLUMN_OF = {
  profilePublic: 'profile_public',
  presencePublic: 'presence_public',
  countryPublic: 'country_public',
  analyticsOptOut: 'analytics_opt_out',
};
const EXPORT_TTL_MIN = 30;           // 短时有效
const EXPORT_RATE_WINDOW_MS = 24 * 3600 * 1000;

function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

function privacyView(db, userId) {
  const u = db.prepare('SELECT profile_public, presence_public, country_public, analytics_opt_out FROM users WHERE id = ?').get(userId);
  const del = db.prepare('SELECT status, requested_at, restore_by, policy, completed_at FROM account_deletions WHERE user_id = ? ORDER BY seq DESC LIMIT 1').get(userId);
  const lastExp = db.prepare('SELECT created_at FROM user_exports WHERE user_id = ? ORDER BY seq DESC LIMIT 1').get(userId);
  return {
    profilePublic: !!u.profile_public,
    presencePublic: !!u.presence_public,
    countryPublic: !!u.country_public,
    analyticsOptOut: !!u.analytics_opt_out,
    deletion: {
      status: del ? (del.status === 'restored' ? 'none' : (del.status === 'erased' || del.status === 'erasing' || del.status === 'failed') ? 'pending' : 'pending') : 'none',
      requestedAt: del && del.status !== 'restored' ? del.requested_at : null,
      restoreBy: del && del.status !== 'restored' && del.restore_by ? del.restore_by : null,
      policy: del && del.status !== 'restored' ? del.policy : null
    },
    export: { lastRequestedAt: lastExp ? lastExp.created_at : null }
  };
}

function register(router, ctx) {
  const db = ctx.db;

  router.add('GET', '/api/me/privacy', requireSession((req, res, c) => {
    sendJson(res, 200, { privacy: privacyView(db, c.user.id) });
  }));

  router.add('PATCH', '/api/me/privacy', requireSession(async (req, res, c) => {
    const body = await readJson(req);
    const patch = {};
    for (const key of BOOL_KEYS) {
      if (body[key] === undefined) continue;
      if (typeof body[key] !== 'boolean') throw new HttpError('VALIDATION', key + ' 需为布尔值');
      patch[key] = body[key];
    }
    if (!Object.keys(patch).length) throw new HttpError('VALIDATION', '没有可保存的字段');
    const sets = [];
    const values = [];
    const prev = {};
    for (const [key, val] of Object.entries(patch)) {
      sets.push(`${COLUMN_OF[key]} = ?`);
      values.push(val ? 1 : 0);
      prev[key] = !val; // 审计 prev 用相反值不严谨——直接记录旧行
    }
    const before = db.prepare('SELECT profile_public, presence_public, country_public, analytics_opt_out FROM users WHERE id = ?').get(c.user.id);
    values.push(new Date().toISOString()); // updated_at
    values.push(c.user.id);
    db.prepare(`UPDATE users SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...values);
    audit(db, req, ctx, {
      actorType: 'system',
      actorId: c.user.id,
      action: 'privacy_update',
      targetType: 'user',
      targetId: c.user.id,
      prev: before,
      next: db.prepare('SELECT profile_public, presence_public, country_public, analytics_opt_out FROM users WHERE id = ?').get(c.user.id)
    });
    sendJson(res, 200, { privacy: privacyView(db, c.user.id) });
  }));

  router.add('POST', '/api/me/export', requireSession((req, res, c) => {
    const recent = db.prepare('SELECT created_at FROM user_exports WHERE user_id = ? AND created_at > ? ORDER BY seq DESC LIMIT 1')
      .get(c.user.id, new Date(Date.now() - EXPORT_RATE_WINDOW_MS).toISOString());
    if (recent) throw new HttpError('RATE_LIMITED', '24 小时内仅可发起一次导出');
    const payload = JSON.stringify(buildExportPayload(db, c.user.id));
    const token = crypto.randomBytes(24).toString('hex');
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + EXPORT_TTL_MIN * 60000).toISOString();
    insertWithId(db, 'user_exports',
      ['user_id', 'token_hash', 'payload', 'size_bytes', 'status', 'created_at', 'expires_at', 'updated_at'],
      [c.user.id, sha256(token), payload, Buffer.byteLength(payload, 'utf8'), 'ready', nowIso, expiresAt, nowIso],
      (s) => 'EXP-' + pad6(s));
    audit(db, req, ctx, {
      actorType: 'system', actorId: c.user.id, action: 'data_export_request',
      targetType: 'user', targetId: c.user.id,
      prev: null, next: { tokenPrefix: 'EXP-' + token.slice(0, 4), expiresAt }
    });
    sendJson(res, 201, { export: { token, expiresAt } });
  }));

  router.add('GET', '/api/me/export', requireSession((req, res, c) => {
    const token = String(req.query.token || '');
    if (!token || !/^[0-9a-f]{48}$/.test(token)) throw new HttpError('VALIDATION', '令牌无效');
    const row = db.prepare('SELECT * FROM user_exports WHERE token_hash = ?').get(sha256(token));
    if (!row || row.user_id !== c.user.id) throw new HttpError('NOT_FOUND', '导出不存在或不属于当前账号');
    if (row.status !== 'ready') throw new HttpError('GONE', '下载令牌已使用或已过期');
    if (row.expires_at < new Date().toISOString()) {
      db.prepare("UPDATE user_exports SET status = 'expired', updated_at = ? WHERE seq = ?").run(new Date().toISOString(), row.seq);
      throw new HttpError('GONE', '下载令牌已过期');
    }
    db.prepare("UPDATE user_exports SET status = 'downloaded', downloaded_at = ?, updated_at = ? WHERE seq = ?")
      .run(new Date().toISOString(), new Date().toISOString(), row.seq);
    audit(db, req, ctx, {
      actorType: 'system', actorId: c.user.id, action: 'data_export_download',
      targetType: 'user', targetId: c.user.id, prev: null, next: { exportId: row.id }
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mnationworld-export-' + row.id + '.json"');
    sendJson(res, 200, JSON.parse(row.payload));
  }));

  router.add('POST', '/api/me/delete/cancel', requireSession((req, res, c) => {
    const nowIso = new Date().toISOString();
    const del = db.prepare("SELECT * FROM account_deletions WHERE user_id = ? AND status = 'pending' ORDER BY seq DESC LIMIT 1").get(c.user.id);
    if (!del) {
      // 旧流程：直接按 users 行恢复
      if (c.user.status !== 'delete_pending') throw new HttpError('NOT_FOUND', '当前没有待处理的删除请求');
      db.prepare("UPDATE users SET status = 'active', delete_requested_at = NULL, updated_at = ? WHERE id = ? AND status = 'delete_pending'").run(nowIso, c.user.id);
      audit(db, req, ctx, {
        actorType: 'system', actorId: c.user.id, action: 'account_delete_cancel',
        targetType: 'user', targetId: c.user.id, prev: { status: 'delete_pending' }, next: { status: 'active' }
      });
      return sendJson(res, 200, { ok: true });
    }
    db.prepare("UPDATE account_deletions SET status = 'restored', updated_at = ? WHERE id = ?").run(nowIso, del.id);
    db.prepare("UPDATE users SET status = 'active', delete_requested_at = NULL, updated_at = ? WHERE id = ? AND status = 'delete_pending'").run(nowIso, c.user.id);
    audit(db, req, ctx, {
      actorType: 'system', actorId: c.user.id, action: 'account_delete_cancel',
      targetType: 'user', targetId: c.user.id, prev: { status: 'delete_pending' }, next: { status: 'active' }
    });
    sendJson(res, 200, { ok: true });
  }));

  // 导出过期清理（由 cron/job 调用；幂等）
  router.add('POST', '/api/jobs/export-cleanup', requireSession((req, res, c) => {
    const n = db.prepare("UPDATE user_exports SET status = 'expired', updated_at = ? WHERE status = 'ready' AND expires_at < ?")
      .run(new Date().toISOString(), new Date().toISOString()).changes;
    sendJson(res, 200, { ok: true, expired: n });
  }));
}

module.exports = { register, privacyView, COLUMN_OF };

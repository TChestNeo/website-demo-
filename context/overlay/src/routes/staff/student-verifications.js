'use strict';
// staff 学生验证最小例外 API（Task 5；权限 subscriptions.manage，矩阵既有键）：
//   GET  /api/staff/student-verifications?userId= → 最小化列表：id/provider/origin/status/verifiedAt/
//     expiresAt/failureCode/revokedBy/revokedReason——绝不含 verification hash/明文、session hash、回调原文。
//   POST /api/staff/student-verifications/revoke { userId, reason(≤200) } → 该用户 verified 行 →
//     status='revoked' + revoked_by='staff:<id>' + revoked_reason + audit student_verify_revoke；effect applied|noop。
//   POST /api/staff/student-verifications/grant { userId, months(1|3|6|12), reasonDetail(≤200) } →
//     建 origin='staff_grant'、provider='staff_grant'、status='verified' 行（expires=now+months；
//     provider_verification_hash=NULL——绝不写验证 ID/冒充第三方验证）+ audit student_verify_staff_grant
//     （next={months, reasonDetail, expiresAt}）。该用户已有有效验证 → 409 VERIFICATION_EXISTS。
// 无权限 → 403 FORBIDDEN + auditDenied（requirePerm 既有中间件行为）。
// staff_grant 不写权益：checkout 门禁认 staff_grant 行（origin 区分），tier 开通仍走 Stripe → entitlements。

const { HttpError, sendJson, readJson } = require('../../http');
const { requirePerm } = require('../../middleware/staff-auth');
const { audit } = require('../../audit');
const { insertWithId, pad6 } = require('../../ids');

const GRANT_MONTHS = [1, 3, 6, 12];

function register(router, ctx) {
  const db = ctx.db;

  // ── 列表（最小化键集；绝无 hash/session/回调原文）──
  router.add('GET', '/api/staff/student-verifications', requirePerm('subscriptions.manage')((req, res) => {
    const userId = String((req.query && req.query.userId) || '').trim();
    if (!userId) throw new HttpError('VALIDATION', 'userId 必填');
    const rows = db.prepare('SELECT * FROM student_verifications WHERE user_id = ? ORDER BY seq DESC').all(userId);
    sendJson(res, 200, {
      verifications: rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        origin: r.origin,
        status: r.status,
        verifiedAt: r.verified_at,
        expiresAt: r.expires_at,
        failureCode: r.failure_code,
        revokedBy: r.revoked_by,
        revokedReason: r.revoked_reason
      }))
    });
  }));

  // ── 撤销（verified → revoked；审计；effect applied|noop）──
  router.add('POST', '/api/staff/student-verifications/revoke', requirePerm('subscriptions.manage')(async (req, res) => {
    const body = await readJson(req);
    const userId = String(body.userId || '').trim();
    const user = userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(userId) : null;
    if (!user) throw new HttpError(userId ? 'NOT_FOUND' : 'VALIDATION', userId ? '用户不存在' : 'userId 必填');
    const reason = String(body.reason || '').trim();
    if (!reason) throw new HttpError('VALIDATION', 'reason 必填');
    if (reason.length > 200) throw new HttpError('VALIDATION', 'reason 最长 200 字');
    const iso = new Date().toISOString();
    const row = db.prepare(
      "SELECT * FROM student_verifications WHERE user_id = ? AND status = 'verified' ORDER BY seq DESC LIMIT 1"
    ).get(user.id);
    if (!row) return sendJson(res, 200, { effect: 'noop' });
    db.prepare("UPDATE student_verifications SET status = 'revoked', revoked_by = ?, revoked_reason = ?, updated_at = ? WHERE seq = ?")
      .run('staff:' + req.staff.id, reason, iso, row.seq);
    audit(db, req, {}, {
      actorType: 'staff', actorId: req.staff.id, action: 'student_verify_revoke',
      targetType: 'user', targetId: user.id,
      prev: { provider: row.provider, status: 'verified' },
      next: { provider: row.provider, status: 'revoked' },
      reason: 'staff_revoke'
    });
    sendJson(res, 200, { effect: 'applied' });
  }));

  // ── staff_grant 例外（独立 origin 标记；绝不冒充第三方验证）──
  router.add('POST', '/api/staff/student-verifications/grant', requirePerm('subscriptions.manage')(async (req, res) => {
    const body = await readJson(req);
    const userId = String(body.userId || '').trim();
    const user = userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(userId) : null;
    if (!user) throw new HttpError(userId ? 'NOT_FOUND' : 'VALIDATION', userId ? '用户不存在' : 'userId 必填');
    const months = body.months;
    if (!GRANT_MONTHS.includes(months)) throw new HttpError('VALIDATION', 'months 仅允许 1/3/6/12');
    const reasonDetail = String(body.reasonDetail || '').trim();
    if (!reasonDetail) throw new HttpError('VALIDATION', 'reasonDetail 必填');
    if (reasonDetail.length > 200) throw new HttpError('VALIDATION', 'reasonDetail 最长 200 字');
    const now = new Date();
    const exp = new Date(now);
    exp.setUTCMonth(exp.getUTCMonth() + months); // 日历月（同 subscriptions.extendExpiry 口径）
    const expiresAt = exp.toISOString();
    const iso = now.toISOString();
    let id = null;
    try {
      ({ id } = insertWithId(db, 'student_verifications',
        ['user_id', 'provider', 'origin', 'status', 'started_at', 'verified_at', 'expires_at', 'updated_at'],
        [user.id, 'staff_grant', 'staff_grant', 'verified', iso, iso, expiresAt, iso],
        (s) => 'STV-' + pad6(s)));
    } catch (e) {
      // 部分唯一索引：该用户已有 pending/verified 行（provider 验证或既有 staff_grant）→ 拒绝（先撤销再授予）
      if (String(e && e.message).includes('UNIQUE')) throw new HttpError('VERIFICATION_EXISTS', '该用户已有有效学生验证');
      throw e;
    }
    audit(db, req, {}, {
      actorType: 'staff', actorId: req.staff.id, action: 'student_verify_staff_grant',
      targetType: 'user', targetId: user.id,
      prev: {},
      next: { months, reasonDetail, expiresAt },
      reason: 'staff_grant'
    });
    sendJson(res, 200, { ok: true, id, expiresAt, origin: 'staff_grant' });
  }));
}

module.exports = { register };

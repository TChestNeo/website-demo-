'use strict';
// 学生订阅验证状态机 + 数据访问助手（Task 3，纯函数/DB 助手，可独立测）。
// 数据最小化：验证 ID 只以 sha256(privacySalt||verificationId) 落 provider_verification_hash；
//   审计绝不写验证 ID 明文、session 明文、回调原文。
// 状态机：pending → verified | failed | expired（provider 侧过期）；verified/failed 后到达 → 幂等 noop；
//   expired/revoked 收到 verified → 拒绝不复活；一个外部验证 ID 全局只绑一个账户（唯一索引兜底 → CONFLICT）。

const crypto = require('node:crypto');
const { audit } = require('../audit');

const YEAR_MS = 365 * 24 * 3600 * 1000;

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

// 验证 ID 不可逆散列（privacySalt 缺省时开发用 'dev-salt'；生产已强制 PRIVACY_SALT，见 server.js）
function hashVerificationId(cfg, verificationId) {
  const salt = (cfg && cfg.privacySalt) || 'dev-salt';
  return sha256(salt + '||' + String(verificationId));
}

function hashSessionToken(token) {
  return sha256(String(token));
}

// start 一次性会话令牌（明文只回一次，库内存 sha256）
function newSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// 惰性过期：verified 且 expires_at<=now → UPDATE status='expired'（仅一次）+ audit('student_verify_expire')；
// 返回该用户当前 pending/verified 行（可能已被置 expired）或 null。user 可为行快照（取 .id）或 userId。
function refreshVerification(db, cfg, user, nowIso = new Date().toISOString()) {
  const userId = user && user.id ? user.id : user;
  const row = db.prepare(
    "SELECT * FROM student_verifications WHERE user_id = ? AND status IN ('pending','verified') ORDER BY seq DESC LIMIT 1"
  ).get(userId);
  if (!row) return null;
  if (row.status === 'verified' && row.expires_at && row.expires_at <= nowIso) {
    db.prepare("UPDATE student_verifications SET status = 'expired', updated_at = ? WHERE seq = ? AND status = 'verified'")
      .run(nowIso, row.seq);
    audit(db, null, {}, {
      actorType: 'system', actorId: userId, action: 'student_verify_expire',
      targetType: 'user', targetId: userId,
      prev: { provider: row.provider, status: 'verified' },
      next: { provider: row.provider, status: 'expired' },
      reason: 'via:ttl'
    });
    return db.prepare('SELECT * FROM student_verifications WHERE seq = ?').get(row.seq);
  }
  return row;
}

// 有效验证：status='verified' 且未过期（含 staff_grant 行）；否则 null。写入惰性由 refreshVerification 负责。
function activeVerification(db, userId, nowIso = new Date().toISOString()) {
  const row = db.prepare(
    "SELECT * FROM student_verifications WHERE user_id = ? AND status = 'verified' ORDER BY seq DESC LIMIT 1"
  ).get(userId);
  if (!row) return null;
  if (row.expires_at && row.expires_at <= nowIso) return null; // 过期视作无效（调用方先 refresh 则已置 expired）
  return row;
}

// 会话可见验证态（/me 与 subscription/status 共用形状）：
//   null | { provider,status,verifiedAt?,expiresAt?,origin,failureCode? }；含惰性过期写入。
function verificationState(db, cfg, userId, nowIso = new Date().toISOString()) {
  refreshVerification(db, cfg, userId, nowIso);
  const active = activeVerification(db, userId, nowIso);
  if (active) {
    return {
      provider: active.provider, status: active.status,
      verifiedAt: active.verified_at, expiresAt: active.expires_at, origin: active.origin
    };
  }
  const pend = db.prepare(
    "SELECT * FROM student_verifications WHERE user_id = ? AND status = 'pending' ORDER BY seq DESC LIMIT 1"
  ).get(userId);
  if (pend) return { provider: pend.provider, status: 'pending', origin: pend.origin };
  const failed = db.prepare(
    "SELECT * FROM student_verifications WHERE user_id = ? AND status = 'failed' ORDER BY seq DESC LIMIT 1"
  ).get(userId);
  if (failed) {
    return { provider: failed.provider, status: 'failed', origin: failed.origin, failureCode: failed.failure_code };
  }
  return null;
}

// provider 事件 → 本库行（event 由路由注入 provider 字段）。返回 { ok, changed, code? }。
//   code: 'CONFLICT'（验证 ID 已绑他人账户）/ 'NO_MATCH'（session 不匹配/无对应行）/ 'REVIVAL'（expired/revoked 不复活）。
function applyProviderEvent(db, cfg, event, nowIso) {
  const provider = event.provider;
  const hash = event.verificationId ? hashVerificationId(cfg, event.verificationId) : null;
  if (!provider || !hash) return { ok: false, code: 'NO_MATCH' };

  // 幂等：provider 事件已处理过（eventId 唯一去重）
  if (event.eventId) {
    const dup = db.prepare('SELECT seq FROM student_verifications WHERE provider_event_id = ?').get(event.eventId);
    if (dup) return { ok: true, changed: false };
  }

  // 行定位：优先 pending 行 session 令牌（二次绑定判定以落点行为准）；否则 provider+hash 全局绑定
  let row = null;
  if (event.sessionId) {
    row = db.prepare(
      "SELECT * FROM student_verifications WHERE provider = ? AND session_token_hash = ? AND status = 'pending' ORDER BY seq DESC LIMIT 1"
    ).get(provider, hashSessionToken(event.sessionId));
  }
  if (!row) {
    row = db.prepare('SELECT * FROM student_verifications WHERE provider = ? AND provider_verification_hash = ?')
      .get(provider, hash);
  }
  if (!row) return { ok: false, code: 'NO_MATCH' };

  // 状态机
  if (row.status === 'verified' || row.status === 'failed') return { ok: true, changed: false }; // 乱序/重复 → 幂等 noop
  if (row.status === 'expired' || row.status === 'revoked') {
    return event.kind === 'verified' ? { ok: false, code: 'REVIVAL' } : { ok: true, changed: false };
  }

  // pending：session 必须匹配
  if (!event.sessionId || hashSessionToken(event.sessionId) !== row.session_token_hash) {
    return { ok: false, code: 'NO_MATCH' };
  }

  // 全局唯一绑定：hash 已被他人持有 → CONFLICT；同一用户旧行持有 → 释放后绑定；唯一索引竞态兜底
  if (row.provider_verification_hash !== hash) {
    const holder = db.prepare('SELECT * FROM student_verifications WHERE provider = ? AND provider_verification_hash = ?')
      .get(provider, hash);
    if (holder) {
      if (holder.user_id !== row.user_id) return { ok: false, code: 'CONFLICT' };
      db.prepare('UPDATE student_verifications SET provider_verification_hash = NULL WHERE seq = ?').run(holder.seq);
    }
    try {
      db.prepare('UPDATE student_verifications SET provider_verification_hash = ? WHERE seq = ?').run(hash, row.seq);
    } catch (e) {
      if (String(e && e.message).includes('UNIQUE')) return { ok: false, code: 'CONFLICT' };
      throw e;
    }
  }

  if (event.kind === 'verified') {
    const ttlMs = (cfg && cfg.studentVerify && cfg.studentVerify.ttlMs) || YEAR_MS;
    const expiresAt = event.expiresAt || new Date(new Date(nowIso).getTime() + ttlMs).toISOString();
    try {
      db.prepare(
        "UPDATE student_verifications SET status = 'verified', provider_event_id = ?, verified_at = ?, expires_at = ?, updated_at = ? WHERE seq = ?"
      ).run(event.eventId || null, nowIso, expiresAt, nowIso, row.seq);
    } catch (e) {
      if (String(e && e.message).includes('UNIQUE')) return { ok: true, changed: false }; // eventId 竞态 → 幂等
      throw e;
    }
    audit(db, null, {}, {
      actorType: 'system', actorId: row.user_id, action: 'student_verify_success',
      targetType: 'user', targetId: row.user_id,
      prev: { provider, status: 'pending' },
      next: { provider, status: 'verified', expiresAt }, // 绝不写验证 ID 明文/回调原文
      reason: 'via:' + provider
    });
  } else if (event.kind === 'failed') {
    const failureCode = event.failureCode || 'other';
    db.prepare(
      "UPDATE student_verifications SET status = 'failed', provider_event_id = ?, failure_code = ?, updated_at = ? WHERE seq = ?"
    ).run(event.eventId || null, failureCode, nowIso, row.seq);
    audit(db, null, {}, {
      actorType: 'system', actorId: row.user_id, action: 'student_verify_fail',
      targetType: 'user', targetId: row.user_id,
      prev: { provider, status: 'pending' },
      next: { provider, status: 'failed', failureCode },
      reason: 'via:' + provider
    });
  } else {
    // provider 侧过期（verification_expired）
    db.prepare(
      "UPDATE student_verifications SET status = 'expired', provider_event_id = ?, updated_at = ? WHERE seq = ?"
    ).run(event.eventId || null, nowIso, row.seq);
    audit(db, null, {}, {
      actorType: 'system', actorId: row.user_id, action: 'student_verify_fail',
      targetType: 'user', targetId: row.user_id,
      prev: { provider, status: 'pending' },
      next: { provider, status: 'expired' },
      reason: 'via:' + provider
    });
  }
  return { ok: true, changed: true };
}

module.exports = {
  sha256, hashVerificationId, hashSessionToken, newSessionToken,
  refreshVerification, activeVerification, verificationState, applyProviderEvent
};

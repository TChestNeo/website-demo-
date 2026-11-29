'use strict';
// 学生订阅验证路由（Task 3，第三方学生身份验证）：
//   POST /api/student-verification/start（requireSession；限流 svStart 3/10min）→ { provider, redirectUrl }
//     已有有效验证（expires>now+30d）→ 409 VERIFICATION_EXISTS 附 expiresAt（Task 6 契约：≤30d 放行重验）；
//     ≤30d/已过期 → 放行重验（旧 verified 行置 expired，hash 绑定保留——部分唯一索引一账户只收一个 pending/verified）。
//   GET  /api/student-verification/me（requireSession）→ { verification: null | { provider,status,verifiedAt,expiresAt,origin,failureCode? } }
//   POST /api/student-verification/webhook（无会话）：HMAC 验签 → 状态机；恒 200 { received:true }；
//     坏签名/过期时间戳/未知事件/不匹配 → 400 WEBHOOK_INVALID（无效即拒，不改状态，Stripe 式重试约定不适用）；
//     同一外部验证 ID 二次绑定另一账户 → 409 VERIFICATION_CONFLICT 且不写行。
//   POST /api/student-verification/mock/submit（仅 mock 且非生产启用；{ sessionId, action:'verify'|'fail' }）：
//     服务端合成事件 + HMAC 签名 → 走与 webhook 完全相同的 verifyWebhook+parseEvent+applyProviderEvent 路径（E2E 全链路含验签）。
// 权益权威不变：验证成功绝不直接发 tier（开通仍走 Stripe webhook → entitlements.recomputeAndApply）。
// 审计：provider webhook 事件记 actorType='system' + actorId=用户 id + reason='via:<provider>'（同 student-verify.js 口径）。

const crypto = require('node:crypto');
const { HttpError, sendJson, readJson, readRaw } = require('../../http');
const { requireSession } = require('../../middleware/auth');
const { audit } = require('../../audit');
const { insertWithId, pad6 } = require('../../ids');
const { createProvider, signHmac, DEFAULT_MOCK_SECRET } = require('../../student-verification/providers');
const { refreshVerification, verificationState, applyProviderEvent, hashSessionToken, newSessionToken } = require('../../student-verification/state');

const REFRESH_WINDOW_MS = 30 * 24 * 3600 * 1000; // 有效期 ≤30 天放行重验（Task 6 前端契约）
const LOCAL_BASE = 'http://127.0.0.1:8080';

// 回跳地址：缺省 = redirectOrigin 或本域 + /pages/premium.html；只收相对路径或白名单 origin（防开跳）
function resolveReturnUrl(cfg, raw) {
  const base = (cfg.studentVerify && cfg.studentVerify.redirectOrigin) || LOCAL_BASE;
  const s = String(raw || '').trim();
  if (!s) return base + '/pages/premium.html';
  if (s.startsWith('/')) return base + s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new HttpError('VALIDATION', 'returnUrl 非法');
    const allowed = [base, ...(cfg.frontendOrigins || [])]
      .filter(Boolean)
      .map((o) => { try { return new URL(o).origin; } catch { return null; } })
      .filter(Boolean);
    if (!allowed.includes(u.origin)) throw new HttpError('VALIDATION', 'returnUrl 非法');
    return u.toString();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError('VALIDATION', 'returnUrl 非法');
  }
}

function register(router, ctx) {
  const db = ctx.db;
  const cfg = ctx.config;
  const providerOf = () => createProvider(cfg, { fetchImpl: ctx.moderation.fetchImpl });

  // ── 发起验证（会话内）──
  router.add('POST', '/api/student-verification/start', requireSession(async (req, res) => {
    const provider = providerOf();
    if (!provider.enabled) throw new HttpError('STUDENT_VERIFY_UNAVAILABLE', '学生验证服务未开通');
    const w = (cfg.rateLimits || {}).svStart || { max: 3, windowMs: 600000 };
    if (!ctx.limiter('sv:start:' + ctx.user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req);
    const now = new Date().toISOString();

    // 有效验证且 >30 天才到期 → 拒绝重复发起（附 expiresAt 供前端展示）
    const cur = refreshVerification(db, cfg, ctx.user, now);
    if (cur && cur.status === 'verified'
      && cur.expires_at && cur.expires_at > new Date(Date.now() + REFRESH_WINDOW_MS).toISOString()) {
      return sendJson(res, 409, {
        error: { code: 'VERIFICATION_EXISTS', message: '已有有效学生验证', expiresAt: cur.expires_at }
      });
    }
    // ≤30d 到期 → 重验放行：旧 verified 行置 expired（hash 绑定保留，旧外部验证 ID 不释放）
    if (cur && cur.status === 'verified') {
      db.prepare("UPDATE student_verifications SET status = 'expired', updated_at = ? WHERE seq = ? AND status = 'verified'")
        .run(now, cur.seq);
      audit(db, null, {}, {
        actorType: 'system', actorId: ctx.user.id, action: 'student_verify_expire',
        targetType: 'user', targetId: ctx.user.id,
        prev: { provider: cur.provider, status: 'verified' },
        next: { provider: cur.provider, status: 'expired' },
        reason: 'via:refresh'
      });
    }

    // 建/复用 pending 行 + 高熵 session 令牌（sha256 落库、明文只回一次）
    let pend = db.prepare("SELECT * FROM student_verifications WHERE user_id = ? AND status = 'pending'").get(ctx.user.id);
    const sessionToken = newSessionToken();
    const sessionHash = hashSessionToken(sessionToken);
    if (pend) {
      db.prepare('UPDATE student_verifications SET session_token_hash = ?, started_at = ?, updated_at = ? WHERE seq = ?')
        .run(sessionHash, now, now, pend.seq);
    } else {
      const { seq } = insertWithId(db, 'student_verifications',
        ['user_id', 'provider', 'origin', 'status', 'session_token_hash', 'started_at', 'updated_at'],
        [ctx.user.id, provider.id, 'provider', 'pending', sessionHash, now, now],
        (s) => 'STV-' + pad6(s));
      pend = db.prepare('SELECT * FROM student_verifications WHERE seq = ?').get(seq);
    }
    audit(db, null, {}, {
      actorType: 'system', actorId: ctx.user.id, action: 'student_verify_start',
      targetType: 'user', targetId: ctx.user.id,
      prev: {},
      next: { provider: provider.id, status: 'pending' },
      reason: 'via:' + provider.id
    });
    const returnUrl = resolveReturnUrl(cfg, body.returnUrl);
    const { redirectUrl } = await provider.start({ sessionId: sessionToken, returnUrl });
    sendJson(res, 200, { provider: provider.id, redirectUrl });
  }));

  // ── 当前验证态（会话内；形状与 subscription/status 会话态一致）──
  router.add('GET', '/api/student-verification/me', requireSession(async (req, res) => {
    sendJson(res, 200, { verification: verificationState(db, cfg, ctx.user.id) });
  }));

  // ── provider webhook（无会话；签名即鉴权）──
  router.add('POST', '/api/student-verification/webhook', async (req, res) => {
    const provider = providerOf();
    if (!provider.enabled) throw new HttpError('STUDENT_VERIFY_UNAVAILABLE', '学生验证服务未开通');
    const raw = await readRaw(req);
    const verified = provider.verifyWebhook(raw, req.headers);   // 验签 + 时间戳 ±300s（无效抛 WEBHOOK_INVALID）
    const mapped = provider.parseEvent(verified);               // 未知类型/缺 id → WEBHOOK_INVALID
    const result = applyProviderEvent(db, cfg, { ...mapped, provider: provider.id }, new Date().toISOString());
    if (!result.ok) {
      if (result.code === 'CONFLICT') throw new HttpError('VERIFICATION_CONFLICT', '该验证已绑定其他账户');
      throw new HttpError('WEBHOOK_INVALID', '事件与进行中的验证不匹配');
    }
    sendJson(res, 200, { received: true });
  });

  // ── mock 提交（仅 mock 且非生产；E2E 全链路含验签）──
  router.add('POST', '/api/student-verification/mock/submit', async (req, res) => {
    const provider = providerOf();
    if (provider.id !== 'mock' || !provider.enabled) throw new HttpError('NOT_FOUND', 'Not found');
    const body = await readJson(req);
    const sessionId = String(body.sessionId || '');
    const action = body.action === 'verify' || body.action === 'fail' ? body.action : null;
    if (!sessionId || !action) throw new HttpError('VALIDATION', '参数非法');

    // 服务端合成事件 + HMAC 签名 → 与 webhook 完全相同的验签/映射/状态机路径
    const evt = {
      type: action === 'verify' ? 'student.verified' : 'student.failed',
      id: 'mock-' + crypto.randomUUID(),
      ts: Date.now(),
      data: { verificationId: 'MOCK-' + crypto.randomUUID(), sessionId }
    };
    if (action === 'fail') evt.data.reasonCode = 'invalid_document';
    const raw = JSON.stringify(evt);
    const mockSecret = (cfg.studentVerify && cfg.studentVerify.webhookSecret) || DEFAULT_MOCK_SECRET;
    const verified = provider.verifyWebhook(raw, { 'x-signature': signHmac(mockSecret, raw) });
    const mapped = provider.parseEvent(verified);
    const result = applyProviderEvent(db, cfg, { ...mapped, provider: provider.id }, new Date().toISOString());
    if (!result.ok) {
      if (result.code === 'CONFLICT') throw new HttpError('VERIFICATION_CONFLICT', '该验证已绑定其他账户');
      throw new HttpError('WEBHOOK_INVALID', '事件与进行中的验证不匹配');
    }
    sendJson(res, 200, { received: true });
  });
}

module.exports = { register };

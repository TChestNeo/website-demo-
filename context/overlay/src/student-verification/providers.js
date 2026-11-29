'use strict';
// 学生订阅验证 provider 适配层（第三方学生身份验证）。
//
// ⚠️ 生产接入声明（重要）：
//   - Mock provider 完整可用（仅 STUDENT_VERIFY_PROVIDER=mock 且 NODE_ENV!=production 启用；开发/E2E 全链路）。
//   - Pion（Student Beans Beans iD Whitelabel，首选生产实现）适配器按 docs.wearepion.com 官方文档实现
//     （POST /auth/token → POST /verifications；webhook X-Pion-Signature = HMAC-SHA256(secret, rawBody) hex +
//     payload timestamp 毫秒/秒 ±300s + eventId/requestId 去重；verification_success/failed/expired 事件映射，
//     expiresOn → expiresAt）——**未经生产凭据验证，接入前需人工按官方文档复核**。
//     start 的 auth 参数映射（clientId=apiKey、clientSecret=webhookSecret）为占位骨架口径，接入时以
//     服务商开通回执为准。
//   - SheerID 适配器按官方文档骨架实现（POST /verification Bearer apiKey；webhook X-SheerID-Signature =
//     HMAC-SHA256 hex；verification.approved/rejected/expired 映射）——**未经生产凭据验证**。
//   仓库/环境无任何服务商凭据；生产接入 = 换 provider env + 凭据 + 按文档复核本文件。
//
// 契约（Task 3 路由消费）：
//   createProvider(cfg, deps) → { id, enabled, start(opts), verifyWebhook(raw, headers, now), parseEvent(evt), fetchStatus(id) }
//   start({ sessionId, returnUrl }) → { redirectUrl, providerSessionId }
//   verifyWebhook(raw, headers, now=Date.now()) → 验签(secret)+时间戳(±300s) 后返回事件对象；失败抛 HttpError('WEBHOOK_INVALID')
//   parseEvent(evt, now=Date.now()) → { eventId, kind:'verified'|'failed'|'expired', verificationId, expiresAt?, failureCode?, sessionId? }
//   未知 eventId/类型 → HttpError('WEBHOOK_INVALID')
//
// mock 事件形状（服务端合成 + HMAC 签名；头部 x-signature = hex HMAC-SHA256(secret, rawBody)）：
//   { type: 'student.verified'|'student.failed', id, ts, data: { verificationId, expiresAt?, reasonCode?, sessionId? } }
// 数据最小化：事件原文/验证 ID 绝不落库明文——状态机按 sha256(privacySalt||verificationId) 落 provider_verification_hash。

const crypto = require('node:crypto');
const { HttpError } = require('../http');

const HMAC_TOLERANCE_MS = 300 * 1000; // 服务商通用 ±5 分钟（Pion 文档 5 分钟窗；mock 同款）
const DEFAULT_MOCK_SECRET = 'mock-webhook-secret'; // 仅 mock 且非生产启用的开发缺省值
const DEFAULT_REDIRECT_ORIGIN = 'http://127.0.0.1:8080';
const YEAR_MS = 365 * 24 * 3600 * 1000;

// ── 共享 HMAC-SHA256 工具（mock 与正式 provider 同一套）──
function signHmac(secret, raw) {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

function verifyHmac(secret, raw, sig) {
  const expected = signHmac(secret, raw);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(sig || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// 时间戳 ±300s：支持毫秒（≥1e12）与秒（Pion 文档两口径）；缺/非法 → false
function checkFreshness(ts, now) {
  if (ts === null || ts === undefined || ts === '') return false;
  let ms = Number(ts);
  if (!Number.isFinite(ms)) return false;
  if (ms < 1e12) ms *= 1000;
  return Math.abs(now - ms) <= HMAC_TOLERANCE_MS;
}

function parseRaw(raw) {
  try { return JSON.parse(raw); } catch { throw new HttpError('WEBHOOK_INVALID', '事件体解析失败'); }
}

// 中性原因码白名单（Task 1 failure_code 口径；服务商原文不落库）
const FAILURE_CODES = new Set(['provider_unavailable', 'timeout', 'user_canceled', 'invalid_document', 'other']);
function sanitizeFailureCode(v) {
  const s = String(v || '').trim();
  return FAILURE_CODES.has(s) ? s : 'other';
}

function normTime(v) {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'number' && Number.isFinite(v)) {
    const d = new Date(v < 1e12 ? v * 1000 : v);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function disabledProvider(id) {
  return {
    id,
    enabled: false,
    start: async () => { throw new HttpError('STUDENT_VERIFY_UNAVAILABLE', '学生验证服务未启用'); },
    verifyWebhook: () => { throw new HttpError('WEBHOOK_INVALID', '学生验证服务未启用'); },
    parseEvent: () => { throw new HttpError('WEBHOOK_INVALID', '学生验证服务未启用'); },
    fetchStatus: async () => null
  };
}

// ── Mock provider（开发/E2E；生产禁用）──
function createMockProvider(sv, { nodeEnv }) {
  const enabled = nodeEnv !== 'production';
  // 缺省开发值仅 mock 且非生产；生产（mock 已禁用）缺 secret → 一律验签失败
  const secret = sv.webhookSecret || (enabled ? DEFAULT_MOCK_SECRET : '');
  const ttlMs = sv.ttlMs || YEAR_MS;
  return {
    id: 'mock',
    enabled,
    async start({ sessionId, returnUrl }) {
      // sessionId 是后端生成的高熵令牌——页面只持有、不具权威（回跳/提交仍走签名 webhook）
      const base = sv.redirectOrigin || DEFAULT_REDIRECT_ORIGIN;
      return {
        redirectUrl: base + '/pages/mock-student-verify.html?session='
          + encodeURIComponent(sessionId) + '&return=' + encodeURIComponent(returnUrl),
        providerSessionId: null
      };
    },
    verifyWebhook(raw, headers, now = Date.now()) {
      const sig = (headers && (headers['x-signature'] || headers['X-Signature'])) || '';
      if (!sig) throw new HttpError('WEBHOOK_INVALID', '签名缺失');
      if (!verifyHmac(secret, raw, sig)) throw new HttpError('WEBHOOK_INVALID', '签名校验失败');
      const evt = parseRaw(raw);
      if (!checkFreshness(evt && evt.ts, now)) throw new HttpError('WEBHOOK_INVALID', '事件时间戳缺失或过期');
      return evt;
    },
    parseEvent(evt, now = Date.now()) {
      if (!evt || typeof evt !== 'object') throw new HttpError('WEBHOOK_INVALID', '事件体非法');
      if (evt.type !== 'student.verified' && evt.type !== 'student.failed') throw new HttpError('WEBHOOK_INVALID', '未知事件类型');
      if (!evt.id) throw new HttpError('WEBHOOK_INVALID', '事件缺少 id');
      const d = evt.data || {};
      if (!d.verificationId) throw new HttpError('WEBHOOK_INVALID', '事件缺少验证 ID');
      const out = {
        eventId: String(evt.id),
        kind: evt.type === 'student.verified' ? 'verified' : 'failed',
        verificationId: String(d.verificationId)
      };
      if (out.kind === 'verified') {
        out.expiresAt = normTime(d.expiresAt) || new Date(now + ttlMs).toISOString();
      } else {
        out.failureCode = d.reasonCode ? sanitizeFailureCode(d.reasonCode) : 'other';
      }
      if (d.sessionId) out.sessionId = String(d.sessionId);
      return out;
    },
    fetchStatus: async () => null
  };
}

// ── SheerID 适配器骨架（按官方文档；未经生产凭据验证，接入前人工复核）──
function createSheeridProvider(sv, { fetchImpl }) {
  const enabled = !!(sv.baseUrl && sv.apiKey);
  const baseUrl = sv.baseUrl;
  const apiKey = sv.apiKey;
  const secret = sv.webhookSecret || '';
  const ttlMs = sv.ttlMs || YEAR_MS;
  return {
    id: 'sheerid',
    enabled,
    async start({ sessionId, returnUrl }) {
      if (!enabled) throw new HttpError('STUDENT_VERIFY_UNAVAILABLE', '学生验证服务未启用');
      const res = await fetchImpl(baseUrl + '/verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ redirectUrl: returnUrl, metadata: { sessionId } })
      });
      const j = await res.json();
      const vid = j.verificationId || j.id;
      if (!vid) throw new HttpError('STUDENT_VERIFY_UNAVAILABLE', '服务商验证创建失败');
      return {
        redirectUrl: j.redirectUrl || ('https://services.sheerid.com/verify/'
          + encodeURIComponent(vid) + '/?redirect=' + encodeURIComponent(returnUrl)),
        providerSessionId: String(vid)
      };
    },
    verifyWebhook(raw, headers, now = Date.now()) {
      const sig = (headers && (headers['x-sheerid-signature'] || headers['X-SheerID-Signature'])) || '';
      if (!sig) throw new HttpError('WEBHOOK_INVALID', '签名缺失');
      if (!verifyHmac(secret, raw, sig)) throw new HttpError('WEBHOOK_INVALID', '签名校验失败');
      const evt = parseRaw(raw);
      // 官方事件体含 timestamp 时做 ±300s 窗（文档口径待接入复核）；无 timestamp 仅验签
      if (evt && evt.timestamp !== undefined && !checkFreshness(evt.timestamp, now)) {
        throw new HttpError('WEBHOOK_INVALID', '事件时间戳过期');
      }
      return evt;
    },
    parseEvent(evt, now = Date.now()) {
      if (!evt || typeof evt !== 'object') throw new HttpError('WEBHOOK_INVALID', '事件体非法');
      const kindOf = {
        'verification.approved': 'verified', 'verification.completed': 'verified',
        'verification.rejected': 'failed', 'verification.expired': 'expired'
      };
      const kind = kindOf[evt.type];
      if (!kind) throw new HttpError('WEBHOOK_INVALID', '未知事件类型');
      const eventId = evt.eventId || evt.id;
      if (!eventId) throw new HttpError('WEBHOOK_INVALID', '事件缺少 id');
      if (!evt.verificationId) throw new HttpError('WEBHOOK_INVALID', '事件缺少验证 ID');
      const out = { eventId: String(eventId), kind, verificationId: String(evt.verificationId) };
      if (kind === 'verified') {
        out.expiresAt = normTime(evt.expirationDate || evt.expiresAt) || new Date(now + ttlMs).toISOString();
      } else if (kind === 'failed') {
        out.failureCode = sanitizeFailureCode(evt.rejectionReason || evt.reasonCode);
      }
      if (evt.metadata && evt.metadata.sessionId) out.sessionId = String(evt.metadata.sessionId);
      return out;
    },
    async fetchStatus(id) {
      if (!enabled) return null;
      try {
        const res = await fetchImpl(baseUrl + '/verification/' + encodeURIComponent(id), {
          headers: { Authorization: 'Bearer ' + apiKey }
        });
        const j = await res.json();
        return j ? { provider: 'sheerid', verificationId: String(j.verificationId || id), status: String(j.currentStep || '') } : null;
      } catch { return null; }
    }
  };
}

// ── Pion（Student Beans Beans iD Whitelabel）适配器——首选生产实现
// 按 docs.wearepion.com 实现（Language & Territories 含 Malaysia|MY）；未经生产凭据验证。
// start 的 auth 参数映射（clientId=apiKey、clientSecret=webhookSecret）为占位口径——接入时以开通回执为准。──
function createPionProvider(sv, { fetchImpl }) {
  const enabled = !!(sv.baseUrl && sv.apiKey && sv.webhookSecret);
  const baseUrl = sv.baseUrl;
  const apiKey = sv.apiKey;
  const secret = sv.webhookSecret || '';
  const ttlMs = sv.ttlMs || YEAR_MS;
  return {
    id: 'pion',
    enabled,
    async start({ sessionId, returnUrl }) {
      if (!enabled) throw new HttpError('STUDENT_VERIFY_UNAVAILABLE', '学生验证服务未启用');
      // ① OAuth client credentials → access_token（骨架占位映射；接入时按官方文档复核）
      const tokenRes = await fetchImpl(baseUrl + '/auth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: apiKey, clientSecret: secret })
      });
      const tokenJson = await tokenRes.json();
      const accessToken = tokenJson.access_token || tokenJson.accessToken;
      if (!accessToken) throw new HttpError('STUDENT_VERIFY_UNAVAILABLE', '服务商令牌获取失败');
      // ② 建验证 → 托管跳转 URL（consumerGroup=students、territory=MY）
      const vRes = await fetchImpl(baseUrl + '/verifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
        body: JSON.stringify({ consumerGroup: 'students', territory: 'MY', redirectUrl: returnUrl, metadata: { sessionId } })
      });
      const j = await vRes.json();
      if (!j.redirectUrl) throw new HttpError('STUDENT_VERIFY_UNAVAILABLE', '服务商跳转地址缺失');
      return { redirectUrl: j.redirectUrl, providerSessionId: j.verificationId ? String(j.verificationId) : null };
    },
    verifyWebhook(raw, headers, now = Date.now()) {
      // X-Pion-Signature = HMAC-SHA256(secret, raw body) hex（官方 webhook 文档）
      const sig = (headers && (headers['x-pion-signature'] || headers['X-Pion-Signature'])) || '';
      if (!sig) throw new HttpError('WEBHOOK_INVALID', '签名缺失');
      if (!verifyHmac(secret, raw, sig)) throw new HttpError('WEBHOOK_INVALID', '签名校验失败');
      const evt = parseRaw(raw);
      // payload timestamp 毫秒/秒，与 now 差 ≤300s（官方 5 分钟窗）
      if (!evt || !checkFreshness(evt.timestamp, now)) throw new HttpError('WEBHOOK_INVALID', '事件时间戳缺失或过期');
      return evt;
    },
    parseEvent(evt, now = Date.now()) {
      if (!evt || typeof evt !== 'object') throw new HttpError('WEBHOOK_INVALID', '事件体非法');
      const kindOf = {
        verification_success: 'verified',
        verification_failed: 'failed',
        verification_expired: 'expired'
      };
      const kind = kindOf[evt.type];
      if (!kind) throw new HttpError('WEBHOOK_INVALID', '未知事件类型');
      // eventId/requestId 唯一去重（官方防重放口径）
      const eventId = evt.eventId || evt.requestId || evt.id;
      if (!eventId) throw new HttpError('WEBHOOK_INVALID', '事件缺少 id');
      const verificationId = evt.verificationId || (evt.verification && evt.verification.id);
      if (!verificationId) throw new HttpError('WEBHOOK_INVALID', '事件缺少验证 ID');
      const out = { eventId: String(eventId), kind, verificationId: String(verificationId) };
      if (kind === 'verified') {
        // expiresOn → expiresAt（官方 details 年度复核口径）
        out.expiresAt = normTime(evt.expiresOn || evt.expiresAt) || new Date(now + ttlMs).toISOString();
      } else if (kind === 'failed') {
        out.failureCode = sanitizeFailureCode(evt.failureCode || evt.reasonCode);
      }
      if (evt.sessionId) out.sessionId = String(evt.sessionId);
      return out;
    },
    // 可配 STUDENT_VERIFY_POLL_ENABLED 服务端查询兜底（官方 status 接口：GET /verifications/{id}/status）
    async fetchStatus(id) {
      if (!enabled) return null;
      try {
        const res = await fetchImpl(baseUrl + '/verifications/' + encodeURIComponent(id) + '/status', {
          headers: { Authorization: 'Bearer ' + apiKey }
        });
        const j = await res.json();
        return j ? { provider: 'pion', verificationId: String(j.verificationId || id), status: String(j.status || '') } : null;
      } catch { return null; }
    }
  };
}

function createProvider(cfg, deps = {}) {
  const sv = (cfg && cfg.studentVerify) || {};
  const provider = String(sv.provider || '').trim().toLowerCase();
  const nodeEnv = (cfg && cfg.nodeEnv) || process.env.NODE_ENV || 'development';
  const fetchImpl = deps.fetchImpl || global.fetch;
  if (provider === 'mock') return createMockProvider(sv, { nodeEnv, fetchImpl });
  if (provider === 'sheerid') return createSheeridProvider(sv, { fetchImpl });
  if (provider === 'pion') return createPionProvider(sv, { fetchImpl });
  return disabledProvider(provider); // '' = 邮箱码旧流程；未知 provider 值同样禁用
}

module.exports = { createProvider, signHmac, verifyHmac, HMAC_TOLERANCE_MS, DEFAULT_MOCK_SECRET };

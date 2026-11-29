'use strict';
// HTTP 工具：JSON 读写、统一错误形状 {"error":{"code","message"}}。
// DDoS P0：请求体防耗尽——Content-Length 预检 + 流式累计双上限，超限回 413 并关闭连接。

const CODES = {
  VALIDATION: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  ACCOUNT_BANNED: 403,
  RESTRICTED: 403,
  TURNSTILE_FAILED: 403,
  TURNSTILE_REQUIRED: 403,
  TURNSTILE_UNAVAILABLE: 503,
  NOT_FOUND: 404,
  CONFLICT: 409,
  GONE: 410,               // v0.2.59.62 一次性导出令牌已用/过期
  RATE_LIMITED: 429,
  STORAGE_LOW: 507,
  PAYLOAD_TOO_LARGE: 413,  // v0.2.59.85 DDoS P0 请求体超限
  PASSWORD_RESET_REQUIRED: 409, // v0.2.59.85 公测闸门：无密码 staff 不得仅验证码登录，须先重置密码
  PAYMENTS_DISABLED: 409,
  REGISTRATION_CLOSED: 403,
  IDEMPOTENCY_CONFLICT: 409,
  UPLOAD_INCOMPLETE: 409,
  TEAM_FULL: 403,        // 团队成员上限（先扩容再加人）
  STUDENT_EMAIL_DOMAIN: 400,  // 学生认证邮箱域名不在白名单（前端显示人工审核指引）
  STUDENT_REQUIRED: 403,      // checkout 学生旗但认证缺失/已过期（前端走重新认证弹窗）
  STUDENT_UNAVAILABLE: 403, // 生产闸门未开（学生订阅即将开放）
  WEBHOOK_INVALID: 400,
  VERIFICATION_CONFLICT: 409,
  STUDENT_VERIFY_UNAVAILABLE: 503,
  VERIFICATION_EXISTS: 409,
  CAPTCHA_REQUIRED: 400,
  CAPTCHA_INVALID: 400,
  CAPTCHA_UNAVAILABLE: 503,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503
};

class HttpError extends Error {
  constructor(code, message, opts = {}) {
    super(message);
    this.code = code;
    this.status = CODES[code] || 500;
    // DDoS P0：请求体超限等场景——立即进入 413 路径，响应 finish 后销毁请求 socket，
    // 绝不 drain 等攻击者发完剩余 body（防慢速连接占槽）
    this.destroyReq = !!opts.destroyReq;
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

const PUBLIC_MESSAGES = {
  "VALIDATION": "Please check the request and try again.",
  "UNAUTHORIZED": "Please sign in to continue.",
  "FORBIDDEN": "You do not have permission to do that.",
  "ACCOUNT_BANNED": "This account is unavailable.",
  "RESTRICTED": "This action is restricted for your account.",
  "NOT_FOUND": "The requested content was not found.",
  "CONFLICT": "The request conflicts with the current state.",
  "GONE": "This link or item is no longer available.",
  "RATE_LIMITED": "Too many requests. Please wait and try again.",
  "STORAGE_LOW": "Storage is full. Free up space and try again.",
  "PAYLOAD_TOO_LARGE": "The request body is too large.",
  "PASSWORD_RESET_REQUIRED": "Reset your password before signing in.",
  "PAYMENTS_DISABLED": "Payments are temporarily unavailable.",
  "REGISTRATION_CLOSED": "New sign-ups are temporarily closed.",
  "IDEMPOTENCY_CONFLICT": "This request was already processed.",
  "UPLOAD_INCOMPLETE": "The content upload is incomplete. Resume sending its parts.",
  "TEAM_FULL": "This team has reached its member limit.",
  "STUDENT_EMAIL_DOMAIN": "Use a supported school email domain.",
  "STUDENT_REQUIRED": "Student verification is required for this plan.",
  "STUDENT_UNAVAILABLE": "Student pricing is not available yet.",
  "WEBHOOK_INVALID": "The verification notification could not be verified.",
  "VERIFICATION_CONFLICT": "This student verification has already been used.",
  "STUDENT_VERIFY_UNAVAILABLE": "Student verification is temporarily unavailable.",
  "VERIFICATION_EXISTS": "A valid student verification already exists.",
  "CAPTCHA_REQUIRED": "Complete the security check to continue.",
  "CAPTCHA_INVALID": "The security check could not be verified. Please try again.",
  "CAPTCHA_UNAVAILABLE": "The security check is temporarily unavailable. Please try again.",
  "MODERATION": "This content needs review and cannot be published yet.",
  "INTERNAL": "Internal server error",
  "SERVICE_UNAVAILABLE": "The service is temporarily unavailable.",
  "PAYMENT_FAILED": "Payment could not be completed."
};

function sendError(res, err) {
  if (err instanceof HttpError) {
    // DDoS P0 可观测性：结构化日志，仅事件名 + 错误码，不含 Cookie/token/email/XFF/body
    if (err.code === 'PAYLOAD_TOO_LARGE') {
      try { console.error(JSON.stringify({ event: 'body_too_large', code: 'PAYLOAD_TOO_LARGE', status: 413 })); } catch {}
    }
    // 超限：Connection close + 响应 finish 后销毁 socket（立即释放，不 drain 剩余 body）
    if (err.destroyReq && res.req) {
      res.setHeader('Connection', 'close');
      res.once('finish', () => { try { res.req.destroy(); } catch {} });
    }
    // Routes sometimes carry a stable subcode in message (for example
    // INVALID_CATEGORY). Keep that public code but never echo natural language.
    const raw = String(err.message || '');
    const subcode = /^[A-Z][A-Z0-9_]{2,}$/.test(raw) ? raw : null;
    sendJson(res, err.status, { error: { code: subcode || err.code, message: PUBLIC_MESSAGES[subcode] || PUBLIC_MESSAGES[err.code] || 'Request failed' } });
    return;
  }
  console.error(err); // 未知错误打日志，不向客户端泄露细节
  sendJson(res, 500, { error: { code: 'INTERNAL', message: 'Internal server error' } });
}

// Content-Length 预检：可信头值超限立即拒绝（不读 body）
function overContentLength(req, limit) {
  const cl = req.headers['content-length'];
  if (cl == null) return false;
  const n = Number(cl);
  return Number.isFinite(n) && n > limit;
}

// 读取并解析 JSON 请求体；空体返回 {}；超限抛 PAYLOAD_TOO_LARGE（413，立即销毁 socket，不 drain）
async function readJson(req, limit = 64 * 1024) {
  if (overContentLength(req, limit)) {
    throw new HttpError('PAYLOAD_TOO_LARGE', '请求体过大', { destroyReq: true });
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) {
      throw new HttpError('PAYLOAD_TOO_LARGE', '请求体过大', { destroyReq: true });
    }
    chunks.push(c);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError('VALIDATION', 'JSON 解析失败');
  }
}

// 读取原始请求体字节（Stripe webhook 验签需要未经解析的原文）；超限抛 PAYLOAD_TOO_LARGE
async function readRaw(req, limit = 512 * 1024) {
  if (overContentLength(req, limit)) {
    throw new HttpError('PAYLOAD_TOO_LARGE', '请求体过大', { destroyReq: true });
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) {
      throw new HttpError('PAYLOAD_TOO_LARGE', '请求体过大', { destroyReq: true });
    }
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// 二进制版 readRaw（v0.2.16.0 帖子媒体上传）：返回 Buffer 原字节，空体返回空 Buffer（调用方自查长度）
async function readRawBuffer(req, limit) {
  if (overContentLength(req, limit)) {
    throw new HttpError('PAYLOAD_TOO_LARGE', '请求体过大', { destroyReq: true });
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) {
      throw new HttpError('PAYLOAD_TOO_LARGE', '请求体过大', { destroyReq: true });
    }
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

module.exports = { CODES, HttpError, sendJson, sendError, readJson, readRaw, readRawBuffer, overContentLength };

'use strict';
// Stripe 最小客户端（零 SDK）：Checkout Session / Customer Portal / webhook 验签。
// API：application/x-www-form-urlencoded + Bearer；密钥只在后端（STRIPE_SECRET_KEY/STRIPE_WEBHOOK_SECRET）。
// webhook 验签：Stripe-Signature "t=...,v1=..." → HMAC-SHA256(secret, `${t}.${rawBody}`)，±300s 容忍。
// 调用错误统一抛 SERVICE_UNAVAILABLE（细节打日志，不向客户端泄露）。

const crypto = require('node:crypto');
const { HttpError } = require('./http');

const API_BASE = 'https://api.stripe.com/v1';
const WEBHOOK_TOLERANCE_MS = 300 * 1000;
const CHECKOUT_API_VERSION = '2026-11-18.endive';

function formEncode(obj) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    p.append(k, String(v));
  }
  return p.toString();
}

async function stripeCall(fetchImpl, cfg, method, path, form, requestOpts = {}) {
  const headers = {
    Authorization: 'Bearer ' + cfg.stripe.secretKey,
    'Content-Type': 'application/x-www-form-urlencoded'
  };
  if (requestOpts.idempotencyKey) headers['Idempotency-Key'] = requestOpts.idempotencyKey;
  if (requestOpts.apiVersion) headers['Stripe-Version'] = requestOpts.apiVersion;
  let res;
  try {
    res = await fetchImpl(API_BASE + path, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : formEncode(form || {})
    });
  } catch (err) {
    if (!requestOpts.quiet) console.error('[stripe] fetch 失败:', err && err.message);
    throw new HttpError('SERVICE_UNAVAILABLE', '支付服务暂时不可用');
  }
  if (!res.ok) {
    if (!requestOpts.quiet) console.error('[stripe]', method, path, '→', res.status, String(await res.text().catch(() => '')).slice(0, 300));
    throw new HttpError('SERVICE_UNAVAILABLE', '支付服务暂时不可用');
  }
  return res.json();
}

// 订阅升级：先用同一个 proration_date 预览，再更新同一 subscription item。
// 这样 Stripe 会把旧方案未使用额度作为负数行抵扣，并只对净差额立即开票。
async function retrieveSubscription(fetchImpl, cfg, subscriptionId) {
  const q = '?expand%5B%5D=items.data.price&expand%5B%5D=latest_invoice';
  return stripeCall(fetchImpl, cfg, 'GET', '/subscriptions/' + encodeURIComponent(subscriptionId) + q);
}

async function retrievePrice(fetchImpl, cfg, priceId) {
  return stripeCall(fetchImpl, cfg, 'GET', '/prices/' + encodeURIComponent(priceId));
}

async function cancelSubscriptionNow(fetchImpl, cfg, subscriptionId, idempotencyKey) {
  return stripeCall(fetchImpl, cfg, 'DELETE', '/subscriptions/' + encodeURIComponent(subscriptionId), {}, { idempotencyKey });
}

async function previewSubscriptionUpgrade(fetchImpl, cfg, { subscriptionId, itemId, priceId, prorationDate }) {
  return stripeCall(fetchImpl, cfg, 'POST', '/invoices/create_preview', {
    subscription: subscriptionId,
    'subscription_details[items][0][id]': itemId,
    'subscription_details[items][0][price]': priceId,
    'subscription_details[proration_behavior]': 'always_invoice',
    'subscription_details[proration_date]': prorationDate
  });
}

async function updateSubscriptionPrice(fetchImpl, cfg, {
  subscriptionId, itemId, priceId, tierKey, prorationDate, idempotencyKey
}) {
  return stripeCall(fetchImpl, cfg, 'POST', '/subscriptions/' + encodeURIComponent(subscriptionId), {
    'items[0][id]': itemId,
    'items[0][price]': priceId,
    proration_behavior: 'always_invoice',
    proration_date: prorationDate,
    payment_behavior: 'pending_if_incomplete',
    'metadata[tier_key]': tierKey,
    'metadata[plan_key]': tierKey,
    'expand[0]': 'latest_invoice.payment_intent'
  }, { idempotencyKey });
}

// 创建 Checkout Session（mode=subscription 自动续费订阅 / mode=payment 单次购买）：
// price 由调用方按通道选好（recurring / one_time）；allowed_payment_method_types 由配置列表展开 N 槽。
// 订阅模式才带 subscription_data.metadata（mode=payment 下 Stripe 会拒绝该参数）。
// 前端只拿托管 URL 或 Embedded Checkout client secret；Secret API key 永不离开服务端。
async function createCheckoutSession(fetchImpl, cfg, { priceId, userId, email, origin, tierKey, months, mode, paymentMethods, embedded = false, elements = false }) {
  const successUrl = origin + '/pages/premium.html?paid=1';
  const cancelUrl = origin + '/pages/premium.html?canceled=1';
  const form = {
    mode: mode === 'payment' ? 'payment' : 'subscription',
    'line_items[0][price]': priceId,
    'line_items[0][quantity]': 1,
    client_reference_id: userId,
    customer_email: email,
    'metadata[tier_key]': tierKey,
    'metadata[months]': months
  };
  const requestOpts = { apiVersion: CHECKOUT_API_VERSION };
  if (elements) {
    form.ui_mode = 'elements';
    form.return_url = origin + '/pages/premium.html?checkout=subscription-return&session_id={CHECKOUT_SESSION_ID}';
  } else if (embedded) {
    // Stripe's current Checkout API renamed the embedded surface to
    // `embedded_page`. Older API versions accepted `embedded`, but current
    // live accounts reject it with invalid_request_error.
    form.ui_mode = 'embedded_page';
    form.return_url = origin + '/pages/premium.html?checkout=return&session_id={CHECKOUT_SESSION_ID}';
  } else {
    form.success_url = successUrl;
    form.cancel_url = cancelUrl;
  }
  // Elements uses the Stripe Dashboard's dynamic methods, filtered for this subscription.
  if (!elements) (paymentMethods || []).forEach((m, i) => { form['allowed_payment_method_types[' + i + ']'] = m; });
  if (form.mode === 'subscription') {
    form['subscription_data[metadata][user_id]'] = userId;
    form['subscription_data[metadata][tier_key]'] = tierKey;
  }
  if (!elements && embedded && form.mode === 'subscription') {
    form['branding_settings[border_style]'] = 'rounded';
  }
  return stripeCall(fetchImpl, cfg, 'POST', '/checkout/sessions', form, requestOpts);
}

function retrieveCheckoutSession(fetchImpl, cfg, sessionId) {
  return stripeCall(fetchImpl, cfg, 'GET', '/checkout/sessions/' + encodeURIComponent(sessionId), undefined, { apiVersion: CHECKOUT_API_VERSION });
}

// 月付转年付：年付仍是既有 one_time 产品，但 Checkout 只收服务端计算后的净额。
// 商品名仅用于 Stripe 支付表单；权益档位和月份仍只信任本库 pending payment 行。
async function createProratedAnnualCheckout(fetchImpl, cfg, {
  amount, currency, productName, userId, email, origin, tierKey, months,
  sourceSubscriptionId, paymentMethods, embedded = false, idempotencyKey
}) {
  const form = {
    mode: 'payment',
    'line_items[0][price_data][currency]': currency,
    'line_items[0][price_data][unit_amount]': amount,
    'line_items[0][price_data][product_data][name]': productName,
    'line_items[0][quantity]': 1,
    client_reference_id: userId,
    customer_email: email,
    'metadata[tier_key]': tierKey,
    'metadata[months]': months,
    'metadata[conversion]': 'monthly_to_annual',
    'metadata[source_subscription]': sourceSubscriptionId
  };
  if (embedded) {
    form.ui_mode = 'embedded_page';
    form.return_url = origin + '/pages/premium.html?checkout=return&session_id={CHECKOUT_SESSION_ID}';
  } else {
    form.success_url = origin + '/pages/premium.html?paid=1';
    form.cancel_url = origin + '/pages/premium.html?canceled=1';
  }
  (paymentMethods || []).forEach((m, i) => { form['allowed_payment_method_types[' + i + ']'] = m; });
  return stripeCall(fetchImpl, cfg, 'POST', '/checkout/sessions', form, { apiVersion: CHECKOUT_API_VERSION, idempotencyKey });
}

// Customer Portal（取消/换卡/看账单，Stripe 托管页面）
async function createPortalSession(fetchImpl, cfg, { customerId, origin }) {
  return stripeCall(fetchImpl, cfg, 'POST', '/billing_portal/sessions', {
    customer: customerId,
    return_url: origin + '/pages/premium.html'
  });
}

// 验签并返回事件对象；无效签名 400（Stripe 重试约定）；now 参数仅供测试注入
function verifyWebhook(rawBody, sigHeader, secret, now = Date.now()) {
  if (!sigHeader || typeof sigHeader !== 'string') {
    throw new HttpError('VALIDATION', '签名缺失');
  }
  let ts = null;
  let v1 = null;
  for (const part of sigHeader.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === 't') ts = v;
    else if (k === 'v1') v1 = v;
  }
  if (!ts || !v1 || !/^\d+$/.test(ts)) throw new HttpError('VALIDATION', '签名格式非法');
  if (Math.abs(now - Number(ts) * 1000) > WEBHOOK_TOLERANCE_MS) {
    throw new HttpError('VALIDATION', '签名已过期');
  }
  const expected = crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(v1, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError('VALIDATION', '签名校验失败');
  }
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new HttpError('VALIDATION', '事件体解析失败');
  }
}

module.exports = {
  createCheckoutSession, createPortalSession, verifyWebhook, stripeCall,
  retrieveSubscription, retrievePrice, retrieveCheckoutSession, cancelSubscriptionNow,
  createProratedAnnualCheckout, previewSubscriptionUpgrade, updateSubscriptionPrice
};

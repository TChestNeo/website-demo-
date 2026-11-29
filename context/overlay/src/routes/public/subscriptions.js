'use strict';
// 在线支付（Stripe 混合模式）——付费页契约：
//   GET  /api/subscription/status   （公开）?currency=（缺省 myr）{ enabled, mode:'hybrid', prices{hasPrice,hasOnce}, onceMethods, ...会话态附 tier/tierExpiresAt/hasPortal }
//   POST /api/subscription/checkout （会话）{ tierKey, mode:'subscription'|'once', currency?='myr' } → { url }（Stripe Checkout 跳转，前端零密钥）
// 多币种（v0.2.12.0）：currency 由服务端解析 Price ID（前端给 price id 可伪造，永不信任）；
//   myr = legacy env Price（马来西亚本地价 RM12/23.50…）；usd+14 币 = STRIPE_CATALOG_B64 目录
//   （单位价值低于 MYR 的币种按 MYR 价档、高于 MYR 的按 USD 价档，月价向上收敛到 X.50/X.99）；
//   非 myr 只允许卡付。
//   POST /api/subscription/portal   （会话）→ { url }（Customer Portal：取消/换卡/账单；仅订阅用户）
//   POST /api/webhooks/stripe       （Stripe 服务器→服务器，HMAC 验签）
// 混合通道：subscription = 自动续费订阅（仅卡类支撑反复扣款，Apple Pay 随卡自动出现）；
// once = 每年支付 1 年（v0.2.13.0：月价 ×10 送 2 个月，一次付清不自动续费；FPX 网银/支付宝/GrabPay
// 等一次性支付方式，webhook 以 session.mode=payment 区分，审计 via=stripe_once，到期顺延 +12 个月）。
// 口径：支付/续费 = tier 提升 + 到期顺延（tier_expires_at，NULL=管理员永久授予）；
// 取消（customer.subscription.deleted）= 立即降 free；到期惰性降级兜底（/auth/me 等读取路径）。
// 等级阶梯：free(普通用户，注册默认) < basic(学生价 RM12/月) < premium < ultra；降级一律落 free。
// 幂等：stripe_event_id 去重 + 行状态机（pending→paid 只一次）；tier_key/months 一律取本库 pending 行
// （checkout 时由服务端写入），绝不信任 webhook 事件里的 metadata/金额口径。
// 财务口径不变：payments 是支付事件账，不对接 ledger（流水账仍人工记账，Stripe 打款到账后录 income）。
// 审计口径：Stripe 触发的 tier 变更写 set_tier 审计行（actor=stripe，actor_id = 被开通用户自身 id——
// 保留 v1 财报重放 actor 口径），prev.from/next.to/via 直接映射 v1 admin_audit_log detail 形状。
// v2 差异：enforceTierExpiry 复用 src/tiers.js（审计 action=tier_expire）；auditTier → audit() 哈希链。

const { HttpError, sendJson, readJson, readRaw } = require('../../http');
const { requireSession, authenticate } = require('../../middleware/auth');
const { insertWithId, pad6 } = require('../../ids');
const {
  createCheckoutSession, createPortalSession, verifyWebhook,
  retrieveSubscription, retrievePrice, retrieveCheckoutSession, cancelSubscriptionNow, createProratedAnnualCheckout,
  previewSubscriptionUpgrade, updateSubscriptionPrice
} = require('../../stripe');
const { enforceTierExpiry, TIER_RANK } = require('../../tiers');
const { recomputeAndApply, TIER_OF, TIER_KEYS, TEAM_PACKAGE_OF, TEAM_PACKAGE_RANK, SUPER_PLUS_200 } = require('../../entitlements');
const { audit } = require('../../audit');
const { studentShape, studentRefresh } = require('../../students');

const { createProvider } = require('../../student-verification/providers');
const { refreshVerification, activeVerification, verificationState } = require('../../student-verification/state');

// 扩容订阅（slots-*）：独立 team_cap_addon 链，不参与 tier 重算（teams.js 读侧取 max）
const SLOT_OF = { 'slots-basic': 'basic', 'slots-plus': 'plus', 'slots-premium': 'premium', 'slots-ultra': 'ultra' };
const SLOT_KEYS = Object.keys(SLOT_OF);
const MONTHS = 1; // 订阅：月付（自动续费）
const ONCE_MONTHS = 12; // once（每年支付）= 一次付清 1 年；row.months 落 12 → applyPaid 到期顺延 12 个月
const SUPER_PLUS_200_MONTHLY = { myr: 14990, usd: 4999 };

// ── 多币种解析（v0.2.12.0）──
// 空/缺省 → myr（legacy env Price，向后兼容）。其余币必须出现在 catalog 才给会话；
// Price ID 一律服务端解析——前端传 id 可伪造，永不信任。
function normalizeCurrency(raw) {
  const c = String(raw || '').trim().toLowerCase();
  return c === '' ? 'myr' : c;
}
function priceIdFor(cfg, tierKey, currency, mode) {
  if (tierKey === SUPER_PLUS_200) {
    if (!Object.hasOwn(SUPER_PLUS_200_MONTHLY, currency)) return '';
    const id = configuredPriceId(cfg, tierKey, currency, mode);
    if (!id || TIER_KEYS.some((key) => key !== SUPER_PLUS_200 &&
      configuredPriceId(cfg, key, currency, mode) === id)) return '';
    return id;
  }
  return configuredPriceId(cfg, tierKey, currency, mode);
}

function configuredPriceId(cfg, tierKey, currency, mode) {
  if (currency === 'myr') return ((mode === 'once' ? cfg.stripe.pricesOnce : cfg.stripe.prices) || {})[tierKey] || '';
  const catalog = cfg.stripe.catalog || {};
  const cat = Object.hasOwn(catalog, currency) && catalog[currency];
  const p = cat && Object.hasOwn(cat, tierKey) && cat[tierKey];
  return (p && p[mode === 'once' ? 'once' : 'sub']) || '';
}

async function retrieveSuperPlus200Price(fetchImpl, cfg, priceId, currency, mode = 'subscription') {
  const price = await retrievePrice(fetchImpl, cfg, priceId);
  const once = mode === 'once';
  const expected = SUPER_PLUS_200_MONTHLY[currency] * (once ? 10 : 1);
  const recurring = price && price.recurring;
  const validMode = once
    ? price && price.type === 'one_time' && !recurring
    : price && price.type === 'recurring' && recurring && recurring.interval === 'month' &&
      recurring.interval_count === 1 && recurring.usage_type === 'licensed';
  const expectedProduct = cfg.stripe.superPlus200Product;
  const productId = typeof price?.product === 'string' ? price.product : price?.product?.id;
  if (!price || price.id !== priceId || price.active !== true || price.currency !== currency
      || price.unit_amount !== expected || !validMode || (expectedProduct && expectedProduct !== productId)) {
    throw new HttpError('PAYMENTS_DISABLED', 'SUPER_PLUS_200_UNAVAILABLE');
  }
  return price;
}
// 支付方式：FPX/支付宝/GrabPay 是马区一次性方式，只挂 myr 会话；非 myr 一律纯卡（订阅本就只卡）。
function paymentMethodsFor(cfg, currency, mode) {
  if (currency !== 'myr') return ['card'];
  return mode === 'once' ? cfg.stripe.oncePaymentMethods : cfg.stripe.paymentMethods;
}

// 套餐不是单一线性等级：pkg-* 同时含会员等级与团队套餐权益。
// 升级必须在两个维度都不倒退，并至少有一项提升；降级交给 Portal/周期末处理。
function planVector(planKey) {
  return {
    tier: TIER_RANK[TIER_OF[planKey] || 'free'] || 0,
    team: TEAM_PACKAGE_RANK[TEAM_PACKAGE_OF[planKey] || ''] || 0,
    effort: Number(planKey === SUPER_PLUS_200)
  };
}
function isStrictUpgrade(fromPlan, toPlan) {
  if (!fromPlan || !toPlan || fromPlan === toPlan) return false;
  const a = planVector(fromPlan);
  const b = planVector(toPlan);
  return b.tier >= a.tier && b.team >= a.team && b.effort >= a.effort
    && (b.tier > a.tier || b.team > a.team || b.effort > a.effort);
}
function activeUpgradeSubscription(db, userId) {
  const rows = db.prepare(
    "SELECT * FROM subscriptions WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC"
  ).all(userId);
  if (rows.length !== 1) return { row: null, count: rows.length };
  return { row: rows[0], count: 1 };
}
function activeComplimentaryEntitlement(db, userId, nowIso = new Date().toISOString()) {
  const rows = db.prepare(
    "SELECT tier, expires_at, source FROM admin_entitlements WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)"
  ).all(userId, nowIso);
  let best = null;
  for (const row of rows) {
    const rank = TIER_RANK[TIER_OF[row.tier]] || 0;
    const team = TEAM_PACKAGE_RANK[TEAM_PACKAGE_OF[row.tier]] || 0;
    if (!rank) continue;
    if (!best || rank > best.rank || (rank === best.rank &&
        (team > best.team || (team === best.team && best.expires_at && (!row.expires_at || row.expires_at > best.expires_at))))) {
      best = { ...row, rank, team };
    }
  }
  return best;
}

async function complimentaryPurchaseQuote(fetchImpl, cfg, db, userId, tierKey, currency, mode) {
  const grant = activeComplimentaryEntitlement(db, userId);
  if (!grant) throw new HttpError('CONFLICT', 'COMPLIMENTARY_SUBSCRIPTION_NOT_FOUND');
  const samePlanAnnual = mode === 'once' && grant.tier === tierKey;
  if (!samePlanAnnual && !isStrictUpgrade(grant.tier, tierKey)) {
    throw new HttpError('CONFLICT', 'COMPLIMENTARY_UPGRADE_NOT_HIGHER');
  }
  const priceId = priceIdFor(cfg, tierKey, currency, mode);
  if (!cfg.stripe.enabled || !cfg.stripe.secretKey || !priceId) throw new HttpError('PAYMENTS_DISABLED', '在线支付未开通');
  const price = tierKey === SUPER_PLUS_200
    ? await retrieveSuperPlus200Price(fetchImpl, cfg, priceId, currency, mode)
    : await retrievePrice(fetchImpl, cfg, priceId);
  const amount = Number(price && price.unit_amount);
  const priceCurrency = String(price && price.currency || '').toLowerCase();
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new HttpError('SERVICE_UNAVAILABLE', 'COMPLIMENTARY_UPGRADE_PRICE_INVALID');
  if (priceCurrency !== currency) throw new HttpError('CONFLICT', 'UPGRADE_CURRENCY_MISMATCH');
  return {
    fromPlan: grant.tier,
    toPlan: tierKey,
    mode,
    complimentary: true,
    gifted: true,
    giftExpiresAt: grant.expires_at || null,
    upgradeCharge: amount,
    unusedCredit: 0,
    taxAmount: 0,
    amountDue: amount,
    currency,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString()
  };
}
function stripeSubscriptionItem(sub) {
  const items = sub && sub.items && Array.isArray(sub.items.data) ? sub.items.data : [];
  return items.length === 1 && items[0] && items[0].id ? items[0] : null;
}
function prorationSummary(invoice) {
  const lines = invoice && invoice.lines && Array.isArray(invoice.lines.data) ? invoice.lines.data : [];
  let credit = 0;
  let charge = 0;
  for (const line of lines) {
    const details = line && line.parent && line.parent.subscription_item_details;
    const isProration = line && (line.proration === true || (details && details.proration === true));
    if (!isProration) continue;
    const amount = Number(line.amount || 0);
    if (amount < 0) credit += Math.abs(amount);
    else charge += amount;
  }
  // Stripe invoice previews are the authority for tax. Newer API versions
  // return `total_taxes`; older fixtures/accounts may still expose
  // `total_tax_amounts`. Never estimate tax in the browser.
  const taxRows = invoice && (Array.isArray(invoice.total_taxes)
    ? invoice.total_taxes
    : (Array.isArray(invoice.total_tax_amounts) ? invoice.total_tax_amounts : []));
  const taxAmount = taxRows.reduce((sum, row) => {
    const amount = Number(row && row.amount);
    return sum + (Number.isSafeInteger(amount) && amount > 0 ? amount : 0);
  }, 0);
  return {
    unusedCredit: credit,
    upgradeCharge: charge,
    taxAmount,
    amountDue: Math.max(0, Number(invoice && invoice.amount_due || 0)),
    subtotal: Number(invoice && invoice.subtotal || 0),
    total: Number(invoice && invoice.total || 0),
    currency: String(invoice && invoice.currency || '').toLowerCase()
  };
}
function validProrationDate(raw) {
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) return null;
  const now = Math.floor(Date.now() / 1000);
  // 报价最多保留 10 分钟；也不接受未来时间，避免客户端操纵抵扣秒数。
  if (n > now || n < now - 600) return null;
  return n;
}

function annualConversionMarker(subscriptionId) {
  return 'annual-credit:' + subscriptionId;
}

function annualConversionSource(promoId) {
  const value = String(promoId || '');
  return value.startsWith('annual-credit:') ? value.slice('annual-credit:'.length) : '';
}

function annualProductName(tierKey) {
  return ({
    basic: 'M.NationWorld Plus · Annual',
    premium: 'M.NationWorld Premium · Annual',
    ultra: 'M.NationWorld Super · Annual',
    'pkg-premium': 'M.NationWorld Premium+ · Annual',
    'pkg-ultra': 'M.NationWorld Super+ · Annual',
    [SUPER_PLUS_200]: 'M.NationWorld Super+ 200 · Annual'
  })[tierKey] || 'M.NationWorld Annual';
}

// Stripe 的年付 SKU 是一次性 Price，不能直接用 subscription update 做周期切换。
// 这里以 Stripe 当前月付 item 与年付 Price 为权威，按剩余秒数计算未使用额度；
// 确认时用同一个 prorationDate 重算，客户端不能伪造抵扣或最终金额。
async function annualConversionQuote(fetchImpl, cfg, active, tierKey, currency, annualPriceId, prorationDate) {
  if (!(active.plan_key === tierKey || isStrictUpgrade(active.plan_key, tierKey))) {
    throw new HttpError('CONFLICT', 'ANNUAL_CONVERSION_DOWNGRADE');
  }
  const stripeSub = await retrieveSubscription(fetchImpl, cfg, active.stripe_subscription_id);
  const item = stripeSubscriptionItem(stripeSub);
  if (!item || !['active', 'trialing'].includes(String(stripeSub.status || ''))) {
    throw new HttpError('CONFLICT', 'ANNUAL_CONVERSION_UNAVAILABLE');
  }
  const annualPrice = tierKey === SUPER_PLUS_200
    ? await retrieveSuperPlus200Price(fetchImpl, cfg, annualPriceId, currency, 'once')
    : await retrievePrice(fetchImpl, cfg, annualPriceId);
  const monthlyPrice = item.price || {};
  const monthlyAmount = Number(monthlyPrice.unit_amount);
  const annualAmount = Number(annualPrice && annualPrice.unit_amount);
  const monthlyCurrency = String(monthlyPrice.currency || stripeSub.currency || active.currency || '').toLowerCase();
  const annualCurrency = String(annualPrice && annualPrice.currency || '').toLowerCase();
  if (!Number.isSafeInteger(monthlyAmount) || monthlyAmount < 0 || !Number.isSafeInteger(annualAmount) || annualAmount <= 0) {
    throw new HttpError('SERVICE_UNAVAILABLE', 'ANNUAL_CONVERSION_PRICE_INVALID');
  }
  if (monthlyCurrency !== currency || annualCurrency !== currency) throw new HttpError('CONFLICT', 'UPGRADE_CURRENCY_MISMATCH');
  const start = Number(item.current_period_start || stripeSub.current_period_start || 0);
  const end = Number(item.current_period_end || stripeSub.current_period_end || 0);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || prorationDate < start || prorationDate >= end) {
    throw new HttpError('CONFLICT', 'ANNUAL_CONVERSION_PERIOD_INVALID');
  }
  const remainingSeconds = end - prorationDate;
  const periodSeconds = end - start;
  const unusedCredit = Math.min(monthlyAmount, Math.max(0, Math.floor(monthlyAmount * remainingSeconds / periodSeconds)));
  const amountDue = Math.max(0, annualAmount - unusedCredit);
  if (amountDue <= 0) throw new HttpError('CONFLICT', 'ANNUAL_CONVERSION_ZERO_AMOUNT');
  return {
    fromPlan: active.plan_key,
    toPlan: tierKey,
    prorationDate,
    expiresAt: new Date((prorationDate + 600) * 1000).toISOString(),
    annualTotal: annualAmount,
    unusedCredit,
    // This conversion currently creates a net one-time Checkout amount with
    // automatic tax disabled, so the authoritative tax for this quote is 0.
    taxAmount: 0,
    amountDue,
    currency,
    currentPeriodEnd: new Date(end * 1000).toISOString(),
    sourceSubscriptionId: active.stripe_subscription_id
  };
}

// 到期顺延：现有到期（未过期）→ 从它顺延；否则从 now 顺延。日历月加（对齐 Stripe 月结周期）。
function extendExpiry(existing, months, nowIso) {
  const base = existing && existing > nowIso ? new Date(existing) : new Date(nowIso);
  const d = new Date(base);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
}

// ── v0.2.59.54 Stripe 时间戳兼容：webhook 的 period.start/end 是 Unix 秒（number）──
// 统一转换：Unix 秒 → ISO UTC；已是 ISO 字符串 → 规范化保持；空值/非法 → null。
// 数据库只允许存 ISO UTC 文本，绝不混存 Unix 秒。
function stripeTime(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const ms = value < 1e12 ? value * 1000 : value; // >1e12 视为毫秒（防呆）
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function invoiceSubscriptionId(invoice) {
  const reference = invoice.subscription || invoice.parent?.subscription_details?.subscription;
  return typeof reference === 'string' ? reference : reference?.id;
}

// 支付落账 + 权益生效（P0-3：tier/team_package 由 entitlements.recomputeAndApply 唯一权威重算）。
// row 必须是本库 pending 行：tier_key/months 可信。幂等：event 已处理 / 行已 paid → false。
// 订阅行（有 stripe_subscription_id）→ active=1、entitlement NULL（权益随订阅存续）；
// once 行（无订阅）→ entitlement_expires_at = now + months（到期由重算器天然回落）。
function applyPaid(db, cfg, row, opts) {
  if (row.status === 'paid') return false;
  if (db.prepare("SELECT 1 FROM payments WHERE stripe_event_id = ? AND status = 'paid'").get(opts.eventId)) return false;
  const slotTier = SLOT_OF[row.tier_key];
  if (slotTier) return applySlotsPaid(db, cfg, row, opts, slotTier); // 扩容订阅：只写 team_cap_addon，不动 tier
  const target = TIER_OF[row.tier_key];
  if (!target) { console.log('[webhook] 未知 tier_key ' + row.tier_key + '，忽略'); return false; } // 绝不信任行外输入
  const iso = new Date().toISOString();
  // 043：订阅行的 payments entitlement 直取 Stripe current_period_end（不再从 webhook 到达时间推算）；
  // v0.2.59.54：经 stripeTime 统一转 ISO UTC（真实 webhook 是 Unix 秒）；
  // once 行无 period → extendExpiry 兜底（一次付清 1 年）。订阅权益本身由 subscriptions 账本承载。
  const entitlement = stripeTime(opts.currentPeriodEnd) || extendExpiry(null, row.months || 12, iso);
  db.prepare("UPDATE payments SET status = 'paid', paid_at = ?, stripe_event_id = ?, "
    + 'stripe_invoice_id = COALESCE(stripe_invoice_id, ?), stripe_subscription_id = COALESCE(stripe_subscription_id, ?), '
    + 'amount_micro = ?, currency = ?, entitlement_expires_at = ? WHERE id = ? AND status = \'pending\'')
    .run(iso, opts.eventId, opts.invoiceId || null, opts.subscriptionId || null,
      opts.amountMicro, opts.currency || 'myr', entitlement, row.id);
  if (opts.customerId) {
    db.prepare('UPDATE users SET stripe_customer_id = COALESCE(stripe_customer_id, ?) WHERE id = ?')
      .run(opts.customerId, row.user_id);
  }
  // 统一权益重算（订阅/年付/管理员授权并存时取最高；低档不延长高档；取消回落仍有档）
  recomputeAndApply(db, row.user_id, { via: opts.via || 'stripe' });
  return true;
}

// 扩容订阅落账（FC v10.28.51.0 slots-*）：payments 记 paid + users.team_cap_addon/expiry 生效。
// 到期顺延与订阅同款日历月；tier 不动、audit 不记 set_tier（payments 行即财务审计；团队上限变化 teams.js 实时读列）。
function applySlotsPaid(db, cfg, row, opts, slotTier) {
  const iso = new Date().toISOString();
  db.prepare("UPDATE payments SET status = 'paid', paid_at = ?, stripe_event_id = ?, "
    + 'stripe_invoice_id = COALESCE(stripe_invoice_id, ?), stripe_subscription_id = COALESCE(stripe_subscription_id, ?), '
    + 'amount_micro = ?, currency = ? WHERE id = ? AND status = \'pending\'')
    .run(iso, opts.eventId, opts.invoiceId || null, opts.subscriptionId || null,
      opts.amountMicro, opts.currency || 'myr', row.id);
  if (opts.customerId) {
    db.prepare('UPDATE users SET stripe_customer_id = COALESCE(stripe_customer_id, ?) WHERE id = ?')
      .run(opts.customerId, row.user_id);
  }
  const user = db.prepare('SELECT team_cap_addon, team_cap_expires_at FROM users WHERE id = ?').get(row.user_id);
  if (!user) return false;
  const expiry = extendExpiry(user.team_cap_expires_at, row.months || 1, iso);
  db.prepare('UPDATE users SET team_cap_addon = ?, team_cap_expires_at = ?, updated_at = ? WHERE id = ?')
    .run(slotTier, expiry, iso, row.user_id);
  console.log('[webhook] slots 扩容生效 ' + row.tier_key + ' → ' + row.user_id + ' 到期 ' + expiry);
  return true;
}

// 支付成功回跳/取消回跳的页面 URL 前缀：请求 Origin（白名单内）→ STRIPE_RETURN_ORIGIN → 白名单首项 → 本地默认
function returnOrigin(ctx, req) {
  const cfg = ctx.config;
  if (cfg.stripe.returnOrigin) return cfg.stripe.returnOrigin;
  const o = req.headers.origin || '';
  if (o && cfg.frontendOrigins.includes(o)) return o;
  if (cfg.frontendOrigins[0]) return cfg.frontendOrigins[0];
  return 'http://127.0.0.1:8080';
}

// ── v0.2.59.59 乱序兜底：持久化「invoice 先到、session 未到」的待关联发票 ──
function persistPendingInvoice(db, cfg, data) {
  if (!data.invoiceId) return;
  // period 一律经 stripeTime 转 ISO UTC 持久化（真实 webhook 是 Unix 秒；库内绝不混存）
  const ps = stripeTime(data.periodStart);
  const pe = stripeTime(data.periodEnd);
  const existing = db.prepare('SELECT id FROM stripe_pending_invoices WHERE invoice_id = ?').get(data.invoiceId);
  if (existing) {
    db.prepare(`UPDATE stripe_pending_invoices SET
        subscription_id = COALESCE(subscription_id, ?),
        customer_id = COALESCE(customer_id, ?),
        period_start = COALESCE(period_start, ?),
        period_end = COALESCE(period_end, ?)
      WHERE id = ?`)
      .run(data.subscriptionId || null, data.customerId || null, ps, pe, existing.id);
    return;
  }
  insertWithId(db, 'stripe_pending_invoices',
    ['invoice_id', 'subscription_id', 'customer_id', 'amount_micro', 'currency', 'period_start', 'period_end', 'consumed', 'created_at'],
    [data.invoiceId, data.subscriptionId || null, data.customerId || null, data.amountMicro || 0,
      data.currency || 'myr', ps, pe, 0, new Date().toISOString()],
    (s) => 'SPI-' + pad6(s));
}

// session 事件开通后：把该订阅/客户相关的待关联发票补进账本（真实 Stripe period）并标消费
function reconcilePendingInvoices(db, cfg, ctxData) {
  const iso = new Date().toISOString();
  const rows = db.prepare(`SELECT * FROM stripe_pending_invoices
    WHERE consumed = 0 AND (subscription_id = ? OR (subscription_id IS NULL AND customer_id = ?))`)
    .all(ctxData.subscriptionId || '', ctxData.customerId || '');
  for (const p of rows) {
    // 账本必须已存在（session 事件已 upsert）→ 补写真实 period
    const sub = db.prepare('SELECT * FROM subscriptions WHERE stripe_subscription_id = ?').get(ctxData.subscriptionId);
    if (!sub) continue; // 本订阅尚无账本行（不该发生；保留 pending 等待）
    db.prepare(`UPDATE subscriptions SET
        current_period_start = COALESCE(?, current_period_start),
        current_period_end = COALESCE(?, current_period_end),
        updated_at = ? WHERE stripe_subscription_id = ?`)
      .run(p.period_start || null, p.period_end || null, iso, ctxData.subscriptionId);
    // 该订阅已付 payments 行的 entitlement 也改为真实 period（不占位）
    db.prepare("UPDATE payments SET entitlement_expires_at = COALESCE(?, entitlement_expires_at) WHERE stripe_subscription_id = ? AND status = 'paid'")
      .run(p.period_end || null, ctxData.subscriptionId);
    db.prepare('UPDATE stripe_pending_invoices SET consumed = 1 WHERE id = ?').run(p.id);
  }
  // 补写后按真实 period 重算权益
  if (rows.length && ctxData.userId) recomputeAndApply(db, ctxData.userId, { via: 'stripe' });
}

// ── 043 订阅账本：subscriptions 表按 stripe_subscription_id upsert（自动续费权威账本）──
// 到期直取 Stripe current_period_end；金额/币种/套餐照实落账。finance.js 的 MRR/activeSubs 直读此表。
function upsertSubscription(db, cfg, data) {
  if (!data.stripeSubscriptionId) return;
  if (!data.tierKey) { console.log('[webhook] 订阅账本跳过（tierKey 缺失）' + data.stripeSubscriptionId); return; }
  const existing = db.prepare('SELECT * FROM subscriptions WHERE stripe_subscription_id = ?').get(data.stripeSubscriptionId);
  const iso = new Date().toISOString();
  // v0.2.59.54：period 一律经 stripeTime 转 ISO UTC 后写库（Unix 秒/ISO 字符串统一；非法回退旧值）
  const periodStart = stripeTime(data.currentPeriodStart) || (existing && existing.current_period_start) || null;
  const periodEnd = stripeTime(data.currentPeriodEnd) || (existing && existing.current_period_end) || null;
  if (existing) {
    if (existing.status === 'canceled' || (existing.current_period_end && periodEnd < existing.current_period_end)) return;
    db.prepare(`UPDATE subscriptions SET status = ?, plan_key = ?, tier_key = ?, amount_micro = COALESCE(?, amount_micro),
      currency = COALESCE(?, currency), current_period_start = COALESCE(?, current_period_start),
      current_period_end = COALESCE(?, current_period_end), updated_at = ? WHERE stripe_subscription_id = ?`)
      .run(data.status || 'active', data.planKey || existing.plan_key, data.tierKey || existing.tier_key,
        data.amountMicro != null ? data.amountMicro : null, data.currency || null,
        periodStart, periodEnd, iso, data.stripeSubscriptionId);
    return;
  }
  insertWithId(db, 'subscriptions',
    ['user_id', 'plan_key', 'tier_key', 'stripe_subscription_id', 'status', 'amount_micro', 'currency', 'current_period_start', 'current_period_end', 'created_at', 'updated_at'],
    [data.userId, data.planKey, data.tierKey, data.stripeSubscriptionId, data.status || 'active',
      data.amountMicro || 0, data.currency || 'myr', periodStart, periodEnd, iso, iso],
    (s) => 'SUB-' + pad6(s));
}

// checkout 会话事件（completed / async_payment_succeeded）：落 customer/subscription id + 会话发票号；
// payment_status=paid 才开通（FPX 异步到账时 completed 为 unpaid，等 async 事件）
async function handleSession(db, cfg, event, fetchImpl) {
  const s = event.data.object || {};
  const row = db.prepare('SELECT * FROM payments WHERE stripe_session_id = ?').get(s.id);
  if (!row) { console.log('[webhook] 未知会话 ' + s.id); return; }
  if (row.status === 'paid') return;
  if (s.subscription) {
    db.prepare('UPDATE payments SET stripe_subscription_id = ? WHERE id = ? AND stripe_subscription_id IS NULL')
      .run(s.subscription, row.id);
  }
  // 043 首期跨事件幂等：会话发票号落 payments（invoice 事件按同一发票号去重，两种顺序都只记一笔）
  if (s.invoice && !row.stripe_invoice_id) {
    db.prepare('UPDATE payments SET stripe_invoice_id = ? WHERE id = ? AND stripe_invoice_id IS NULL')
      .run(s.invoice, row.id);
  }
  if (s.customer) {
    db.prepare('UPDATE users SET stripe_customer_id = COALESCE(stripe_customer_id, ?) WHERE id = ?')
      .run(s.customer, row.user_id);
  }
  if (s.payment_status !== 'paid') return;
  // 043：订阅事件也 upsert 账本（period 尚无——等 invoice.paid 补齐；status 先立 active）
  if (s.subscription && s.mode !== 'payment') {
    upsertSubscription(db, cfg, {
      stripeSubscriptionId: s.subscription, userId: row.user_id,
      planKey: row.tier_key, tierKey: TIER_OF[row.tier_key],
      amountMicro: s.amount_total || 0, currency: (s.currency || 'myr').toLowerCase(),
      status: 'active'
    });
  }
  // 月付转年付只有在付款已确认后才终止原月付；支付取消/失败不会影响现有订阅。
  const conversionSource = annualConversionSource(row.promo_id);
  if (conversionSource) {
    const owned = db.prepare('SELECT id, status FROM subscriptions WHERE stripe_subscription_id = ? AND user_id = ?').get(conversionSource, row.user_id);
    if (owned && owned.status === 'active') {
      await cancelSubscriptionNow(fetchImpl, cfg, conversionSource, 'mn-annual-cancel-' + row.id);
      db.prepare("UPDATE subscriptions SET status = 'canceled', updated_at = ? WHERE stripe_subscription_id = ? AND user_id = ?")
        .run(new Date().toISOString(), conversionSource, row.user_id);
    }
  }
  // 年付 once（mode=payment）无 subscription，审计 via=stripe_once 与订阅区分（财报口径可追溯）
  applyPaid(db, cfg, row, {
    eventId: event.id, subscriptionId: s.subscription || null, customerId: s.customer || null,
    invoiceId: s.invoice || null, // 043：会话发票号——invoice 事件按同一发票号幂等去重
    amountMicro: s.amount_total || 0, currency: (s.currency || 'myr').toLowerCase(),
    via: s.mode === 'payment' ? 'stripe_once' : 'stripe'
  });
  // v0.2.59.59 乱序兜底：session 到达后补关联此前「发票先到」持久化的真实 period
  if (s.subscription && s.mode !== 'payment') {
    reconcilePendingInvoices(db, cfg, {
      subscriptionId: s.subscription, customerId: s.customer || null, userId: row.user_id
    });
  }
}

// 发票已付（043 账本口径）：
// ① subscriptions 账本 upsert（period 直取 Stripe，先做、幂等——即使 payments 已由 session 事件记账）；
// ② payments 记账（首期 = pending 行转 paid；续费 = 新增一行）；同一发票号幂等去重。
function handleInvoicePaid(db, cfg, event) {
  const invoice = event.data.object || {};
  const inv = { ...invoice, subscription: invoiceSubscriptionId(invoice) };
  if (!inv.subscription) return;
  // period 直取发票行（webhook 载荷 lines.data[0].period；缺则用 invoice 顶层兜底）
  const line = (inv.lines && inv.lines.data && inv.lines.data[0]) || {};
  const period = line.period || null;
  const opts = {
    eventId: event.id, invoiceId: inv.id, customerId: inv.customer || null,
    amountMicro: inv.amount_paid || 0, currency: (inv.currency || 'myr').toLowerCase(),
    currentPeriodStart: period ? period.start : null,
    currentPeriodEnd: period ? period.end : null
  };

  // ── 定位 user/tier（与 payments 是否已记账无关；三种来源：pending 行 / 既有订阅行 / 发票 metadata）──
  const pending = db.prepare("SELECT * FROM payments WHERE stripe_subscription_id = ? AND status = 'pending' ORDER BY seq DESC LIMIT 1")
    .get(inv.subscription);
  let tierKey = null;
  let userId = null;
  if (pending) {
    tierKey = pending.tier_key;
    userId = pending.user_id;
  } else {
    const subRow = db.prepare('SELECT * FROM payments WHERE stripe_subscription_id = ? ORDER BY seq DESC LIMIT 1')
      .get(inv.subscription);
    if (subRow) {
      tierKey = subRow.tier_key;
      userId = subRow.user_id;
    } else {
      tierKey = (line.metadata && line.metadata.tier_key) || null;
      if (tierKey && inv.customer) {
        const u = db.prepare('SELECT id FROM users WHERE stripe_customer_id = ?').get(inv.customer);
        if (u) userId = u.id;
      }
    }
  }

  // ── ① 账本 upsert（先做：period 更新幂等）──
  if (userId && tierKey && TIER_OF[tierKey]) {
    upsertSubscription(db, cfg, {
      stripeSubscriptionId: inv.subscription, userId,
      planKey: tierKey, tierKey: TIER_OF[tierKey],
      amountMicro: inv.amount_paid || 0, currency: (inv.currency || 'myr').toLowerCase(),
      status: 'active', currentPeriodStart: opts.currentPeriodStart, currentPeriodEnd: opts.currentPeriodEnd
    });
  } else {
    // v0.2.59.59 乱序兜底：发票先于 session 到达且无法定位归属 →
    // 把真实 Stripe period 持久化到 pending 表，session 事件开通后补写（绝不依赖重发）
    persistPendingInvoice(db, cfg, {
      invoiceId: inv.id, subscriptionId: inv.subscription || null, customerId: inv.customer || null,
      amountMicro: inv.amount_paid || 0, currency: (inv.currency || 'myr').toLowerCase(),
      periodStart: opts.currentPeriodStart, periodEnd: opts.currentPeriodEnd
    });
    console.log('[webhook] 发票先到待关联 ' + inv.subscription + '（tier_key=' + tierKey + '）');
  }

  // ── ② payments 记账（幂等去重）──
  if (db.prepare('SELECT 1 FROM payments WHERE stripe_event_id = ? OR stripe_invoice_id = ?').get(event.id, inv.id)) {
    // 已由 session 事件记账：账本 period 已更新 → 补一次重算（invoice 重放同样幂等）
    if (userId) recomputeAndApply(db, userId, { via: 'stripe' });
    return;
  }
  if (pending) {
    applyPaid(db, cfg, pending, opts);
    return;
  }
  if (!userId || !tierKey || !TIER_OF[tierKey]) { console.log('[webhook] 未知订阅 ' + inv.subscription); return; }
  const iso = new Date().toISOString();
  const { id } = insertWithId(db, 'payments',
    ['user_id', 'stripe_subscription_id', 'stripe_invoice_id', 'stripe_event_id', 'tier_key', 'amount_micro', 'currency', 'months', 'status', 'created_at'],
    [userId, inv.subscription, inv.id, event.id, tierKey, inv.amount_paid || 0,
      (inv.currency || 'myr').toLowerCase(), 1, 'pending', iso],
    (s) => 'PAY-' + pad6(s));
  applyPaid(db, cfg, db.prepare('SELECT * FROM payments WHERE id = ?').get(id), opts);
}

// 扣款失败：记 failed 行，tier 不动（Stripe 催款重试；最终失败会发 subscription.deleted）
function handleInvoiceFailed(db, cfg, event) {
  const invoice = event.data.object || {};
  const inv = { ...invoice, subscription: invoiceSubscriptionId(invoice) };
  if (!inv.subscription) return;
  if (db.prepare('SELECT 1 FROM payments WHERE stripe_event_id = ? OR stripe_invoice_id = ?').get(event.id, inv.id)) return;
  const subRow = db.prepare('SELECT * FROM payments WHERE stripe_subscription_id = ? ORDER BY seq DESC LIMIT 1')
    .get(inv.subscription);
  if (!subRow) { console.log('[webhook] 未知订阅 ' + inv.subscription); return; }
  const iso = new Date().toISOString();
  insertWithId(db, 'payments',
    ['user_id', 'stripe_subscription_id', 'stripe_invoice_id', 'stripe_event_id', 'tier_key', 'amount_micro', 'currency', 'months', 'status', 'created_at'],
    [subRow.user_id, inv.subscription, inv.id, event.id, subRow.tier_key, inv.amount_due || 0,
      (inv.currency || 'myr').toLowerCase(), subRow.months || 1, 'failed', iso],
    (s) => 'PAY-' + pad6(s));
}

// 订阅终止（取消/催款耗尽，043）：subscriptions 账本 status='canceled'（只取消对应订阅），
// 由权益重算器按剩余有效来源回落（仍有其他订阅/年付/管理员授权则保留，无则 free）。
function handleSubDeleted(db, cfg, event) {
  const sub = event.data.object || {};
  db.prepare("UPDATE subscriptions SET status = 'canceled', updated_at = ? WHERE stripe_subscription_id = ?")
    .run(new Date().toISOString(), sub.id);
  const row = db.prepare('SELECT * FROM subscriptions WHERE stripe_subscription_id = ?').get(sub.id);
  if (!row) { console.log('[webhook] 未知订阅 ' + sub.id); return; }
  recomputeAndApply(db, row.user_id, { via: 'stripe_cancel' });
}

function register(router, ctx) {
  const db = ctx.db;
  const cfg = ctx.config;

  router.add('GET', '/api/subscription/super-plus-200', async (req, res) => {
    const currency = normalizeCurrency(req.query && req.query.currency);
    if (!Object.hasOwn(SUPER_PLUS_200_MONTHLY, currency) || !cfg.stripe.enabled || !cfg.stripe.secretKey) {
      sendJson(res, 200, { available: false });
      return;
    }
    async function verifiedPrice(mode) {
      const id = priceIdFor(cfg, SUPER_PLUS_200, currency, mode);
      if (!id) return null;
      try {
        const price = await retrieveSuperPlus200Price(ctx.moderation.fetchImpl, cfg, id, currency, mode);
        return price.unit_amount;
      } catch (err) {
        if (err.code === 'PAYMENTS_DISABLED' || err.code === 'SERVICE_UNAVAILABLE') return null;
        throw err;
      }
    }
    const [amount, annualAmount] = await Promise.all([verifiedPrice('subscription'), verifiedPrice('once')]);
    const result = { available: amount !== null, ...(amount !== null ? { amount, currency } : {}) };
    if (annualAmount !== null) Object.assign(result, { annualAmount, currency });
    sendJson(res, 200, result);
  });

  // 订阅状态（公开；带会话则附 tier/到期/portal 可用性——前端据此切支付态 vs 申请流）
  // ?currency=：缺省 myr（legacy env）；非 myr 币查 catalog——hasPrice/hasOnce 反映该币实际可买通道
  router.add('GET', '/api/subscription/status', (req, res) => {
    const currency = normalizeCurrency(req.query && req.query.currency);
    const prices = {};
    for (const k of TIER_KEYS) prices[k] = {
      hasPrice: !!priceIdFor(cfg, k, currency, 'subscription'), // 订阅通道（自动续费，卡类）
      hasOnce: !!priceIdFor(cfg, k, currency, 'once')           // 每年支付通道（一次性方式）
    };
    const svp = createProvider(cfg, { fetchImpl: ctx.moderation.fetchImpl });
    // 学生订阅生产闸门：生产未开闸 → 学生价不可见/不可购（前端「学生订阅即将开放」）
    const studentGate = cfg.nodeEnv === 'production' && !((cfg.studentVerify || {}).productionReady);
    const out = {
      enabled: !!(cfg.stripe.enabled && cfg.stripe.secretKey),
      embedded: !!(cfg.stripe.enabled && cfg.stripe.secretKey && /^pk_(?:test|live)_/.test(cfg.stripe.publishableKey || '')),
      publishableKey: /^pk_(?:test|live)_/.test(cfg.stripe.publishableKey || '') ? cfg.stripe.publishableKey : null,
      mode: 'hybrid', // subscription（自动续费，卡类）+ once（每年支付 1 年，一次付清）
      currency,
      prices,
      onceMethods: paymentMethodsFor(cfg, currency, 'once'),
      // v0.2.44.0 学生价（仅 Basic × 仅 myr）：前端据此门学生 CTA/年付按钮
      studentPrice: !studentGate && currency === 'myr' && !!((cfg.stripe.studentPrices || {}).basic),
      studentHasOnce: !studentGate && currency === 'myr' && !!((cfg.stripe.studentPricesOnce || {}).basic),
      // 教育邮箱资格验证（公测）闸门态：'soon' = 生产未开闸；undefined = 正常
      studentVerification: studentGate
        ? { providerEnabled: false, provider: svp.id, gate: 'soon' }
        : { providerEnabled: svp.enabled, provider: svp.id }
    };
    let user = null;
    try { user = authenticate(ctx.db, req, res, ctx); } catch (e) { /* 匿名：只给配置态 */ }
    if (user) {
      user = studentRefresh(db, enforceTierExpiry(ctx.db, cfg, user), cfg);
      out.tier = user.tier;
      out.tierExpiresAt = user.tier_expires_at || null;
      out.student = studentShape(user);
      out.verification = verificationState(db, cfg, user.id);
      // portal 只管订阅（取消/换卡/账单）；v0.2.59.59：仅在 subscriptions 账本存在
      // status='active' 记录时为 true——已取消、仅年付 once 用户不显示管理入口
      out.hasPortal = !!db.prepare(
        "SELECT 1 FROM subscriptions WHERE user_id = ? AND status = 'active' LIMIT 1"
      ).get(user.id);
      const active = activeUpgradeSubscription(db, user.id);
      // 不暴露 Stripe/customer 标识；前端只需要判断是否走按比例升级流程。
      const complimentary = active.row ? null : activeComplimentaryEntitlement(db, user.id);
      out.activePlan = active.row ? {
        planKey: active.row.plan_key,
        tierKey: active.row.tier_key,
        currency: active.row.currency,
        currentPeriodEnd: active.row.current_period_end || null,
        canProrate: true,
        complimentary: false
      } : (complimentary ? {
        planKey: complimentary.tier,
        tierKey: TIER_OF[complimentary.tier],
        currency,
        currentPeriodEnd: complimentary.expires_at || null,
        canProrate: false,
        complimentary: true
      } : null);
      out.upgradeNeedsPortal = active.count > 1;
    }
    sendJson(res, 200, out);
  });

  // 订阅升级报价：Stripe create_preview 权威计算旧方案未使用额度与新方案剩余周期费用。
  router.add('POST', '/api/subscription/upgrade/preview', requireSession(async (req, res) => {
    const w = (cfg.rateLimits || {}).checkout || { max: 5, windowMs: 60000 };
    if (!ctx.limiter('upgrade-preview:u:' + ctx.user.id, w.max * 2, w.windowMs)) {
      throw new HttpError('RATE_LIMITED', '操作过于频繁');
    }
    const body = await readJson(req);
    const tierKey = String(body.tierKey || '');
    if (!Object.hasOwn(TIER_OF, tierKey)) throw new HttpError('VALIDATION', 'tierKey 非法');
    const currency = normalizeCurrency(body.currency);
    const found = activeUpgradeSubscription(db, ctx.user.id);
    if (!found.row) throw new HttpError('CONFLICT', found.count > 1 ? 'UPGRADE_MULTIPLE_SUBSCRIPTIONS' : 'UPGRADE_NO_SUBSCRIPTION');
    const active = found.row;
    if (!isStrictUpgrade(active.plan_key, tierKey)) throw new HttpError('CONFLICT', 'UPGRADE_NOT_HIGHER');
    if (currency !== String(active.currency || 'myr').toLowerCase()) throw new HttpError('CONFLICT', 'UPGRADE_CURRENCY_MISMATCH');
    const priceId = priceIdFor(cfg, tierKey, currency, 'subscription');
    if (!cfg.stripe.enabled || !cfg.stripe.secretKey || !priceId) throw new HttpError('PAYMENTS_DISABLED', '在线支付未开通');
    if (tierKey === SUPER_PLUS_200) await retrieveSuperPlus200Price(ctx.moderation.fetchImpl, cfg, priceId, currency);

    const stripeSub = await retrieveSubscription(ctx.moderation.fetchImpl, cfg, active.stripe_subscription_id);
    const item = stripeSubscriptionItem(stripeSub);
    if (!item || !['active', 'trialing'].includes(String(stripeSub.status || ''))) {
      throw new HttpError('CONFLICT', 'UPGRADE_SUBSCRIPTION_UNAVAILABLE');
    }
    const prorationDate = Math.floor(Date.now() / 1000);
    const preview = await previewSubscriptionUpgrade(ctx.moderation.fetchImpl, cfg, {
      subscriptionId: active.stripe_subscription_id,
      itemId: item.id,
      priceId,
      prorationDate
    });
    const summary = prorationSummary(preview);
    if (summary.currency && summary.currency !== currency) throw new HttpError('CONFLICT', 'UPGRADE_CURRENCY_MISMATCH');
    sendJson(res, 200, {
      fromPlan: active.plan_key,
      toPlan: tierKey,
      prorationDate,
      expiresAt: new Date((prorationDate + 600) * 1000).toISOString(),
      ...summary
    });
  }));

  // 官方补偿/赠予订阅没有发生付款，因此升级时不制造虚假抵扣。
  // 服务端读取 Stripe Price 给出全价确认表；确认结账时会再次读取并校验金额。
  router.add('POST', '/api/subscription/complimentary/preview', requireSession(async (req, res) => {
    const w = (cfg.rateLimits || {}).checkout || { max: 5, windowMs: 60000 };
    if (!ctx.limiter('gift-preview:u:' + ctx.user.id, w.max * 2, w.windowMs)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req);
    const tierKey = String(body.tierKey || '');
    if (!Object.hasOwn(TIER_OF, tierKey)) throw new HttpError('VALIDATION', 'tierKey 非法');
    const mode = body.mode === 'once' ? 'once' : 'subscription';
    if (body.mode !== undefined && !['once', 'subscription'].includes(body.mode)) throw new HttpError('VALIDATION', 'mode 非法');
    const currency = normalizeCurrency(body.currency);
    const active = activeUpgradeSubscription(db, ctx.user.id);
    if (active.count) throw new HttpError('CONFLICT', 'COMPLIMENTARY_PREVIEW_HAS_PAID_SUBSCRIPTION');
    const quote = await complimentaryPurchaseQuote(ctx.moderation.fetchImpl, cfg, db, ctx.user.id, tierKey, currency, mode);
    sendJson(res, 200, quote);
  }));

  // 月付转年付预览：保留现有年付选项，并把当前月付剩余时间作为抵扣。
  router.add('POST', '/api/subscription/annual/preview', requireSession(async (req, res) => {
    const w = (cfg.rateLimits || {}).checkout || { max: 5, windowMs: 60000 };
    if (!ctx.limiter('annual-preview:u:' + ctx.user.id, w.max * 2, w.windowMs)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req);
    const tierKey = String(body.tierKey || '');
    if (!Object.hasOwn(TIER_OF, tierKey)) throw new HttpError('VALIDATION', 'tierKey 非法');
    const currency = normalizeCurrency(body.currency);
    const found = activeUpgradeSubscription(db, ctx.user.id);
    if (!found.row) throw new HttpError('CONFLICT', found.count > 1 ? 'UPGRADE_MULTIPLE_SUBSCRIPTIONS' : 'UPGRADE_NO_SUBSCRIPTION');
    if (currency !== String(found.row.currency || 'myr').toLowerCase()) throw new HttpError('CONFLICT', 'UPGRADE_CURRENCY_MISMATCH');
    const student = body.student === true && tierKey === 'basic' && !!studentShape(studentRefresh(db, ctx.user, cfg));
    const annualPriceId = student && currency === 'myr'
      ? (cfg.stripe.studentPricesOnce || {}).basic
      : priceIdFor(cfg, tierKey, currency, 'once');
    if (!cfg.stripe.enabled || !cfg.stripe.secretKey || !annualPriceId) throw new HttpError('PAYMENTS_DISABLED', '在线支付未开通');
    const quote = await annualConversionQuote(ctx.moderation.fetchImpl, cfg, found.row, tierKey, currency, annualPriceId, Math.floor(Date.now() / 1000));
    sendJson(res, 200, quote);
  }));

  // 确认升级：同一 proration_date 再预览一次并校验用户确认的净额，然后更新原订阅。
  // pending_if_incomplete 防止 3DS/扣款失败时先错误提升权益；invoice.paid 后才由 webhook 生效。
  router.add('POST', '/api/subscription/upgrade', requireSession(async (req, res) => {
    const w = (cfg.rateLimits || {}).checkout || { max: 5, windowMs: 60000 };
    if (!ctx.limiter('upgrade:u:' + ctx.user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req);
    const tierKey = String(body.tierKey || '');
    const currency = normalizeCurrency(body.currency);
    const prorationDate = validProrationDate(body.prorationDate);
    const expectedAmount = Number(body.expectedAmount);
    if (!Object.hasOwn(TIER_OF, tierKey) || !prorationDate || !Number.isSafeInteger(expectedAmount) || expectedAmount < 0) {
      throw new HttpError('VALIDATION', '升级报价无效');
    }
    const found = activeUpgradeSubscription(db, ctx.user.id);
    if (!found.row) throw new HttpError('CONFLICT', found.count > 1 ? 'UPGRADE_MULTIPLE_SUBSCRIPTIONS' : 'UPGRADE_NO_SUBSCRIPTION');
    const active = found.row;
    if (!isStrictUpgrade(active.plan_key, tierKey)) throw new HttpError('CONFLICT', 'UPGRADE_NOT_HIGHER');
    if (currency !== String(active.currency || 'myr').toLowerCase()) throw new HttpError('CONFLICT', 'UPGRADE_CURRENCY_MISMATCH');
    const priceId = priceIdFor(cfg, tierKey, currency, 'subscription');
    if (!cfg.stripe.enabled || !cfg.stripe.secretKey || !priceId) throw new HttpError('PAYMENTS_DISABLED', '在线支付未开通');
    if (tierKey === SUPER_PLUS_200) await retrieveSuperPlus200Price(ctx.moderation.fetchImpl, cfg, priceId, currency);

    const stripeSub = await retrieveSubscription(ctx.moderation.fetchImpl, cfg, active.stripe_subscription_id);
    const item = stripeSubscriptionItem(stripeSub);
    if (!item || !['active', 'trialing'].includes(String(stripeSub.status || ''))) throw new HttpError('CONFLICT', 'UPGRADE_SUBSCRIPTION_UNAVAILABLE');
    const preview = await previewSubscriptionUpgrade(ctx.moderation.fetchImpl, cfg, {
      subscriptionId: active.stripe_subscription_id, itemId: item.id, priceId, prorationDate
    });
    const summary = prorationSummary(preview);
    if (summary.amountDue !== expectedAmount || (summary.currency && summary.currency !== currency)) {
      throw new HttpError('CONFLICT', 'UPGRADE_QUOTE_CHANGED');
    }

    let pending = db.prepare(
      "SELECT * FROM payments WHERE stripe_subscription_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1"
    ).get(active.stripe_subscription_id);
    if (pending && pending.tier_key !== tierKey) throw new HttpError('CONFLICT', 'UPGRADE_ALREADY_PENDING');
    if (!pending) {
      pending = insertWithId(db, 'payments',
        ['user_id', 'stripe_subscription_id', 'tier_key', 'amount_micro', 'currency', 'months', 'status', 'created_at'],
        [ctx.user.id, active.stripe_subscription_id, tierKey, expectedAmount, currency, 1, 'pending', new Date().toISOString()],
        (s) => 'PAY-' + pad6(s));
    }
    const idem = 'mn-upgrade-' + active.stripe_subscription_id + '-' + tierKey + '-' + prorationDate;
    const updated = await updateSubscriptionPrice(ctx.moderation.fetchImpl, cfg, {
      subscriptionId: active.stripe_subscription_id,
      itemId: item.id,
      priceId,
      tierKey,
      prorationDate,
      idempotencyKey: idem
    });
    const invoice = updated && typeof updated.latest_invoice === 'object' ? updated.latest_invoice : null;
    const paymentIntent = invoice && typeof invoice.payment_intent === 'object' ? invoice.payment_intent : null;
    audit(db, null, {}, {
      actorType: 'system', actorId: ctx.user.id, action: 'subscription_upgrade_requested',
      targetType: 'subscription', targetId: active.id,
      prev: { plan: active.plan_key },
      next: { plan: tierKey, amountDue: expectedAmount, currency },
      reason: 'stripe_proration'
    });
    sendJson(res, 200, {
      accepted: true,
      pending: !!(updated && updated.pending_update),
      paid: !!(invoice && invoice.status === 'paid'),
      url: invoice && invoice.status !== 'paid' ? (invoice.hosted_invoice_url || null) : null,
      paymentClientSecret: paymentIntent && paymentIntent.client_secret ? paymentIntent.client_secret : null,
      publishableKey: /^pk_(?:test|live)_/.test(cfg.stripe.publishableKey || '') ? cfg.stripe.publishableKey : null,
      amountDue: expectedAmount,
      currency
    });
  }));

  // 创建 Checkout Session（前端拿 url 跳转；对应通道 Price ID 未配 → PAYMENTS_DISABLED，前端回退申请流）
  // mode：subscription（默认，自动续费订阅，卡类）/ once（每年支付 1 年，一次性支付方式，月价×10）
  // currency：缺省 myr；非 myr 必须命中 catalog（Price ID 服务端解析，防伪造）
  router.add('POST', '/api/subscription/checkout', requireSession(async (req, res) => {
    const w = (cfg.rateLimits || {}).checkout || { max: 5, windowMs: 60000 };
    if (!ctx.limiter('pay:u:' + ctx.user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req);
    const tierKey = String(body.tierKey || '');
    const isSlot = Object.hasOwn(SLOT_OF, tierKey);
    if (!Object.hasOwn(TIER_OF, tierKey) && !isSlot) throw new HttpError('VALIDATION', 'tierKey 非法');
    let mode = 'subscription';
    if (body.mode === 'once') mode = 'once';
    else if (body.mode !== undefined && body.mode !== 'subscription') throw new HttpError('VALIDATION', 'mode 非法');
    if (isSlot && mode !== 'once') throw new HttpError('VALIDATION', '扩容订阅仅支持一次性购买');
    const embedded = /^pk_(?:test|live)_/.test(cfg.stripe.publishableKey || '');
    const elements = embedded && mode === 'subscription' && body.checkoutUi === 'elements';
    const currency = normalizeCurrency(body.currency);
    if (currency !== 'myr' && !Object.hasOwn(cfg.stripe.catalog || {}, currency)) {
      throw new HttpError('VALIDATION', 'currency 暂不支持');
    }
    // v0.2.44.0 学生价（仅 Basic SKU × 仅 myr）：守卫在限流后、建会话前；认证缺失 → STUDENT_REQUIRED（前端走重新认证弹窗）。
    // v0.2.62.x 第三方学生验证：provider 启用 → 只认 student_verifications 表有效行（staff_grant 也算）；
    // 未启用 → 回退邮箱码旧流程（studentRefresh，回归保护）。伪造 student 旗/priceId 无效——Price 恒服务端白名单解析。
    const student = body.student === true;
    let studentOrigin = null;
    if (student) {
      if (tierKey !== 'basic') throw new HttpError('VALIDATION', '学生价仅适用于 Basic 方案');
      if (currency !== 'myr') throw new HttpError('VALIDATION', '学生价仅限 MYR 结算');
      // 学生订阅生产闸门：未开 → 服务端一律拒绝（不能收款）；普通订阅不受影响
      if (cfg.nodeEnv === 'production' && !((cfg.studentVerify || {}).productionReady)) {
        audit(db, null, {}, {
          actorType: 'system', actorId: ctx.user.id, action: 'student_checkout_denied',
          targetType: 'user', targetId: ctx.user.id,
          prev: {}, next: {}, reason: 'student_not_open'
        });
        throw new HttpError('STUDENT_UNAVAILABLE', '学生订阅尚未开放');
      }
      const svp = createProvider(cfg, { fetchImpl: ctx.moderation.fetchImpl });
      if (svp.enabled) {
        refreshVerification(db, cfg, ctx.user, new Date().toISOString());
        const vrow = activeVerification(db, ctx.user.id, new Date().toISOString());
        if (!vrow) {
          audit(db, null, {}, {
            actorType: 'system', actorId: ctx.user.id, action: 'student_checkout_denied',
            targetType: 'user', targetId: ctx.user.id,
            prev: {}, next: {}, reason: 'no_valid_verification'
          });
          throw new HttpError('STUDENT_REQUIRED', '请先完成学生验证');
        }
        studentOrigin = vrow.origin;
      } else {
        // 邮箱码旧流程（studentShape 只看 verified/expires——057 起 student_email 恒 NULL，student_domain_hash 为准）
        if (!studentShape(studentRefresh(db, ctx.user, cfg))) throw new HttpError('STUDENT_REQUIRED', '请先完成学生邮箱认证');
        studentOrigin = 'email_code';
      }
    }
    const priceId = student
      ? (mode === 'once' ? (cfg.stripe.studentPricesOnce || {}).basic : (cfg.stripe.studentPrices || {}).basic)
      : priceIdFor(cfg, tierKey, currency, mode);
    if (!cfg.stripe.enabled || !cfg.stripe.secretKey || !priceId) {
      throw new HttpError('PAYMENTS_DISABLED', '在线支付未开通，请通过申请流程开通');
    }
    let complimentaryUpgrade = false;
    if (body.complimentaryUpgrade === true && !isSlot) {
      if (student) throw new HttpError('VALIDATION', '赠予订阅升级不能同时使用学生价');
      const active = activeUpgradeSubscription(db, ctx.user.id);
      if (active.count) throw new HttpError('CONFLICT', 'COMPLIMENTARY_CHECKOUT_HAS_PAID_SUBSCRIPTION');
      const expectedAmount = Number(body.expectedAmount);
      if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0) throw new HttpError('VALIDATION', '赠予订阅升级报价无效');
      const quote = await complimentaryPurchaseQuote(ctx.moderation.fetchImpl, cfg, db, ctx.user.id, tierKey, currency, mode);
      if (quote.amountDue !== expectedAmount) throw new HttpError('CONFLICT', 'UPGRADE_QUOTE_CHANGED');
      complimentaryUpgrade = true;
    }
    // 已有自动续费订阅不能再开第二条订阅。升级必须先预览按比例抵扣并更新原订阅；
    // 同档/降级由 Customer Portal 或周期末流程处理。
    if (mode === 'subscription' && !isSlot) {
      const current = activeUpgradeSubscription(db, ctx.user.id);
      if (current.count > 1) throw new HttpError('CONFLICT', 'UPGRADE_MULTIPLE_SUBSCRIPTIONS');
      if (current.row) {
        if (isStrictUpgrade(current.row.plan_key, tierKey)) throw new HttpError('CONFLICT', 'UPGRADE_PREVIEW_REQUIRED');
        throw new HttpError('CONFLICT', 'SUBSCRIPTION_ALREADY_ACTIVE');
      }
    }
    let session;
    let promoId = student ? 'student' : (complimentaryUpgrade ? 'complimentary-upgrade:no-credit' : null);
    let pendingAmount = 0;
    if (mode === 'once' && !isSlot) {
      const found = activeUpgradeSubscription(db, ctx.user.id);
      if (found.count > 1) throw new HttpError('CONFLICT', 'UPGRADE_MULTIPLE_SUBSCRIPTIONS');
      if (found.row) {
        const prorationDate = validProrationDate(body.prorationDate);
        const expectedAmount = Number(body.expectedAmount);
        if (!prorationDate || !Number.isSafeInteger(expectedAmount) || expectedAmount < 0) throw new HttpError('VALIDATION', '年付抵扣报价无效');
        const quote = await annualConversionQuote(ctx.moderation.fetchImpl, cfg, found.row, tierKey, currency, priceId, prorationDate);
        if (quote.amountDue !== expectedAmount) throw new HttpError('CONFLICT', 'UPGRADE_QUOTE_CHANGED');
        session = await createProratedAnnualCheckout(ctx.moderation.fetchImpl, cfg, {
          amount: quote.amountDue,
          currency,
          productName: annualProductName(tierKey),
          userId: ctx.user.id,
          email: ctx.user.email,
          origin: returnOrigin(ctx, req),
          tierKey,
          months: ONCE_MONTHS,
          sourceSubscriptionId: quote.sourceSubscriptionId,
          paymentMethods: paymentMethodsFor(cfg, currency, mode),
          embedded,
          idempotencyKey: 'mn-annual-' + quote.sourceSubscriptionId + '-' + tierKey + '-' + prorationDate
        });
        promoId = annualConversionMarker(quote.sourceSubscriptionId);
        pendingAmount = expectedAmount;
      }
    }
    if (!session) {
      if (tierKey === SUPER_PLUS_200 && !complimentaryUpgrade) {
        const price = await retrieveSuperPlus200Price(ctx.moderation.fetchImpl, cfg, priceId, currency, mode);
        const displayedAmount = mode === 'once' ? body.annualAmount : body.recurringAmount;
        if (displayedAmount !== price.unit_amount) throw new HttpError('CONFLICT', 'UPGRADE_QUOTE_CHANGED');
      }
      session = await createCheckoutSession(ctx.moderation.fetchImpl, cfg, {
        priceId, userId: ctx.user.id, email: ctx.user.email,
        origin: returnOrigin(ctx, req), tierKey,
        months: isSlot ? 1 : (mode === 'once' ? ONCE_MONTHS : MONTHS), // slots=一次付清 1 个月扩容
        mode: mode === 'once' ? 'payment' : 'subscription',
        paymentMethods: paymentMethodsFor(cfg, currency, mode),
        embedded, elements
      });
    }
    insertWithId(db, 'payments',
      ['user_id', 'stripe_session_id', 'tier_key', 'amount_micro', 'currency', 'months', 'status', 'promo_id', 'created_at'],
      [ctx.user.id, session.id, tierKey, pendingAmount, currency, isSlot ? 1 : (mode === 'once' ? ONCE_MONTHS : MONTHS), 'pending',
        promoId, new Date().toISOString()],
      (s) => 'PAY-' + pad6(s));
    // 学生价成功审计（mode/origin 区分 provider 验证与 staff_grant 例外；不写 Price ID 之外敏感值）
    if (student) {
      audit(db, null, {}, {
        actorType: 'system', actorId: ctx.user.id, action: 'student_checkout',
        targetType: 'user', targetId: ctx.user.id,
        prev: { tierKey, currency },
        next: { mode: mode === 'once' ? 'once' : 'subscription', origin: studentOrigin },
        reason: 'via:student'
      });
    }
    sendJson(res, 200, session.client_secret
      ? { clientSecret: session.client_secret, publishableKey: cfg.stripe.publishableKey, ...(elements ? { checkoutUi: 'elements' } : {}) }
      : { url: session.url });
  }));

  router.add('GET', '/api/subscription/checkout-status', requireSession(async (req, res) => {
    const id = new URL(req.url, 'http://localhost').searchParams.get('sessionId') || '';
    if (!/^cs_(?:test|live)_[a-zA-Z0-9_]{1,120}$/.test(id)) throw new HttpError('VALIDATION', '无效的支付会话');
    const payment = db.prepare('SELECT status FROM payments WHERE stripe_session_id = ? AND user_id = ?').get(id, ctx.user.id);
    if (!payment) throw new HttpError('NOT_FOUND', '支付会话不存在');
    if (payment.status === 'paid') return sendJson(res, 200, { status:'paid' });
    const session = await retrieveCheckoutSession(ctx.moderation.fetchImpl, cfg, id);
    const status = session.payment_status === 'paid' ? 'paid' : (session.status === 'complete' ? 'pending' : 'incomplete');
    sendJson(res, 200, { status });
  }));

  // Customer Portal（管理订阅：取消/换卡/账单）
  // v0.2.59.59：按 subscriptions 账本 active 校验——历史 customer 但已取消/仅年付 → 拒绝
  router.add('POST', '/api/subscription/portal', requireSession(async (req, res) => {
    if (!ctx.user.stripe_customer_id) throw new HttpError('NOT_FOUND', '尚无订阅记录');
    const activeSub = db.prepare(
      "SELECT 1 FROM subscriptions WHERE user_id = ? AND status = 'active' LIMIT 1"
    ).get(ctx.user.id);
    if (!activeSub) throw new HttpError('NOT_FOUND', '当前没有进行中的订阅');
    const s = await createPortalSession(ctx.moderation.fetchImpl, cfg, {
      customerId: ctx.user.stripe_customer_id, origin: returnOrigin(ctx, req)
    });
    sendJson(res, 200, { url: s.url });
  }));

  // Stripe webhook（原始体 + HMAC 验签；未配置密钥时忽略——防盲端）
  router.add('POST', '/api/webhooks/stripe', async (req, res) => {
    if (!cfg.stripe.webhookSecret) {
      console.log('[webhook] 未配置 STRIPE_WEBHOOK_SECRET，事件忽略');
      return sendJson(res, 200, { received: true, ignored: true });
    }
    const raw = await readRaw(req);
    const event = verifyWebhook(raw, req.headers['stripe-signature'], cfg.stripe.webhookSecret);
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      await handleSession(db, cfg, event, ctx.moderation.fetchImpl);
    } else if (event.type === 'invoice.paid') {
      handleInvoicePaid(db, cfg, event);
    } else if (event.type === 'invoice.payment_failed') {
      handleInvoiceFailed(db, cfg, event);
    } else if (event.type === 'customer.subscription.deleted') {
      handleSubDeleted(db, cfg, event);
    } else {
      console.log('[webhook] 忽略事件 ' + event.type);
    }
    sendJson(res, 200, { received: true });
    try {
      if (ctx.financePipeline) await ctx.financePipeline.handleStripeEvent(event);
    } catch (error) {
      console.error('[finance] Stripe event recording failed:', error.message);
    }
  });
}

module.exports = {
  register, enforceTierExpiry, TIER_OF, TIER_KEYS, TIER_RANK,
  TEAM_PACKAGE_OF, SLOT_OF, SLOT_KEYS, extendExpiry, stripeTime
};

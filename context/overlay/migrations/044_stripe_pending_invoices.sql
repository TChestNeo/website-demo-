-- 044_stripe_pending_invoices — Stripe webhook 乱序兜底（v0.2.59.59）
-- invoice.paid 先于 checkout.session.completed 到达时：若当时无法定位 pending payment
-- /用户/套餐（例如发票行 metadata 缺失且库内尚无该订阅记录），把真实 Stripe period 持久化
-- 到本表；session 事件到达开通后按 subscription/customer 关联补写账本 period 并标记已消费。
-- 绝不依赖 Stripe 重发同一事件；subscriptions.current_period_* 与 users.tier_expires_at
-- 最终一律使用真实 Stripe period。

CREATE TABLE stripe_pending_invoices (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT,
  id              TEXT UNIQUE,                -- SPI-xxxxxx
  invoice_id      TEXT NOT NULL UNIQUE,       -- Stripe invoice id（幂等）
  subscription_id TEXT,                       -- 可能为空（invoice 对象未带时按 customer 兜底）
  customer_id     TEXT,
  amount_micro    INTEGER NOT NULL DEFAULT 0,
  currency        TEXT NOT NULL DEFAULT 'myr',
  period_start    TEXT,
  period_end      TEXT,
  consumed        INTEGER NOT NULL DEFAULT 0, -- 0=待关联 1=已被 session 事件消费
  created_at      TEXT NOT NULL
);

CREATE INDEX idx_spi_subscription ON stripe_pending_invoices(subscription_id, consumed);
CREATE INDEX idx_spi_customer ON stripe_pending_invoices(customer_id, consumed);

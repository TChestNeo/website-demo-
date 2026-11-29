-- 043_subscription_ledger — 自动续费订阅账本（Codex 验收第二批）
-- ① subscriptions 表成为自动续费订阅的权威账本（webhook 按 stripe_subscription_id upsert，
--    current_period_start/end 直取 Stripe，到期不再从 webhook 到达时间推算）。
-- ② 管理员授权独立表 admin_entitlements（多档并存：永久 Premium + 限时 Ultra 可同时存在，
--    到期只回落对应档）；从审计链 staff_test_grant 回填，有历史 paid 行也不丢授权。
-- ③ payments.active（042 遗留的模糊列）退役删除——订阅有效性只由 subscriptions.status 表达。

-- 管理员授权独立账本（每用户每档一行；expires_at NULL = 永久）
CREATE TABLE admin_entitlements (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT UNIQUE,                    -- ADE-xxxxxx
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tier       TEXT NOT NULL,
  expires_at TEXT,                            -- NULL=永久
  source     TEXT NOT NULL DEFAULT 'staff_grant',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_admin_entitlements_user ON admin_entitlements(user_id, tier);

-- 回填：从审计链重建每用户每档授权（同档取最晚到期；存在永久行则该档永久）
-- 旧形状行（无 nextExpiry 键，rev 00294 前）到期不可考 → 按 created_at + 1 个月（grant 默认 months=1）近似。
INSERT INTO admin_entitlements (id, user_id, tier, expires_at, source, created_at)
SELECT 'ADE-' || printf('%06d', ROW_NUMBER() OVER ()), user_id, tier,
       CASE WHEN has_perm > 0 THEN NULL ELSE max_exp END,
       'staff_grant', max_created
FROM (
  SELECT target_id AS user_id,
         json_extract(new_value, '$.to') AS tier,
         SUM(CASE WHEN json_type(new_value, '$.nextExpiry') = 'null' OR json_extract(new_value, '$.nextExpiry') IS NULL
                  THEN 1 ELSE 0 END) AS has_perm,
         MAX(CASE WHEN json_type(new_value, '$.nextExpiry') = 'null' THEN NULL
                  WHEN json_extract(new_value, '$.nextExpiry') IS NULL
                    THEN datetime(created_at, '+1 months')
                  ELSE json_extract(new_value, '$.nextExpiry') END) AS max_exp,
         MAX(created_at) AS max_created
  FROM audit_log
  WHERE action = 'set_tier' AND reason = 'staff_test_grant' AND target_type = 'user'
    AND json_extract(new_value, '$.to') IS NOT NULL
  GROUP BY target_id, json_extract(new_value, '$.to')
) WHERE tier IS NOT NULL;

-- 兼容列兜底：042 抬入 users.admin_tier 的历史授权（审计链之外/无 paid 行的场景）若未进表，补一行
INSERT INTO admin_entitlements (id, user_id, tier, expires_at, source, created_at)
SELECT 'ADE-' || printf('%06d', 900000 + ROW_NUMBER() OVER ()), u.id, u.admin_tier, u.admin_tier_expires_at,
       'legacy', u.updated_at
FROM users u
WHERE u.admin_tier IS NOT NULL AND u.admin_tier != 'free'
  AND NOT EXISTS (SELECT 1 FROM admin_entitlements a WHERE a.user_id = u.id AND a.tier = u.admin_tier);

-- payments.active 退役（订阅有效性由 subscriptions.status 表达；一次性行只看 entitlement_expires_at）
ALTER TABLE payments DROP COLUMN active;

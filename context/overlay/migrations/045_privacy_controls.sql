-- 045_privacy_controls.sql — 公开公测 P0：数据与隐私控制
-- 1) users 加隐私/分析开关列（新用户默认公开+分析开；旧用户迁移为相同默认值）
-- 2) account_deletions：删除请求台账（四类保留政策判定 + 到期执行状态）
-- 3) user_exports：一次性下载令牌（权限/限流/审计/过期清理）
-- 4) risk_records：不可逆风控档案（2/7 年）
-- 5) billing_ledger_min：去身份化最小账务凭证（7 年）
-- 6) erasure_audit：不可篡改删除审计（哈希链兼容 audit_log 口径）

ALTER TABLE users ADD COLUMN profile_public INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN presence_public INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN country_public INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN analytics_opt_out INTEGER NOT NULL DEFAULT 0;

-- 旧用户安全迁移：与默认值一致（列默认已覆盖；此处显式确保存量行同口径）
UPDATE users SET profile_public = 1 WHERE profile_public IS NULL;
UPDATE users SET presence_public = 1 WHERE presence_public IS NULL;
UPDATE users SET country_public = 1 WHERE country_public IS NULL;
UPDATE users SET analytics_opt_out = 0 WHERE analytics_opt_out IS NULL;

CREATE TABLE account_deletions (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT UNIQUE,              -- DEL-xxxxxx
  user_id        TEXT NOT NULL,
  requested_at   TEXT NOT NULL,
  restore_by     TEXT NOT NULL,            -- 30 天恢复截止
  policy         TEXT NOT NULL DEFAULT 'none'
                 CHECK (policy IN ('none','billing','risk','risk7')),  -- 到期执行的保留策略快照
  policy_reason  TEXT,                     -- 判定依据摘要（has_payments/has_violations/has_fraud）
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','restored','erasing','erased','failed')),
  completed_at   TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX idx_account_deletions_status ON account_deletions(status);

CREATE TABLE user_exports (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  id            TEXT UNIQUE,               -- EXP-xxxxxx
  user_id       TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,      -- sha256(token)；明文只返回给请求者一次
  payload       TEXT NOT NULL,             -- 导出 JSON（含去敏支付摘要）
  size_bytes    INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','downloaded','expired')),
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,             -- 短时有效（默认 30 分钟）
  downloaded_at TEXT,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_user_exports_user ON user_exports(user_id, created_at);
CREATE INDEX idx_user_exports_expires ON user_exports(status, expires_at);

CREATE TABLE risk_records (
  seq               INTEGER PRIMARY KEY AUTOINCREMENT,
  id                TEXT UNIQUE,           -- RSK-xxxxxx
  user_hash         TEXT NOT NULL,         -- 不可逆标识（sha256(user_id + 站点盐)），不可用于恢复旧账号资料
  event_type        TEXT NOT NULL,         -- violation|fraud|chargeback|security_incident
  outcome           TEXT NOT NULL,         -- 处理结果摘要
  occurred_at       TEXT NOT NULL,
  appeal_status     TEXT,                  -- none|pending|granted|denied
  chargeback_status TEXT,                  -- 仅拒付类记录
  retains_until     TEXT NOT NULL,         -- 2 年 / 7 年到期
  created_at        TEXT NOT NULL
);
CREATE INDEX idx_risk_records_retains ON risk_records(retains_until);
CREATE INDEX idx_risk_records_hash ON risk_records(user_hash);

CREATE TABLE billing_ledger_min (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT UNIQUE,              -- BLM-xxxxxx
  txn_id         TEXT NOT NULL,            -- 原交易编号（去身份化：与用户/邮箱/昵称断开关联）
  amount_micro   INTEGER NOT NULL DEFAULT 0,
  currency       TEXT NOT NULL DEFAULT 'myr',
  occurred_at    TEXT NOT NULL,
  plan_key       TEXT,                     -- basic/premium/ultra/pkg-*/once
  months         INTEGER,
  refund_status  TEXT,                     -- none|refunded|partial_refunded
  dispute_status TEXT,                     -- none|open|won|lost
  tax_meta       TEXT,                     -- 税务凭证摘要（JSON 字符串，无身份字段）
  retains_until  TEXT NOT NULL,            -- 7 年
  created_at     TEXT NOT NULL
);
CREATE INDEX idx_billing_ledger_min_retains ON billing_ledger_min(retains_until);

CREATE TABLE erasure_audit (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  id            TEXT UNIQUE,               -- ERA-xxxxxx
  user_hash     TEXT NOT NULL,             -- 不可逆标识（不保留可登录身份）
  policy        TEXT NOT NULL,             -- none|billing|risk|risk7
  started_at    TEXT NOT NULL,
  completed_at  TEXT,
  step          TEXT NOT NULL,             -- 执行步骤标记
  result        TEXT NOT NULL DEFAULT 'ok',-- ok|failed
  detail        TEXT,                      -- 数量摘要（不保留正文/个人数据）
  operator      TEXT NOT NULL DEFAULT 'cron', -- cron|job_api|manual
  created_at    TEXT NOT NULL
);
CREATE INDEX idx_erasure_audit_user_hash ON erasure_audit(user_hash);

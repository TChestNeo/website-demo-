-- Required declared objects from the published v81 schema (0.3.6.8, image e23c43cee636)
-- and the student/region structures on the other lineage. Executed only by migration 084.
-- Existing data, disabled finance rules, and administrator-specific grants are handled separately.

CREATE TABLE IF NOT EXISTS finance_accounts (
  code   TEXT PRIMARY KEY,                            -- 1000/1010/2000/...（科目号）
  name   TEXT NOT NULL,
  type   TEXT NOT NULL CHECK (type IN ('asset','liability','revenue','expense','clearing')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);

CREATE TABLE IF NOT EXISTS platform_announcement_images (
  id TEXT PRIMARY KEY NOT NULL,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_announcements (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('announcement','event','update')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  content TEXT NOT NULL,
  background_color TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS platform_announcement_blocks (
  announcement_id TEXT NOT NULL REFERENCES platform_announcements(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('banner','text','image')),
  text TEXT,
  presentation TEXT NOT NULL DEFAULT 'default' CHECK (presentation IN ('default','embed')),
  embed_json TEXT CHECK (embed_json IS NULL OR json_valid(embed_json)),
  media_id TEXT REFERENCES platform_announcement_images(id),
  PRIMARY KEY (announcement_id, position),
  CHECK ((type = 'text' AND text IS NOT NULL AND media_id IS NULL)
    OR (type IN ('banner','image') AND text IS NULL AND media_id IS NOT NULL AND presentation = 'default' AND embed_json IS NULL))
);

CREATE TABLE IF NOT EXISTS finance_transactions (
  seq                  INTEGER PRIMARY KEY AUTOINCREMENT,
  id                   TEXT UNIQUE,                   -- FIN-YYYY-######
  provider             TEXT NOT NULL CHECK (provider IN ('stripe','ai','plugin','manual','subscription','cloud','email','domain')),
  provider_ref_masked  TEXT NOT NULL DEFAULT '',      -- 脱敏引用（xx…yy）
  event_type           TEXT NOT NULL CHECK (event_type IN ('payment','refund','dispute','payout','fee','ai_cost','plugin_payout','adjustment','recognition','subscription','cloud_cost','email_cost','domain_cost')),
  event_id             TEXT UNIQUE,                   -- 幂等键（webhook 事件 id / 聚合批次 id）
  event_kind           TEXT,                          -- 管线内部 kind（dispute_created/dispute_closed/... 重试重建用）
  parent_event_id      TEXT,                          -- 父事件 id（乱序检测/重试重建用）
  plan                 TEXT,
  gross_micro          INTEGER NOT NULL DEFAULT 0,
  refunded_micro       INTEGER NOT NULL DEFAULT 0,
  fee_micro            INTEGER NOT NULL DEFAULT 0,
  net_micro            INTEGER NOT NULL DEFAULT 0,
  currency             TEXT NOT NULL DEFAULT 'RM',
  payment_status       TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('paid','pending','failed','refunded','disputed','cancelled')),
  subscription_status  TEXT NOT NULL DEFAULT 'none' CHECK (subscription_status IN ('active','cancelled','past_due','none')),
  ledger_status        TEXT NOT NULL DEFAULT 'pending' CHECK (ledger_status IN ('posted','pending','exception')),
  reconciliation_status TEXT NOT NULL DEFAULT 'unmatched' CHECK (reconciliation_status IN ('reconciled','unmatched')),
  -- Import state is set only by a provider pipeline or an approved manual
  -- posting route.  It prevents the Finance Center from presenting a guessed
  -- number as a synced bill.
  data_state           TEXT NOT NULL DEFAULT 'not_synced' CHECK (data_state IN ('actual_synced','estimated','not_synced')),
  evidence_status      TEXT NOT NULL DEFAULT 'unavailable' CHECK (evidence_status IN ('verified','pending','unavailable','manual_receipt_required')),
  customer_ref         TEXT NOT NULL DEFAULT '',      -- opaque hash 引用，禁 PII
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_support_daily_visitors (
  day TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  PRIMARY KEY (day, visitor_hash)
);

CREATE TABLE IF NOT EXISTS ai_support_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  topics_json TEXT NOT NULL DEFAULT '{}',
  consent_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fc_advanced_ai_usage (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month_utc TEXT NOT NULL,
  amount_usd_micro INTEGER NOT NULL CHECK (amount_usd_micro >= 0),
  settled INTEGER NOT NULL DEFAULT 0 CHECK (settled IN (0, 1))
);

CREATE TABLE IF NOT EXISTS finance_automation_runs (
  seq                INTEGER PRIMARY KEY AUTOINCREMENT,
  id                 TEXT UNIQUE,                     -- RUN-YYYY-######
  source             TEXT NOT NULL,                   -- stripe|ai|recognition
  started_at         TEXT NOT NULL,
  finished_at        TEXT,
  events_received    INTEGER NOT NULL DEFAULT 0,
  posted_journals    INTEGER NOT NULL DEFAULT 0,
  duplicates_ignored INTEGER NOT NULL DEFAULT 0,
  exceptions         INTEGER NOT NULL DEFAULT 0,
  retries            INTEGER NOT NULL DEFAULT 0,
  rule_version       INTEGER,
  result             TEXT NOT NULL DEFAULT 'success' CHECK (result IN ('success','partial','failed'))
);

CREATE TABLE IF NOT EXISTS finance_exceptions (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT UNIQUE,                         -- EXC-YYYY-######
  severity       TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low','medium','high','critical')),
  source_event_id TEXT,
  source         TEXT NOT NULL,
  amount_micro   INTEGER NOT NULL DEFAULT 0,
  currency       TEXT NOT NULL DEFAULT 'RM',
  reason         TEXT NOT NULL,
  first_seen_at  TEXT NOT NULL,
  retries        INTEGER NOT NULL DEFAULT 0,
  assignee       TEXT,                                -- staff.id，NULL=未指派
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','resolved')),
  resolution     TEXT NOT NULL DEFAULT 'none' CHECK (resolution IN ('retried','reversal','adjustment','manual_review','none')),
  resolution_note TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_exports (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT UNIQUE,                             -- EXP-YYYY-######
  format     TEXT NOT NULL CHECK (format IN ('csv','json')),
  filters    TEXT NOT NULL DEFAULT '{}',              -- JSON
  created_by TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','expired')),
  file_path  TEXT NOT NULL DEFAULT '',
  token_hash TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_journals (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_id      TEXT NOT NULL,                      -- JNL-YYYY-######（组首行 insertWithId 回写，同组共享）
  line_no         INTEGER NOT NULL,                   -- 组内 1..n
  posted_at       TEXT NOT NULL,
  source_event_id TEXT,
  source          TEXT NOT NULL CHECK (source IN ('stripe','subscription','manual','ai','plugin','cloud','email','domain')),
  account_code    TEXT NOT NULL REFERENCES finance_accounts(code),
  debit_micro     INTEGER NOT NULL DEFAULT 0 CHECK (debit_micro >= 0),
  credit_micro    INTEGER NOT NULL DEFAULT 0 CHECK (credit_micro >= 0),
  currency        TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed','pending_review')),
  rule_version    INTEGER,
  created_by      TEXT NOT NULL,                      -- 'automation' | staff.id
  reason          TEXT,                               -- 人工分录必填
  idempotency_key TEXT UNIQUE,                        -- 自动分录必填（幂等去重）
  CHECK (debit_micro = 0 OR credit_micro = 0)         -- 禁止借贷同记
);

CREATE TABLE IF NOT EXISTS finance_reconciliations (
  seq                      INTEGER PRIMARY KEY AUTOINCREMENT,
  id                       TEXT UNIQUE,               -- REC-YYYY-######
  period_date              TEXT,                      -- 与 payout_ref 二选一
  payout_ref               TEXT,
  provider                 TEXT NOT NULL DEFAULT 'stripe',
  expected_settlement_micro INTEGER NOT NULL DEFAULT 0,
  actual_settled_micro     INTEGER NOT NULL DEFAULT 0,
  difference_micro         INTEGER NOT NULL DEFAULT 0,
  currency                 TEXT NOT NULL DEFAULT 'RM',
  status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('reconciled','pending','unmatched','exception')),
  linked_txn_count         INTEGER NOT NULL DEFAULT 0,
  exception_id             TEXT REFERENCES finance_exceptions(id),
  confirmed_by             TEXT,
  confirmed_at             TEXT,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_rules (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT UNIQUE,                             -- RUL-xxxxxx
  version    INTEGER NOT NULL UNIQUE,                 -- 只增不改
  name       TEXT NOT NULL,
  definition TEXT NOT NULL CHECK (json_valid(definition)), -- JSON：event_type → lines[{account,side,amountExpr}]
  active     INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_source_details (
  seq              INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id         TEXT NOT NULL UNIQUE,
  provider         TEXT NOT NULL,
  classification   TEXT NOT NULL,
  invoice_month    TEXT,
  service          TEXT NOT NULL,
  sku              TEXT NOT NULL,
  usage_start_at   TEXT,
  usage_end_at     TEXT,
  gross_micro      INTEGER NOT NULL DEFAULT 0,
  credit_micro     INTEGER NOT NULL DEFAULT 0,
  amount_micro     INTEGER NOT NULL DEFAULT 0,
  currency         TEXT NOT NULL,
  imported_at      TEXT NOT NULL
, billing_day TEXT, charge_type TEXT, resource_name TEXT);

CREATE TABLE IF NOT EXISTS finance_sync_state (
  id                      INTEGER PRIMARY KEY CHECK (id = 1),   -- 单行
  last_sync_at            TEXT,
  recognition_confirmed_by TEXT,                                -- NULL=Provisional
  recognition_confirmed_at TEXT,
  last_backup_drill_at    TEXT,
  last_backup_drill_status TEXT,
  environment             TEXT NOT NULL DEFAULT 'staging' CHECK (environment IN ('production','staging'))
);

CREATE TABLE IF NOT EXISTS platform_announcement_rich_text (
  announcement_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  document TEXT NOT NULL CHECK (json_valid(document)),
  PRIMARY KEY (announcement_id, position),
  FOREIGN KEY (announcement_id, position)
    REFERENCES platform_announcement_blocks(announcement_id, position) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS platform_announcement_translations (
  announcement_id TEXT NOT NULL REFERENCES platform_announcements(id) ON DELETE CASCADE,
  source_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  translations TEXT CHECK (translations IS NULL OR json_valid(translations)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (announcement_id, source_hash)
);

CREATE TABLE IF NOT EXISTS social_auth_flows (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  provider TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('signup', 'login')),
  expires_at INTEGER NOT NULL,
  country TEXT,
  nonce TEXT,
  verifier TEXT,
  subject TEXT,
  email TEXT,
  display_name TEXT,
  code_hash TEXT,
  code_expires_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS student_verifications (

  seq INTEGER PRIMARY KEY AUTOINCREMENT,

  id TEXT UNIQUE,                                    -- STV-xxxxxx（insertWithId 回写）

  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  provider TEXT NOT NULL,                            -- 'mock' | 'sheerid' | 'pion' | 'staff_grant' | 其他适配器 id

  provider_verification_hash TEXT,                   -- sha256(privacySalt||providerVerificationId) hex；staff_grant 恒 NULL

  origin TEXT NOT NULL DEFAULT 'provider' CHECK (origin IN ('provider','staff_grant')),

  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','failed','expired','revoked')),

  session_token_hash TEXT,                           -- start 一次性会话令牌 sha256（明文只回一次）

  provider_event_id TEXT UNIQUE,                     -- webhook 事件幂等去重（NULL 允许多行）

  redirect_token TEXT,                               -- 回跳一次性令牌 sha256（可空）

  started_at TEXT NOT NULL,

  verified_at TEXT,

  expires_at TEXT,                                   -- 验证有效期（默认 365 天，env STUDENT_VERIFY_TTL_MS 可调）

  failure_code TEXT,                                 -- 中性原因码，不含原文

  revoked_by TEXT,

  revoked_reason TEXT,

  updated_at TEXT NOT NULL

);

CREATE TABLE IF NOT EXISTS support_email_outbox (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT UNIQUE,                         -- OUT-######
  scope          TEXT NOT NULL CHECK (scope IN ('ticket','report','followup')),
  scope_id       TEXT NOT NULL,
  to_address     TEXT NOT NULL,
  locale         TEXT NOT NULL DEFAULT 'zh',
  template       TEXT NOT NULL,
  subject        TEXT NOT NULL,
  text_content   TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,              -- 幂等：'ticket:<id>' / 'report:<id>' / 'followup:<ticket>:<msg>'
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts       INTEGER NOT NULL DEFAULT 0,
  mode           TEXT,                               -- 'dev'：未配 SMTP 直接记 sent
  last_error     TEXT,
  created_at     TEXT NOT NULL,
  sent_at        TEXT
);

CREATE TABLE IF NOT EXISTS user_geo_observations (
  user_id      TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  country_code TEXT NOT NULL CHECK (length(country_code) = 2 AND country_code = upper(country_code)),
  source       TEXT NOT NULL DEFAULT 'ip_inferred' CHECK (source IN ('ip_inferred')),
  confidence   TEXT CHECK (confidence IN ('low', 'medium', 'high')),
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_profile_penalties (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  decision_seq INTEGER NOT NULL UNIQUE,
  action TEXT NOT NULL CHECK (action IN ('warn', 'mute', 'rate_limit', 'ban')),
  clause TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  revoked_by TEXT,
  revoke_reason TEXT,
  compensation_plan TEXT,
  compensation_days INTEGER,
  compensation_expires_at TEXT
);

CREATE TABLE IF NOT EXISTS user_social_identities (
  provider TEXT NOT NULL CHECK (provider IN ('apple', 'google', 'facebook')),
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, subject),
  UNIQUE (provider, user_id)
);

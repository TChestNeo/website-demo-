-- 056_student_verifications.sql — 第三方学生身份验证（学生订阅资格）
-- 口径（数据最小化，hard requirement）：
--   平台不保存学生证/学校证明/学号/出生日期/服务商原始回调；
--   只存 user_id、provider、验证 ID 的不可逆散列（provider_verification_hash）、状态、时间戳。
--   一账户一有效：部分唯一索引只压 status IN ('pending','verified')（expired/failed/revoked 不占位，可重新发起）。
--   一验证 ID 一账户：provider+hash 部分唯一（staff_grant 行 hash 恒 NULL 不占位，绝不冒充第三方验证）。
--   幂等列：provider_event_id UNIQUE 防 webhook 重复事件；session_token_hash = start 一次性会话令牌 sha256；
--   redirect_token = 回跳一次性令牌 sha256；failure_code 只存中性原因码（provider_unavailable/timeout/
--   user_canceled/invalid_document/other），绝不含服务商原文。
-- 权益权威仍为 entitlements.recomputeAndApply（本表只作 checkout 门禁），验证成功绝不直接发 tier。
-- 回滚：DROP TABLE student_verifications;
CREATE TABLE student_verifications (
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
-- 一账户最多一个 pending/verified 行（DB 兜底；失败/过期/撤销行不占位，允许重新发起）
CREATE UNIQUE INDEX idx_sv_user_active ON student_verifications(user_id) WHERE status IN ('pending','verified');
-- 一个外部验证 ID 全局只可绑定一个平台账户（DB 兜底）
CREATE UNIQUE INDEX idx_sv_provider_hash ON student_verifications(provider, provider_verification_hash) WHERE provider_verification_hash IS NOT NULL;
CREATE INDEX idx_sv_user ON student_verifications(user_id);

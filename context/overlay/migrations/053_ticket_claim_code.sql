-- 053_ticket_claim_code.sql — v0.2.61.4 匿名工单认领验证码独立存储
-- 根因：claim-request 曾把 customer_access_token（匿名访问链接哈希）覆盖为认领验证码哈希，
--   用户仅申请验证码就使原访问链接永久失效。
-- 修复：认领验证码存入独立列 claim_code_hash；customer_access_token 只存匿名访问链接哈希，
--   在认领成功前不再被任何认领流程改写；claim_code_expires_at（048 既有列）继续作为验证码过期时间。
-- 旧数据兼容：历史处于「认领中」状态的工单 claim_code_hash 为 NULL → claim 校验安全失败，
--   用户重新申请验证码即可（claim-request 会写入新列）。
ALTER TABLE tickets ADD COLUMN claim_code_hash TEXT;

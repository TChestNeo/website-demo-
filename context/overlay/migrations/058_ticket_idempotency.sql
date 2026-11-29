-- 057_ticket_idempotency.sql — 工单提交幂等（登录 + 匿名）
-- 设计：客户端为每次「逻辑提交尝试」生成不可预测 key（body.idempotencyKey）；
--   作用域 = 登录用户 'u:<userId>'；匿名 'a:<sha256("anon:"+key)>'（以不可猜测 key 绑定，避免跨用户/跨 key 泄露）。
--   同 key 同请求体重试 → 返回原工单（不新建工单/消息/支持会话/通知）；同 key 不同请求体 → 409 IDEMPOTENCY_CONFLICT。
--   仅存哈希：idempotency_key_hash / idempotency_body_hash（sha256），不存正文/邮箱/令牌明文。
--   并发兜底：部分唯一索引保证同 scope+key 只有一行。
-- 回滚：DROP INDEX idx_tickets_idempotency;（列可保留，旧代码忽略）
ALTER TABLE tickets ADD COLUMN idempotency_scope TEXT;
ALTER TABLE tickets ADD COLUMN idempotency_key_hash TEXT;
ALTER TABLE tickets ADD COLUMN idempotency_body_hash TEXT;
CREATE UNIQUE INDEX idx_tickets_idempotency ON tickets(idempotency_scope, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;

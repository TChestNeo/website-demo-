-- 057_student_email_domain.sql — 学生验证邮箱资格限制（数据最小化）
-- users 加 student_domain_hash（认证学校域名 sha256(salt||domain) hex）：
--   学生价资格只存「域名不可逆散列」——绝不落盘学校邮箱明文；
--   存量行（021 口径的 student_email）由 students.js studentRefresh 读取路径惰性迁移：
--   计算 domainHash 写入 student_domain_hash 并清空 student_email。
-- 无新表 → health 91 不变；user_version 56 → 57。
-- 回滚：ALTER TABLE users DROP COLUMN student_domain_hash;（SQLite ≥3.35 支持 DROP COLUMN）
ALTER TABLE users ADD COLUMN student_domain_hash TEXT;

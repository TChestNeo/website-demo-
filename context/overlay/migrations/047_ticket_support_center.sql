-- 047_ticket_support_center.sql — P0 客服工单会话中心 + 举报关联审核
-- 一张工单 = 一段可持续客服会话。在既有 tickets 上补齐：
--   1) ticket_messages   消息（user/staff/system；visibility customer|internal）
--   2) ticket_attachments 附件（安全白名单 + 扫描状态 + 授权下载）
--   3) ticket_links      工单 ↔ 用户/举报/帖子/作品/国家/主题等对象关联
--   4) tickets 补字段：last_activity_at / closed_by / resolution_code / parent_ticket_id /
--      reopen_count / customer_last_read_at / staff_last_read_at
-- 数据兼容：不重置、不删除旧数据；旧 description 迁移为每条工单的第一条用户消息
-- （ticket_messages.migrated=1），历史内容不消失。

CREATE TABLE ticket_messages (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  id           TEXT UNIQUE,                          -- TMG-xxxxxx
  ticket_id    TEXT NOT NULL REFERENCES tickets(id),
  sender_type  TEXT NOT NULL CHECK (sender_type IN ('user','staff','system')),
  sender_id    TEXT,                                 -- user.id / staff.id / NULL(system)
  body         TEXT NOT NULL,                        -- 正文（纯文本；表格用 Markdown 表格行）
  visibility   TEXT NOT NULL DEFAULT 'customer' CHECK (visibility IN ('customer','internal')),
  kind         TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message','note','system','status')),
  migrated     INTEGER NOT NULL DEFAULT 0 CHECK (migrated IN (0,1)),
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_tmsg_ticket ON ticket_messages(ticket_id, seq);
CREATE INDEX idx_tmsg_ticket_vis ON ticket_messages(ticket_id, visibility, seq);

CREATE TABLE ticket_attachments (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  id           TEXT UNIQUE,                          -- TAT-xxxxxx
  message_id   TEXT REFERENCES ticket_messages(id),
  uploader_type TEXT NOT NULL CHECK (uploader_type IN ('user','staff')),
  uploader_id  TEXT,
  storage_key  TEXT NOT NULL,                        -- 存储键（文件树路径）
  filename     TEXT NOT NULL,
  mime         TEXT NOT NULL,
  size_bytes   INTEGER NOT NULL,
  scan_status  TEXT NOT NULL DEFAULT 'clean' CHECK (scan_status IN ('clean','blocked','failed')),
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_tatt_msg ON ticket_attachments(message_id);

CREATE TABLE ticket_links (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT UNIQUE,                           -- TKL-xxxxxx
  ticket_id   TEXT NOT NULL REFERENCES tickets(id),
  link_type   TEXT NOT NULL CHECK (link_type IN ('user','report','post','work','nation','topic','moderation_item')),
  link_id     TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'related' CHECK (role IN ('related','subject','reporter')),
  created_at  TEXT NOT NULL,
  UNIQUE (ticket_id, link_type, link_id)
);
CREATE INDEX idx_tlinks_ticket ON ticket_links(ticket_id);
CREATE INDEX idx_tlinks_target ON ticket_links(link_type, link_id);

-- tickets 补字段（不重建表，ALTER ADD；既有数据不动）
ALTER TABLE tickets ADD COLUMN last_activity_at TEXT;
ALTER TABLE tickets ADD COLUMN closed_by TEXT;          -- staff.id
ALTER TABLE tickets ADD COLUMN resolution_code TEXT;    -- solved/duplicate/wontfix/spam/abuse/policy
ALTER TABLE tickets ADD COLUMN parent_ticket_id TEXT;   -- 子工单父关系（可空）
ALTER TABLE tickets ADD COLUMN reopen_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN customer_last_read_at TEXT;
ALTER TABLE tickets ADD COLUMN staff_last_read_at TEXT;
ALTER TABLE tickets ADD COLUMN customer_access_token TEXT;  -- 匿名工单验证邮箱换一次性访问令牌（哈希存储）

CREATE INDEX idx_tickets_parent ON tickets(parent_ticket_id);
CREATE INDEX idx_tickets_activity ON tickets(last_activity_at DESC);

-- 旧 description 迁移为首条用户消息（migrated=1 标记；seq 按工单 created_at 排序，
-- 保证消息时间线以工单提交时间为起点）
INSERT INTO ticket_messages (id, ticket_id, sender_type, sender_id, body, visibility, kind, migrated, created_at)
SELECT 'TMG-' || printf('%06d', seq),
       id, 'user', user_id, description, 'customer', 'message', 1, submitted_at
FROM tickets
WHERE description IS NOT NULL AND TRIM(description) <> '';

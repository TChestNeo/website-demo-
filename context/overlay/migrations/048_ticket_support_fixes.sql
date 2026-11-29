-- 048_ticket_support_fixes.sql — v0.2.59.70 P0 修复
-- A2：ticket_links.link_type 补 'article'（CHECK 不可 ALTER → 重建；本表无子表引用，安全）
-- A1：tickets 加认领令牌/验证码过期字段（claim_code_expires_at / customer_access_token_expires_at）
-- A4：ticket_attachments 加 ticket_id 归属（按 message_id 回填；未绑定消息的保持 NULL，不可挂载）

CREATE TABLE ticket_links_new (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT UNIQUE,
  ticket_id   TEXT NOT NULL REFERENCES tickets(id),
  link_type   TEXT NOT NULL CHECK (link_type IN ('user','report','post','work','article','nation','topic','moderation_item')),
  link_id     TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'related' CHECK (role IN ('related','subject','reporter')),
  created_at  TEXT NOT NULL,
  UNIQUE (ticket_id, link_type, link_id)
);
INSERT INTO ticket_links_new (seq, id, ticket_id, link_type, link_id, role, created_at)
SELECT seq, id, ticket_id, link_type, link_id, role, created_at FROM ticket_links;
DROP TABLE ticket_links;
ALTER TABLE ticket_links_new RENAME TO ticket_links;
CREATE INDEX idx_tlinks_ticket ON ticket_links(ticket_id);
CREATE INDEX idx_tlinks_target ON ticket_links(link_type, link_id);

ALTER TABLE tickets ADD COLUMN claim_code_expires_at TEXT;
ALTER TABLE tickets ADD COLUMN customer_access_token_expires_at TEXT;

ALTER TABLE ticket_attachments ADD COLUMN ticket_id TEXT REFERENCES tickets(id);
UPDATE ticket_attachments
SET ticket_id = (SELECT m.ticket_id FROM ticket_messages m WHERE m.id = ticket_attachments.message_id)
WHERE message_id IS NOT NULL;
CREATE INDEX idx_tatt_ticket ON ticket_attachments(ticket_id);

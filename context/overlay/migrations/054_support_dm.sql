-- 054_support_dm.sql — 工单平台私讯化（v0.2.62.0）
-- 复用 005 的 conversations(kind='support', ticket_id) + conversation_members + messages 架构；
-- 本迁移只做三件事：
--   1) 一张工单唯一绑定一条支持会话（部分唯一索引，普通 dm/group 不受影响）
--   2) 满意度评分幂等（同工单同用户仅一行）
--   3) 新增结构化消息卡、用户作答、申诉队列三张表
-- 回滚：DROP TABLE support_card_answers; DROP TABLE support_cards; DROP TABLE ticket_appeals;
--        DROP INDEX idx_fb_ticket_user; DROP INDEX idx_conv_ticket;
-- 会话为工单派生数据（ticket_messages 双写保留全部历史），回滚不丢用户可见记录。

CREATE UNIQUE INDEX idx_conv_ticket ON conversations(ticket_id) WHERE ticket_id IS NOT NULL;

CREATE UNIQUE INDEX idx_fb_ticket_user ON ticket_feedback(ticket_id, user_id);

-- 结构化消息卡（payload 由服务端按 card_type 权威校验后入库；message_id 即 messages 行）
CREATE TABLE support_cards (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  card_type  TEXT NOT NULL CHECK (card_type IN ('single','multi','short','long','doc_request','result','satisfaction','appeal_notice')),
  payload    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 用户作答：只写答案/作答人/时间；问题定义（类型/选项/必填）在 support_cards.payload，客户端不可改写
CREATE TABLE support_card_answers (
  card_message_id TEXT NOT NULL REFERENCES support_cards(message_id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id),
  answer          TEXT NOT NULL,
  answered_at     TEXT NOT NULL,
  PRIMARY KEY (card_message_id, user_id)
);

-- 申诉队列：1-3 星可发起；原工单保持 resolved，原支持会话横幅显示已申诉
CREATE TABLE ticket_appeals (
  seq               INTEGER PRIMARY KEY AUTOINCREMENT,
  id                TEXT UNIQUE,
  ticket_id         TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL REFERENCES users(id),
  rating            INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 3),
  reason            TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','resolved','rejected')),
  priority          TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assigned_staff_id TEXT REFERENCES staff(id),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  resolved_at       TEXT,
  UNIQUE (ticket_id, user_id)
);

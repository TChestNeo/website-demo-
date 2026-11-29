-- 046_beta_feedback.sql — 公开公测：tickets.category 扩 9 类（+beta_feedback 公测反馈）
-- SQLite 无法 ALTER CHECK 约束。方案：新建 tickets_new（9 类）→ 拷贝 → 临时关 FK DROP 旧表 →
-- RENAME（子表 ticket_replies/ticket_escalations/ticket_feedback 的 FK 文本引用名字 "tickets" 不变，
-- RENAME tickets_new→tickets 不触发任何重写）。不采用 RENAME→DROP 方案：SQLite 3.25+ 会把子表
-- 外键文本重写为引用 tickets_old，DROP 后级联/删除报 no such table: tickets_old。

CREATE TABLE tickets_new (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  id           TEXT UNIQUE,                          -- MN-YYYY-######（年 + 6 位 seq，契约形状）
  user_id      TEXT REFERENCES users(id),            -- 未登录可提交 → NULL
  category     TEXT NOT NULL CHECK (category IN ('bug','account','payment','payout','refund','privacy','suggestion','beta_feedback','other')),
  type         TEXT NOT NULL,                        -- 自由文本（前端表单分类名）
  contact      TEXT NOT NULL,                        -- 联系方式（邮箱/电话，≤254）
  subject      TEXT NOT NULL,                        -- ≤200
  description  TEXT NOT NULL,                        -- ≤10000
  locale       TEXT NOT NULL DEFAULT 'zh',
  submitted_at TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','in_progress','pending_user','escalated','resolved','closed')),
  priority     TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assigned_staff_id TEXT REFERENCES staff(id),
  escalation_level TEXT NOT NULL DEFAULT 'L1' CHECK (escalation_level IN ('L1','L2','L3','L4')),
  department   TEXT NOT NULL DEFAULT 'general' CHECK (department IN ('general','finance','technical','security','moderation','management','director')),
  ai_handled   INTEGER NOT NULL DEFAULT 0 CHECK (ai_handled IN (0,1)),   -- AI 预筛过
  ai_summary   TEXT,
  sla_due_at   TEXT,
  first_reply_at TEXT,
  last_reply_at  TEXT,
  resolved_at  TEXT,
  closed_at    TEXT,
  contact_requested_at TEXT,                        -- staff 发起人工对话（§16）
  contact_started_at   TEXT,                        -- 用户首次回复人工对话
  source       TEXT NOT NULL DEFAULT 'public_form' CHECK (source IN ('public_form','ai_chat')),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

INSERT INTO tickets_new (seq, id, user_id, category, type, contact, subject, description, locale, submitted_at,
  status, priority, assigned_staff_id, escalation_level, department, ai_handled, ai_summary, sla_due_at,
  first_reply_at, last_reply_at, resolved_at, closed_at, contact_requested_at, contact_started_at, source,
  created_at, updated_at)
SELECT seq, id, user_id, category, type, contact, subject, description, locale, submitted_at,
  status, priority, assigned_staff_id, escalation_level, department, ai_handled, ai_summary, sla_due_at,
  first_reply_at, last_reply_at, resolved_at, closed_at, contact_requested_at, contact_started_at, source,
  created_at, updated_at
FROM tickets;

-- 临时关 FK：DROP 被引用的旧 tickets（数据已全部迁入 tickets_new）
PRAGMA foreign_keys = OFF;
DROP TABLE tickets;
ALTER TABLE tickets_new RENAME TO tickets;
PRAGMA foreign_keys = ON;

CREATE INDEX idx_tickets_status ON tickets(status, submitted_at);
CREATE INDEX idx_tickets_assignee ON tickets(assigned_staff_id, status);
CREATE INDEX idx_tickets_sla ON tickets(sla_due_at);
CREATE INDEX idx_tickets_category ON tickets(category, status);

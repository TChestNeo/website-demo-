BEGIN IMMEDIATE;

INSERT INTO permissions (id, module, name, description) VALUES
  ('committee_feedback.read', 'committee_feedback', '查看社区委员会反馈', '查看已提交反馈、队列和统计'),
  ('committee_feedback.triage', 'committee_feedback', '处理社区委员会反馈', '回复、变更优先级和状态，以及整合需求'),
  ('committee_feedback.manage', 'committee_feedback', '管理语言委员会', '管理委员会、成员、语言范围、分类和模块设置'),
  ('committee_feedback.urgent', 'committee_feedback', '接收委员会紧急通知', '接收社区委员会 P0/P1 紧急工单提醒'),
  ('committee_feedback.audit', 'committee_feedback', '查看委员会反馈操作日志', '查询委员会反馈及社区维护审计');

INSERT INTO roles (id, name, description, builtin) VALUES
  ('committee_feedback_manager', '委员会反馈管理', '管理语言委员会和反馈，并接收紧急通知', 1),
  ('committee_feedback_technical', '委员会反馈技术处理', '跟进反馈、整合需求并接收紧急通知', 1);

INSERT INTO role_permissions (role_id, permission_id)
  SELECT 'committee_feedback_manager', id FROM permissions WHERE module = 'committee_feedback';
INSERT INTO role_permissions (role_id, permission_id) VALUES
  ('committee_feedback_technical', 'committee_feedback.read'),
  ('committee_feedback_technical', 'committee_feedback.triage'),
  ('committee_feedback_technical', 'committee_feedback.urgent');

CREATE TABLE cf_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_language_limit INTEGER NOT NULL DEFAULT 1 CHECK (default_language_limit BETWEEN 1 AND 25),
  language_limits TEXT NOT NULL DEFAULT '{}',
  revision INTEGER NOT NULL DEFAULT 1
);
INSERT INTO cf_settings (id) VALUES (1);

CREATE TABLE cf_committees (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE,
  name TEXT NOT NULL,
  language_code TEXT NOT NULL,
  scope_description TEXT NOT NULL DEFAULT '',
  maintenance_policy TEXT NOT NULL DEFAULT 'off' CHECK (maintenance_policy IN ('off','leaders','members')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','dissolved')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_cf_committees_language ON cf_committees(language_code, status);

CREATE TABLE cf_members (
  committee_id TEXT NOT NULL REFERENCES cf_committees(id),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('chair','deputy','member')),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (committee_id, user_id)
);
CREATE UNIQUE INDEX idx_cf_leaders ON cf_members(committee_id, role) WHERE role IN ('chair','deputy');
CREATE INDEX idx_cf_members_user ON cf_members(user_id, committee_id);

CREATE TABLE cf_categories (
  id TEXT PRIMARY KEY,
  label_zh TEXT NOT NULL,
  label_en TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1))
);
INSERT INTO cf_categories (id, label_zh, label_en) VALUES
  ('platform', '平台功能问题', 'Platform functionality'),
  ('fluidcanvas', 'FluidCanvas 编辑器问题', 'FluidCanvas editor'),
  ('mnationary', 'MNationary 数据库问题', 'MNationary database'),
  ('migration', '文章及数据迁移问题', 'Article and data migration'),
  ('experience', 'UI/UX 体验问题', 'UI and user experience'),
  ('extensions', '扩展包及商城问题', 'Extensions and marketplace'),
  ('community', '社区管理问题', 'Community management'),
  ('localization', '翻译及本地化问题', 'Translation and localization'),
  ('policy', '平台政策建议', 'Platform policy'),
  ('privacy', '数据安全及隐私问题', 'Data security and privacy'),
  ('performance', '性能问题', 'Performance'),
  ('feature', '新功能需求', 'Feature requests'),
  ('other', '其他问题', 'Other');

CREATE TABLE cf_feedback (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE,
  committee_id TEXT NOT NULL REFERENCES cf_committees(id),
  author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  source_language TEXT NOT NULL,
  target_language TEXT NOT NULL,
  original_locale TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES cf_categories(id),
  module TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  affected_users INTEGER CHECK (affected_users >= 0),
  reproduction TEXT NOT NULL DEFAULT '',
  source_feedback TEXT NOT NULL DEFAULT '',
  recommendation TEXT NOT NULL DEFAULT '',
  links TEXT NOT NULL DEFAULT '[]',
  priority TEXT NOT NULL CHECK (priority IN ('P0','P1','P2','P3','P4')),
  status TEXT NOT NULL CHECK (status IN ('draft','submitted','pending_confirmation','confirmed','researching','planned','in_progress','testing','resolved','closed','deferred','rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  submitted_at TEXT,
  first_response_at TEXT,
  resolved_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_cf_feedback_queue ON cf_feedback(priority, updated_at DESC, seq DESC) WHERE submitted_at IS NOT NULL;
CREATE INDEX idx_cf_feedback_committee ON cf_feedback(committee_id, updated_at DESC);
CREATE INDEX idx_cf_feedback_language ON cf_feedback(target_language, submitted_at);

CREATE TABLE cf_related (
  feedback_id TEXT NOT NULL REFERENCES cf_feedback(id) ON DELETE CASCADE,
  related_id TEXT NOT NULL REFERENCES cf_feedback(id),
  PRIMARY KEY (feedback_id, related_id),
  CHECK (feedback_id <> related_id)
);

CREATE TABLE cf_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id TEXT NOT NULL REFERENCES cf_feedback(id),
  author_kind TEXT NOT NULL CHECK (author_kind IN ('member','official')),
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  staff_id TEXT REFERENCES staff(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  internal INTEGER NOT NULL DEFAULT 0 CHECK (internal IN (0,1)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cf_messages_feedback ON cf_messages(feedback_id, seq DESC);

CREATE TABLE cf_attachments (
  id TEXT PRIMARY KEY,
  feedback_id TEXT NOT NULL REFERENCES cf_feedback(id),
  uploader_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cf_attachments_feedback ON cf_attachments(feedback_id);

CREATE TABLE cf_requirements (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('confirmed','researching','planned','in_progress','testing','resolved','deferred','closed','rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE cf_requirement_feedback (
  feedback_id TEXT PRIMARY KEY REFERENCES cf_feedback(id),
  requirement_id TEXT NOT NULL REFERENCES cf_requirements(id),
  linked_at TEXT NOT NULL
);
CREATE INDEX idx_cf_requirement_members ON cf_requirement_feedback(requirement_id);
CREATE TABLE cf_requirement_support (
  requirement_id TEXT NOT NULL REFERENCES cf_requirements(id),
  ticket_id TEXT NOT NULL,
  linked_at TEXT NOT NULL,
  PRIMARY KEY (requirement_id, ticket_id)
);

CREATE TABLE cf_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('member','official')),
  actor_id TEXT NOT NULL,
  event TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  committee_id TEXT,
  feedback_id TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  member_visible INTEGER NOT NULL DEFAULT 0 CHECK (member_visible IN (0,1)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cf_audit_feedback ON cf_audit(feedback_id, member_visible, seq DESC);
CREATE INDEX idx_cf_audit_committee ON cf_audit(committee_id, seq DESC);

CREATE TABLE cf_notifications (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  recipient_staff_id TEXT REFERENCES staff(id) ON DELETE CASCADE,
  feedback_id TEXT NOT NULL REFERENCES cf_feedback(id),
  event TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('P0','P1','P2','P3','P4')),
  urgent INTEGER NOT NULL DEFAULT 0 CHECK (urgent IN (0,1)),
  created_at TEXT NOT NULL,
  read_at TEXT,
  CHECK ((recipient_user_id IS NULL) <> (recipient_staff_id IS NULL))
);
CREATE INDEX idx_cf_notice_member ON cf_notifications(recipient_user_id, seq DESC) WHERE recipient_user_id IS NOT NULL;
CREATE INDEX idx_cf_notice_staff ON cf_notifications(recipient_staff_id, seq DESC) WHERE recipient_staff_id IS NOT NULL;

-- Language scope is assigned explicitly to public posts. No user profile attributes are involved.
CREATE TABLE cf_community_posts (
  post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  language_code TEXT NOT NULL,
  added_at TEXT NOT NULL
);
CREATE INDEX idx_cf_community_language ON cf_community_posts(language_code);

PRAGMA user_version = 82;
COMMIT;

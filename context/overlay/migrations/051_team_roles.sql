-- 051_team_roles.sql
-- 团队身份组 + 成员身份组关联（团队频道发布身份 / 管理团队 功能，平台 v0.2.59.x）
-- 设计：
--   team_roles：每团队一组内置行（owner=队长全权 / member=普通成员零权限），
--     另可建自定义身份组（is_builtin=0，perms JSON 数组，权限键见 team-perms.js）。
--   team_member_roles：成员 × 身份组关联（一个成员可多个组，权限取并集；
--     owner 组关联只随 team_members.role='owner' 语义走，队长不可被摘除）。
--   兼容迁移：存量 team_members.role owner/leader → owner 组；member/admin → member 组。
--   容量/扩容/订阅权益与本表完全独立（team_cap_addon 等列不动）。

CREATE TABLE team_roles (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,       -- insertWithId 回写依赖
  id         TEXT UNIQUE,                             -- OWNER-<teamId> / MEMBER-<teamId> / TRL-xxxxxx
  team_id    TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL DEFAULT '#6b7280',
  perms      TEXT NOT NULL DEFAULT '[]',              -- JSON 数组：team.manage / team.members.manage / team.roles.manage / team.publish / team.content.manage
  is_builtin INTEGER NOT NULL DEFAULT 0,              -- 1 = owner/member 内置组（不可删除；owner 权限不可改）
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_team_roles_team ON team_roles(team_id);

CREATE TABLE team_member_roles (
  team_id    TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id    TEXT NOT NULL REFERENCES team_roles(id) ON DELETE CASCADE,
  granted_at TEXT NOT NULL,
  granted_by TEXT NOT NULL,                           -- 授予人 user id（兼容迁移时 = 本人）
  PRIMARY KEY (team_id, user_id, role_id)
);
CREATE INDEX idx_tmr_user ON team_member_roles(user_id);

-- 存量团队：内置 owner / member 组（owner 全权限、member 空权限）
INSERT INTO team_roles (id, team_id, name, color, perms, is_builtin, created_at, updated_at)
SELECT 'OWNER-' || id, id, 'owner', '#4648d4',
  '["team.manage","team.members.manage","team.roles.manage","team.publish","team.content.manage"]',
  1, created_at, created_at FROM teams;

INSERT INTO team_roles (id, team_id, name, color, perms, is_builtin, created_at, updated_at)
SELECT 'MEMBER-' || id, id, 'member', '#6b7280', '[]', 1, created_at, created_at FROM teams;

-- 兼容映射：owner/leader → owner 组；member/admin → member 组（team_members.role 列保留不动）
INSERT INTO team_member_roles (team_id, user_id, role_id, granted_at, granted_by)
SELECT tm.team_id, tm.user_id, 'OWNER-' || tm.team_id, tm.joined_at, tm.user_id
FROM team_members tm WHERE tm.role IN ('owner', 'leader');

INSERT INTO team_member_roles (team_id, user_id, role_id, granted_at, granted_by)
SELECT tm.team_id, tm.user_id, 'MEMBER-' || tm.team_id, tm.joined_at, tm.user_id
FROM team_members tm WHERE tm.role NOT IN ('owner', 'leader');

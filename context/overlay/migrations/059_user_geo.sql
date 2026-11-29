-- 059_user_geo.sql — 后台用户档案：IP 推断国家/地区参考信息
-- 隐私：仅存 ISO 国家代码/来源/时间/置信度，绝不存原始 IP、城市或精确位置。
-- 保留：30 天滑动过期（expires_at），读取时惰性清除过期记录。
-- 权限：users.geo.view（查看/导出）、users.geo.clear（手动清除）；project_director 全键。
CREATE TABLE IF NOT EXISTS user_geo_observations (
  user_id      TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  country_code TEXT NOT NULL CHECK (length(country_code) = 2 AND country_code = upper(country_code)),
  source       TEXT NOT NULL DEFAULT 'ip_inferred' CHECK (source IN ('ip_inferred')),
  confidence   TEXT CHECK (confidence IN ('low', 'medium', 'high')),
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_geo_expires ON user_geo_observations(expires_at);

INSERT OR IGNORE INTO permissions (id, module, name) VALUES
  ('users.geo.view',  'users', '查看用户网络国家/地区参考信息（IP 推断，国家级）'),
  ('users.geo.clear', 'users', '清除用户网络国家/地区参考信息');

-- 最小权限：仅 security 角色；project_director 走代码层全键（['*']）。
INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('security', 'users.geo.view'),
  ('security', 'users.geo.clear');

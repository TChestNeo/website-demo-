-- 049_fc_extensions.sql — v1 FluidCanvas 扩展包系统（站点 v0.2.59.71）
-- 定位：插件第一阶段 = 由审核通过的声明式 manifest、卡片配置 schema、受限布局与受限交互组成。
-- 与既有 plugins（034 商店目录/安装记录）并存：plugins 保留为历史目录与演示数据；
-- 真正可执行的是本迁移的 fc_extensions 体系。不删除旧数据。
-- user_version 48 → 49。

CREATE TABLE fc_extensions (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT,
  id              TEXT UNIQUE,                     -- 反域名风格 com.example.meeting-tools
  name            TEXT NOT NULL,
  author_id       TEXT NOT NULL,                   -- user.id；官方种子用 'sys'
  author_name     TEXT NOT NULL DEFAULT '',
  description     TEXT NOT NULL DEFAULT '',
  icon            TEXT,                            -- emoji / 短串
  preview         TEXT,                            -- data URI / http(s) / linear-gradient（校验）
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_review','approved','rejected','suspended','official')),
  min_tier        TEXT NOT NULL DEFAULT 'free' CHECK (min_tier IN ('free','basic','premium','ultra')),
  manifest        TEXT NOT NULL,                   -- 声明式 manifest JSON（受控字段）
  schema_version  INTEGER NOT NULL DEFAULT 1,
  official_at     TEXT,                            -- 官方收编时间（仅人工审核操作设置）
  official_attribution TEXT,                       -- 署名文本（保留作者署名）
  official_note   TEXT,                            -- 奖励备注（不自动发放金钱）
  officialized_by TEXT,                            -- staff.id
  license_ack     TEXT,                            -- 许可确认记录（人工录入）
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX idx_fcext_status ON fc_extensions(status, min_tier);

CREATE TABLE fc_extension_versions (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  extension_id TEXT NOT NULL REFERENCES fc_extensions(id) ON DELETE CASCADE,
  version      TEXT NOT NULL,                      -- semver 2.0.0 风格
  manifest     TEXT NOT NULL,                      -- 该版本完整 manifest（不可覆盖修改）
  changelog    TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  UNIQUE (extension_id, version)
);

CREATE TABLE fc_extension_installs (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extension_id TEXT NOT NULL REFERENCES fc_extensions(id) ON DELETE CASCADE,
  version      TEXT NOT NULL,
  installed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, extension_id)
);

-- FC 草稿扩展依赖：JSON 数组 [{id, minVersion, cardType, mode}]；
-- 旧草稿默认 '[]'（不因无插件白屏/丢失）。
ALTER TABLE fluidcanvas_drafts ADD COLUMN extension_deps TEXT NOT NULL DEFAULT '[]';

-- 官方示范扩展：会议气泡图（official 状态；无金钱发放、保留署名）
INSERT INTO fc_extensions (id, name, author_id, author_name, description, icon, preview, status, min_tier, manifest, schema_version, official_at, official_attribution, official_note, license_ack, created_at, updated_at) VALUES
('com.mnation.meeting-bubbles', '会议工具包', 'sys', 'M.NationWorld 官方', '会议气泡图：用可编辑气泡卡呈现会议状态、主持人、参与者与发言权重；附「议会会议室」一键模板。', '💬', 'linear-gradient(135deg,#4648d4,#8a5cf6)', 'official', 'free',
'{"id":"com.mnation.meeting-bubbles","name":"会议工具包","version":"1.0.0","capabilities":["fc.cardType","fc.template","fc.panel","fc.action"],"cardTypes":[{"type":"meeting-bubbles","label":"会议气泡图","description":"可编辑气泡卡：会议状态/主持人/参与者/发言权重","mode":"preview-allowed","panel":[{"key":"title","label":"会议标题","input":"text","max":80,"required":true},{"key":"status","label":"会议状态","input":"select","options":[{"value":"planning","label":"筹备中"},{"value":"ongoing","label":"进行中"},{"value":"ended","label":"已结束"}],"default":"planning"},{"key":"host","label":"主持人","input":"text","max":40,"default":""}]}],"templates":[{"id":"parliament-meeting","name":"议会会议室","description":"自动插入会议气泡图+议程/待办+投票占位+会议纪要","cards":["meeting-bubbles","todo","vote-placeholder","minutes"]}],"actions":[{"id":"addParticipant","label":"添加参与者"},{"id":"removeParticipant","label":"移除参与者"}],"minTier":"free"}', 1,
'2026-10-15T00:00:00.000Z', 'M.NationWorld 官方示范扩展（内置实现，原作者署名保留）', '官方示范扩展：无金钱发放；仅作功能演示与规范参考。', '作者确认以 MIT 许可内置发布。',
'2026-10-15T00:00:00.000Z', '2026-10-15T00:00:00.000Z');

INSERT INTO fc_extension_versions (extension_id, version, manifest, changelog, created_at) VALUES
('com.mnation.meeting-bubbles', '1.0.0',
'{"id":"com.mnation.meeting-bubbles","name":"会议工具包","version":"1.0.0","capabilities":["fc.cardType","fc.template","fc.panel","fc.action"],"cardTypes":[{"type":"meeting-bubbles","label":"会议气泡图","description":"可编辑气泡卡：会议状态/主持人/参与者/发言权重","mode":"preview-allowed","panel":[{"key":"title","label":"会议标题","input":"text","max":80,"required":true},{"key":"status","label":"会议状态","input":"select","options":[{"value":"planning","label":"筹备中"},{"value":"ongoing","label":"进行中"},{"value":"ended","label":"已结束"}],"default":"planning"},{"key":"host","label":"主持人","input":"text","max":40,"default":""}]}],"templates":[{"id":"parliament-meeting","name":"议会会议室","description":"自动插入会议气泡图+议程/待办+投票占位+会议纪要","cards":["meeting-bubbles","todo","vote-placeholder","minutes"]}],"actions":[{"id":"addParticipant","label":"添加参与者"},{"id":"removeParticipant","label":"移除参与者"}],"minTier":"free"}',
'首个版本：会议气泡图 + 议会会议室模板。', '2026-10-15T00:00:00.000Z');

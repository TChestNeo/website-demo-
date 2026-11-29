-- 055_staff_support_keys.sql — 工单私讯化（v0.2.62.0）员工权限键
-- 申诉/反馈视图与处理的最小权限键；project_director 由代码层全键（002 §4），无需矩阵行。
-- 回滚：DELETE FROM role_permissions WHERE permission_id IN (...);
--        DELETE FROM permissions WHERE id IN ('cs.appeals.view','cs.appeals.manage','cs.feedback.view');

INSERT OR IGNORE INTO permissions (id, module, name) VALUES
  ('cs.appeals.view',   'cs', '查看申诉'),
  ('cs.appeals.manage', 'cs', '处理申诉'),
  ('cs.feedback.view',  'cs', '查看反馈与评价');

INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES
  ('customer_support','cs.appeals.view'),
  ('customer_support','cs.appeals.manage'),
  ('customer_support','cs.feedback.view'),
  ('management','cs.appeals.view'),
  ('management','cs.feedback.view');

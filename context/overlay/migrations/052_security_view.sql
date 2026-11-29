-- 052_security_view — DDoS 检测面板最小权限（v0.2.59.85）
-- 仅注册权限键，不默认授予任何内置角色：只有 project_director（代码层全键）天然可见，
-- 其他员工由工作人员权限矩阵（staff.rbac）显式授予 security.view。
INSERT OR IGNORE INTO permissions (id, module, name, description) VALUES
  ('security.view', 'security', '查看流量防护与 DDoS 监控概览', '查看流量防护与 DDoS 监控概览（不含原始 IP 或请求内容）');

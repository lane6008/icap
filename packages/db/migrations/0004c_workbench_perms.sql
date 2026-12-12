-- ============================================================================
-- Migration 0004c — 工作台能力种子（WP-08 / M1-01…03）
-- 三视角今日工作台读聚合走 workbench:view；数据拉取异常手动重试走 collection:retry（幂等）。
-- 运行身份：属主。幂等（ON CONFLICT 保留）。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'ops_specialist',   'workbench:view', 'allow', 'company'),
  (1, 'marketing_manager','workbench:view', 'allow', 'company'),
  (1, 'sales_rep',        'workbench:view', 'allow', 'self'),
  (1, 'sales_supervisor', 'workbench:view', 'allow', 'team'),
  (1, 'sales_manager',    'workbench:view', 'allow', 'department'),
  (1, 'system_admin',     'workbench:view', 'allow', 'company'),
  (1, 'gm',               'workbench:view', 'allow', 'company'),
  (1, 'ops_specialist',   'collection:retry', 'allow', 'company'),
  (1, 'marketing_manager','collection:retry', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

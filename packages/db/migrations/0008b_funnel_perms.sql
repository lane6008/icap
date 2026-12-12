-- ============================================================================
-- Migration 0008b — 漏斗阶段推进能力种子（WP-07 / M2-01-05、PRD 8.3）
-- 人工改阶段=提交带 reason 的 funnel_event 再投影（无直写入口）；端点需 funnel:advance。
-- 销售推进本人私海询盘（self），主管组内（team），经理全司（company）。
-- 运行身份：属主。幂等。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_rep',        'funnel:advance', 'allow', 'self'),
  (1, 'sales_supervisor', 'funnel:advance', 'allow', 'team'),
  (1, 'sales_manager',    'funnel:advance', 'allow', 'department'),
  (1, 'system_admin',     'funnel:reconcile','allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ============================================================================
-- Migration 0003b — 三道关合格判定能力补齐（WP-05 / M2-01-02、M8-04）
-- 0003 仅登记 sales_rep 对 inquiry:qualify 的显式 deny（销售专员不做合格判定）；
--   此处为实际执行三道关的运营角色补 allow，否则该能力空集默认拒绝、端点无人可调。
-- 运行身份：属主。幂等（ON CONFLICT DO NOTHING / DO UPDATE 保 allow 生效）。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager', 'inquiry:qualify', 'allow', 'company'),
  (1, 'ops_specialist',    'inquiry:qualify', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO UPDATE
  SET effect = EXCLUDED.effect, scope = EXCLUDED.scope;

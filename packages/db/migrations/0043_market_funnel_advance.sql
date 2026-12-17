-- ============================================================================
-- Migration 0043 — 市场部漏斗阶段推进授权（M2 口径：市场部只维护 S1-S3）
-- 口径：
--   * 市场部三类角色（marketing_manager / ops_supervisor / ops_specialist）在 M2「有效询盘列表」
--     维护 S1 入库 / S2 合格 / S3 分派，故授予 funnel:advance（范围 company，与 assign:execute 同口径）。
--   * S4（已背调）及以后属销售部转化漏斗：服务层 FunnelService.submitStageEvent 按登录角色限定——
--     市场线只允许提交 S1/S2/S3（越界 403 STAGE_OUT_OF_SCOPE，且不写事件、不改投影）；
--     销售线（sales_rep/sales_supervisor/sales_manager）与 owner/gm/system_admin 不受限。
--   * 同步写入默认基线快照 icap_role_permission_default，否则 M8-04「恢复默认设置」会丢掉本授权。
-- 运行身份：属主。幂等。
-- ============================================================================

INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager', 'funnel:advance', 'allow', 'company'),
  (1, 'ops_supervisor',    'funnel:advance', 'allow', 'company'),
  (1, 'ops_specialist',    'funnel:advance', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager', 'funnel:advance', 'allow', 'company'),
  (1, 'ops_supervisor',    'funnel:advance', 'allow', 'company'),
  (1, 'ops_specialist',    'funnel:advance', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ============================================================================
-- Migration 0086 — 治理层阶段推进授权补齐（gm / owner 授 funnel:advance）
-- 口径：
--   * 服务层 FunnelService.submitStageEvent 的 FULL_STAGE_ROLES 自 0043 起就把
--     owner / gm / system_admin 列为「S4 及以后阶段不受限」，但 RBAC 侧从未写入
--     funnel:advance 授予，PermissionGuard 先行默认拒绝，导致 M3 线索列表的
--     「推进/回退阶段」「标记输单」按钮对治理层可见却点击 403（前后端口径不一致）。
--   * 本迁移按既有设计意图补齐授予，范围取 company（与 gm/owner 的 inquiry:view、
--     quotation:approve、won:confirm 同口径，且 authorize() 仍会按 person.class 收紧）。
--   * 双表同写：icap_role_permission（运行时）+ icap_role_permission_default（M8-05 恢复默认基线）。
--   * 不动：能力点定义、CHECK 约束、其他角色授予；system_admin 已持有该能力（0019 全量复制）。
--   运行身份：属主。幂等。
-- ============================================================================

INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'gm',    'funnel:advance', 'allow', 'company'),
  (1, 'owner', 'funnel:advance', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope) VALUES
  (1, 'gm',    'funnel:advance', 'allow', 'company'),
  (1, 'owner', 'funnel:advance', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

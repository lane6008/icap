-- ============================================================================
-- Migration 0047 — 护栏文本检测独立能力（两项检测工具由 M8 迁入 M11 外贸工具箱）
-- 口径（2026-12-15）：
--   * 「入站注入安全检测」「出境数据防泄漏扫描」原挂 guardrail:edit（仅 system_admin，
--     且销售链显式 deny），业务人员无法使用；现迁至 /toolbox/inbound-scan 与
--     /toolbox/outbound-scan，改挂新能力 guardrail:scan；
--   * guardrail:scan 只覆盖「贴一段文本做只读检测」：不读业务数据、不写业务库，
--     仅写 agent_audit_event 留痕；策略 / 快照 / 熔断等配置权仍留 guardrail:edit，
--     授予范围不变（销售链对 guardrail:edit 的 deny 不受影响）；
--   * 授予全部 9 个角色（工具箱面向业务人员，检测本身无越权面）。
-- 纪律：能力授予必须双表同步（icap_role_permission 生效表 +
--   icap_role_permission_default 默认基线），否则 M8-04「恢复默认设置」会抹掉本次授予。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 生效表：9 角色一律 allow（company）--------------------------------------
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1,'owner',            'guardrail:scan','allow','company'),
  (1,'gm',               'guardrail:scan','allow','company'),
  (1,'system_admin',     'guardrail:scan','allow','company'),
  (1,'marketing_manager','guardrail:scan','allow','company'),
  (1,'sales_manager',    'guardrail:scan','allow','company'),
  (1,'sales_supervisor', 'guardrail:scan','allow','company'),
  (1,'sales_rep',        'guardrail:scan','allow','company'),
  (1,'ops_supervisor',   'guardrail:scan','allow','company'),
  (1,'ops_specialist',   'guardrail:scan','allow','company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 2) 同步默认基线快照：M8-04「恢复默认设置」不得把本次授予抹掉 ---------------
DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    DELETE FROM icap_role_permission_default WHERE capability = 'guardrail:scan';
    INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
    SELECT org_id, role_code, capability, effect, scope
      FROM icap_role_permission
     WHERE capability = 'guardrail:scan'
    ON CONFLICT (org_id, role_code, capability) DO NOTHING;
  END IF;
END $$;

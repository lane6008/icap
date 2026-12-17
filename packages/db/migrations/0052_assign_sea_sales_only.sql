-- ============================================================================
-- Migration 0052 — 「分派与公海」收口到销售部主管及以上（M3-06）
-- 口径（2026-12-15 用户裁定）：
--   * M3「分派与公海」页仅 销售主管 / 销售部经理 可见可操作；销售专员不再进本页，
--     其公海认领入口改到 M3「转化漏斗」行内「认领」（ownership:claim self 不变）。
--   * 前端菜单隐藏只是体验，后端能力点同步收口（改 RBAC 必须前后端一致）：
--     - 授予 sales_supervisor assign:execute（team 档，与其 ownership:manage 同范围）；
--     - 撤销 ops_specialist / ops_supervisor / marketing_manager 的 assign:execute：
--       M2「有效询盘列表」行内「分派」早已取消（分派属销售转化漏斗），市场/运营岗
--       既无页面入口，保留能力即留下绕过前端直调 /assign/inquiry/:id 的越权面。
--   * 双表同步：icap_role_permission（生效）+ icap_role_permission_default（M8-04 恢复默认基线）。
-- 运行身份：属主。幂等（DO NOTHING + 条件 DELETE）。
-- ============================================================================

-- 1) 授予销售主管分派执行能力（本页「智能分派 / 按询盘编号分派」）-------------
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_supervisor', 'assign:execute', 'allow', 'team')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 2) 撤销市场 / 运营岗的分派执行能力（已无业务入口）--------------------------
DELETE FROM icap_role_permission
 WHERE org_id = 1 AND capability = 'assign:execute'
   AND role_code IN ('ops_specialist', 'ops_supervisor', 'marketing_manager');

-- 3) 回灌默认基线快照：与生效表同源，M8-04「恢复默认」不得把本次收口抹掉 ------
DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    DELETE FROM icap_role_permission_default
     WHERE org_id = 1 AND capability = 'assign:execute'
       AND role_code IN ('ops_specialist', 'ops_supervisor', 'marketing_manager');
    INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
    SELECT org_id, role_code, capability, effect, scope
      FROM icap_role_permission
     WHERE org_id = 1 AND capability = 'assign:execute' AND role_code = 'sales_supervisor'
    ON CONFLICT (org_id, role_code, capability) DO NOTHING;
  END IF;
END $$;

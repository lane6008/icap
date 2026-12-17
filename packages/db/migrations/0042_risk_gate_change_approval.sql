-- ============================================================================
-- Migration 0042 — 风控闸门阈值变更审批（M8-05 列表 + 操作）
-- 用户口径（2026-12-14）：M8-05 改为「列表 + 操作」——项目 / 闸门阈值 / 状态 / 操作
--   （修改 = 审批操作、动作授权试算），剔除整包 JSON 直存与原始字段堆叠。
--   阈值只能经「申请 → 审批（不得自审）→ 跑测试集全通过才生效」变更。
-- 变更申请复用 rule_change_request（rule_code='risk_gate'，proposed_config = {item, value}）。
-- 审批须由非申请人执行，故把 risk_gate:edit 授予 gm / owner，保证至少有第二名有权限的审批人；
--   销售链仍显式 deny（deny 优先，不可被高角色 allow 覆盖）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 变更申请按规则码 + 状态检索（列表页逐行取在途申请）--------------------------
CREATE INDEX IF NOT EXISTS idx_rcr_rule_status ON rule_change_request (org_id, rule_code, status, created_at DESC);

COMMENT ON INDEX idx_rcr_rule_status IS
  '规则变更申请按规则码 + 状态检索（M6 规则变更 / M8-05 风控闸门阈值变更共用）';

-- 2) 能力种子：闸门阈值申请与审批（gm / owner 补授，保证禁自审可落地）-------------
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'gm',    'risk_gate:edit', 'allow', 'company'),
  (1, 'owner', 'risk_gate:edit', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 3) 同步默认基线快照：避免 M8-04「恢复默认设置」把本次授予抹掉 -------------------
DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
    SELECT org_id, role_code, capability, effect, scope
      FROM icap_role_permission
     WHERE capability = 'risk_gate:edit' AND role_code IN ('gm','owner') AND effect = 'allow'
    ON CONFLICT (org_id, role_code, capability) DO NOTHING;
  END IF;
END $$;

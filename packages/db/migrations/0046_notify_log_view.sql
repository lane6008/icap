-- ============================================================================
-- Migration 0046 — 通知留痕查看独立能力（解除「能发通知才能看留痕」的耦合）
-- 口径（2026-12）：
--   * GET /feishu/events 由 notify:send 改挂 notify:log:view；
--   * 授予范围不变（system_admin / gm / owner），只把「读」从「发」里拆出来，
--     后续若要给部门经理或一线岗看留痕，单独授 notify:log:view 即可，不必连带授予发送能力；
--   * notify:send 授予不动（出站私聊 / 群机器人 / 入站登记仍需发送能力）。
-- 运行身份：属主。幂等（ON CONFLICT DO NOTHING + 条件 DELETE）。
-- ============================================================================

-- 1) 新增能力授予（与 notify:send 现有三角色一致，不扩大可见范围）-------------
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1,'system_admin','notify:log:view','allow','company'),
  (1,'gm',          'notify:log:view','allow','company'),
  (1,'owner',       'notify:log:view','allow','company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 2) 同步默认基线快照：M8-04「恢复默认设置」不得把本次授予抹掉 ---------------
DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    DELETE FROM icap_role_permission_default WHERE capability = 'notify:log:view';
    INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
    SELECT org_id, role_code, capability, effect, scope
      FROM icap_role_permission
     WHERE capability = 'notify:log:view'
    ON CONFLICT (org_id, role_code, capability) DO NOTHING;
  END IF;
END $$;

-- ============================================================================
-- 0038 角色兼任（主角色 + 至多 2 个下属角色）演示数据
-- -----------------------------------------------------------------------------
-- 规则：一人 = 1 个主角色 + 最多 2 个兼任角色；兼任只能取主角色「同部门线且层级更低」的
--   下属角色（全部层级，不限直接下级）。权威口径见 packages/domain/src/rbac/roles.ts。
--   例：市场部经理（marketing_manager）兼 运营主管（ops_supervisor）+ 运营专员（ops_specialist）。
-- 影响面：无表结构变更 —— icap_user_role 本就支持一人多角色（uq_user_role 为 org_id+user_id+role_code，
--   表注释即「一个用户可挂多个角色，运行时权限取并集且 deny 优先」），本脚本只落演示授予。
-- 提权护栏：兼任只向下（system_admin/owner 处链顶，永不为他人候选）；市场线与销售线互不兼任。
--   本例三个角色均无 deny 授予，故 ailing 的能力只增不减。
-- 运行身份：属主。幂等（可重跑；已有授予不覆盖、不报错）。
-- ============================================================================

-- 1. ailing（艾琳，市场部经理）兼 运营主管 + 运营专员
INSERT INTO icap_user_role (org_id, user_id, role_code)
SELECT 1, u.id, r.role_code
  FROM icap_user u
 CROSS JOIN (VALUES ('ops_supervisor'), ('ops_specialist')) AS r(role_code)
 WHERE u.username = 'ailing' AND u.deleted_at IS NULL
ON CONFLICT (org_id, user_id, role_code) DO NOTHING;

-- 2. 落点注释（与 domain 规则同口径，供后续维护者直接从库里读到边界）
--    存量越界授予（如 >3 角色）不在此静默清理：规则在授予入口（create/update/enroll）拦截，
--    历史数据由人员管理页人工改定，避免迁移脚本删权限造成不可预期失效。
COMMENT ON TABLE icap_user_role IS
  '用户-角色绑定表：一人 = 1 主角色 + 至多 2 个兼任（须为主角色同部门线且层级更低的下属角色，见 domain/rbac/roles.ts）；运行时权限取并集且 deny 优先';

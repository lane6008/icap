-- ============================================================================
-- Migration 0044 — 销售线改判授权（M3 转化漏斗：已分派线索可改判）
-- 口径：
--   * M2「有效询盘」行操作只保留 详情 / 改判（仅未分派线索）/ 分派；
--     已分派线索的改判入口在 M3「转化漏斗」询盘线索列表，由销售线执行。
--   * 销售线三类角色据此授予 inquiry:qualify，范围与各自 inquiry:view 同档：
--       sales_rep → self / sales_supervisor → team / sales_manager → department。
--   * 0003 登记的 sales_rep「inquiry:qualify deny」按新口径作废：判定式 deny 优先，
--     不删除会一票否决本次 allow（生效表与默认快照同步删除）。
--   * 行级收口在 TripgateService.adjudicate：销售只能改判「本人有权查看」的已分派线索，
--     越界 403 OUT_OF_SCOPE；未分派（公海）线索仍属市场部职责，市场线与高层保持既有全量口径。
--   * 同步写入默认基线快照 icap_role_permission_default，否则 M8-04「恢复默认设置」会丢掉本授权。
-- 运行身份：属主。幂等。
-- ============================================================================

DELETE FROM icap_role_permission
 WHERE org_id = 1 AND role_code = 'sales_rep' AND capability = 'inquiry:qualify' AND effect = 'deny';

DELETE FROM icap_role_permission_default
 WHERE org_id = 1 AND role_code = 'sales_rep' AND capability = 'inquiry:qualify' AND effect = 'deny';

INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_rep',        'inquiry:qualify', 'allow', 'self'),
  (1, 'sales_supervisor', 'inquiry:qualify', 'allow', 'team'),
  (1, 'sales_manager',    'inquiry:qualify', 'allow', 'department')
ON CONFLICT (org_id, role_code, capability) DO UPDATE
  SET effect = EXCLUDED.effect, scope = EXCLUDED.scope;

INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_rep',        'inquiry:qualify', 'allow', 'self'),
  (1, 'sales_supervisor', 'inquiry:qualify', 'allow', 'team'),
  (1, 'sales_manager',    'inquiry:qualify', 'allow', 'department')
ON CONFLICT (org_id, role_code, capability) DO UPDATE
  SET effect = EXCLUDED.effect, scope = EXCLUDED.scope;

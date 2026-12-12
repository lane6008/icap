-- ============================================================================
-- 0033 人员 / 客户列表权限矩阵（用户两条规则）
--   1) 客户主数据归销售部：销售部全员（sales_rep/sales_supervisor/sales_manager）查询+添加，
--      仅 sales_manager 改/删/合并；市场/运营对客户只读（有 view、无 import/merge）。
--   2) 人员列表：部门经理（marketing_manager 管市场线、sales_manager 管销售线）增/改/删，
--      其余角色仅查询（新能力 identity:user:view 与写能力 identity:user:manage 解耦）。
-- 复用：客户改/删/合并沿用既有 customer:merge，添加沿用 customer:import，查询沿用 customer:view；
--       仅新增 identity:user:view 一个能力点。capability 为自由字符串（无 catalog 外键）。
-- 运行身份：属主。幂等（ON CONFLICT DO NOTHING + DELETE 天然幂等）。
-- verify.sql 断言仍成立：system_admin 保 identity:user:manage / customer:merge；duty_tag 仍仅 admin。
-- ============================================================================

-- ① 人员只读查询能力：放开给全业务角色 + 高层三角色 + system_admin（company 范围）
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager', 'identity:user:view', 'allow', 'company'),
  (1, 'sales_manager',     'identity:user:view', 'allow', 'company'),
  (1, 'sales_supervisor',  'identity:user:view', 'allow', 'company'),
  (1, 'sales_rep',         'identity:user:view', 'allow', 'company'),
  (1, 'ops_supervisor',    'identity:user:view', 'allow', 'company'),
  (1, 'ops_specialist',    'identity:user:view', 'allow', 'company'),
  (1, 'gm',                'identity:user:view', 'allow', 'company'),
  (1, 'owner',             'identity:user:view', 'allow', 'company'),
  (1, 'system_admin',      'identity:user:view', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ② 人员写能力：部门经理可增删改（行级限本部门线，由应用层守卫）；system_admin 保留
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager', 'identity:user:manage', 'allow', 'company'),
  (1, 'sales_manager',     'identity:user:manage', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ③ 客户查询：销售部全员 + 市场/运营（只读）+ 高层三角色（company）；sales_rep/supervisor、system_admin 既有保留
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_manager',     'customer:view', 'allow', 'company'),
  (1, 'marketing_manager', 'customer:view', 'allow', 'company'),
  (1, 'ops_supervisor',    'customer:view', 'allow', 'company'),
  (1, 'ops_specialist',    'customer:view', 'allow', 'company'),
  (1, 'gm',                'customer:view', 'allow', 'company'),
  (1, 'owner',             'customer:view', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ④ 客户添加（customer:import）：销售部全员 + 高层；撤销市场/运营的写授予（回归只读）
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_rep',        'customer:import', 'allow', 'company'),
  (1, 'sales_supervisor', 'customer:import', 'allow', 'company'),
  (1, 'gm',               'customer:import', 'allow', 'company'),
  (1, 'owner',            'customer:import', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;
DELETE FROM icap_role_permission WHERE org_id=1 AND capability='customer:import' AND role_code IN ('marketing_manager','ops_specialist');

-- ⑤ 客户治理（customer:merge=改/删/合并）：仅 sales_manager + 高层 + system_admin；撤销市场/运营
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_manager', 'customer:merge', 'allow', 'company'),
  (1, 'gm',            'customer:merge', 'allow', 'company'),
  (1, 'owner',         'customer:merge', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;
DELETE FROM icap_role_permission WHERE org_id=1 AND capability='customer:merge' AND role_code IN ('marketing_manager','ops_specialist');

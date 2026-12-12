-- ============================================================================
-- Migration 0036 — 权限设置（M8-04）在线配置化：默认基线快照 + 菜单可见性覆盖存储
-- 口径：
--   * 目前已实现的权限定义（icap_role_permission 全量授予）作为「默认设置」，
--     在 icap_role_permission_default 冻结一份快照，供「恢复默认设置」整体回退。
--   * 在线编辑直接改 icap_role_permission（后端鉴权守卫本就实时读取该表 → 改即生效）。
--   * 菜单/页面可见性（前端导航）属另一维度：整份生效矩阵以 jsonb 存 icap_setting(key='permission.menu')；
--     缺省（无该行）= 回落代码内置默认（menu.ts）。恢复默认 = 删除该覆盖行。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 能力授予默认基线快照（结构对齐 icap_role_permission）-------------------------------
CREATE TABLE IF NOT EXISTS icap_role_permission_default (
  org_id     int         NOT NULL DEFAULT 1,
  role_code  varchar(32) NOT NULL REFERENCES icap_role(code),
  capability varchar(64) NOT NULL,
  effect     varchar(8)  NOT NULL,
  scope      varchar(16) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_role_perm_default PRIMARY KEY (org_id, role_code, capability),
  CONSTRAINT chk_effect_default CHECK (effect IN ('allow','deny')),
  CONSTRAINT chk_scope_default  CHECK (scope IN ('self','team','department','company'))
);

-- 首次灌入：把当前 icap_role_permission 全量作为默认基线快照（表非空时跳过，保证快照不被在线编辑污染）。
INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
SELECT org_id, role_code, capability, effect, scope FROM icap_role_permission
WHERE NOT EXISTS (SELECT 1 FROM icap_role_permission_default LIMIT 1)
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 2) 权限菜单覆盖行（懒创建，无 seed；缺省即代表使用代码默认）------------------------
COMMENT ON TABLE icap_role_permission_default IS
  '角色权限默认基线快照：安装时冻结 icap_role_permission 全量，供 M8-04「恢复默认设置」整体回退；不随在线编辑变化。';
COMMENT ON COLUMN icap_role_permission_default.effect IS '默认效果：allow 授予 / deny 禁止（快照基线）';
COMMENT ON COLUMN icap_role_permission_default.scope IS '默认数据范围：self/team/department/company（在线开关只切可操作与否，范围沿用此值）';

-- 3) 授权 + RLS（对齐 icap_role_permission：icap_app 可读写 + org 隔离策略）------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON icap_role_permission_default TO icap_app;
ALTER TABLE icap_role_permission_default ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON icap_role_permission_default;
CREATE POLICY org_isolation ON icap_role_permission_default
  USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());

-- ============================================================================
-- Migration 0045 — M6 业务口 / M8 运维口 区隔理顺（能力新增 + 扩授/收回 + 默认快照同步）
-- 口径（2026-12 用户定）：
--   * M6 规则设置＝业务口：业务怎么判、怎么流转（阈值 / 口径 / 名单 / 节奏 / 日历），
--     实施人＝市场部经理 / 销售部经理；变更审核与会签归治理层（gm / owner / system_admin）。
--   * M8 系统设置＝运维口：软件怎么连、谁能看、怎么跑（凭据与接入 / 权限矩阵 / 平台护栏 /
--     运维自检 / 跨境合规联签），实施人＝系统管理员。
--   * 业务规则端点由 compliance:manage 改挂 rule:view / rule:edit / rule:approve；
--     风控闸门读端点改挂 risk_gate:view；数据源采集计划改挂 channel:plan。
-- 运行身份：属主。幂等（ON CONFLICT DO NOTHING / 条件 DELETE）。
-- ============================================================================

-- 1) 新增能力授予 ------------------------------------------------------------
-- rule:view   业务规则查看（采集过滤 / 背调 / 境外 Agent 审核规则 / 变更申请列表）
-- rule:edit   业务规则维护与提交变更（rule:edit 沿用 0002 已有能力，补齐角色）
-- rule:approve 业务规则变更审核 / 会签（保障禁自审与三方分离）
-- risk_gate:view 风控闸门阈值只读（写仍走 risk_gate:edit 的申请→审批→测试集）
-- channel:plan   数据源采集计划（启用 / 采集间隔 / 业务场景；凭据与接入方式仍归 channel:edit）
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1,'marketing_manager','rule:view','allow','company'),
  (1,'sales_manager',    'rule:view','allow','company'),
  (1,'system_admin',     'rule:view','allow','company'),
  (1,'gm',               'rule:view','allow','company'),
  (1,'owner',            'rule:view','allow','company'),
  (1,'marketing_manager','rule:edit','allow','company'),
  (1,'sales_manager',    'rule:edit','allow','company'),
  (1,'system_admin',     'rule:edit','allow','company'),
  (1,'gm',               'rule:edit','allow','company'),
  (1,'owner',            'rule:edit','allow','company'),
  (1,'gm',               'rule:approve','allow','company'),
  (1,'owner',            'rule:approve','allow','company'),
  (1,'system_admin',     'rule:approve','allow','company'),
  (1,'marketing_manager','risk_gate:view','allow','company'),
  (1,'sales_manager',    'risk_gate:view','allow','company'),
  (1,'system_admin',     'risk_gate:view','allow','company'),
  (1,'gm',               'risk_gate:view','allow','company'),
  (1,'owner',            'risk_gate:view','allow','company'),
  (1,'marketing_manager','channel:plan','allow','company'),
  (1,'ops_supervisor',   'channel:plan','allow','company'),
  (1,'system_admin',     'channel:plan','allow','company'),
  (1,'gm',               'channel:plan','allow','company'),
  (1,'owner',            'channel:plan','allow','company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 2) 扩授：工作日历归业务口（唯一 SLA 计时基准，由业务经理维护）------------------
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1,'marketing_manager','calendar:view','allow','company'),
  (1,'sales_manager',    'calendar:view','allow','company'),
  (1,'marketing_manager','calendar:edit','allow','company'),
  (1,'sales_manager',    'calendar:edit','allow','company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 3) 扩授：风控闸门阈值写权限给销售部经理（报价与付款口径归销售）------------------
--    禁自审与测试集门禁不变：审批仍须由非申请人执行（gm / owner / system_admin / 另一经理）。
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1,'sales_manager','risk_gate:edit','allow','company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 4) 收回：数据源凭据 / 接入方式 / 区域 / 限流 / 健康度＝运维口，仅系统管理员 ---------
DELETE FROM icap_role_permission
 WHERE capability = 'channel:edit'
   AND role_code IN ('marketing_manager','ops_specialist');

-- 5) 同步默认基线快照：M8-04「恢复默认设置」不得把本次区隔调整抹掉 ----------------
DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    DELETE FROM icap_role_permission_default
     WHERE capability IN ('rule:view','rule:edit','rule:approve','risk_gate:view','risk_gate:edit',
                          'channel:plan','channel:edit','calendar:view','calendar:edit');
    INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
    SELECT org_id, role_code, capability, effect, scope
      FROM icap_role_permission
     WHERE capability IN ('rule:view','rule:edit','rule:approve','risk_gate:view','risk_gate:edit',
                          'channel:plan','channel:edit','calendar:view','calendar:edit')
    ON CONFLICT (org_id, role_code, capability) DO NOTHING;
  END IF;
END $$;

-- 6) 菜单覆盖行：M6 / M8 页面归位后，旧的整份覆盖矩阵会把新页面挡在门外 -------------
--    覆盖缺省（无该行）＝前端回落 nav/menu.ts 默认，故此处删除覆盖行（等价「恢复默认菜单」）。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM icap_setting WHERE key = 'permission.menu') THEN
    DELETE FROM icap_setting WHERE key = 'permission.menu';
    RAISE NOTICE '0045: 已删除 permission.menu 菜单覆盖行，导航回落 menu.ts 默认（M6/M8 归位生效）';
  END IF;
END $$;

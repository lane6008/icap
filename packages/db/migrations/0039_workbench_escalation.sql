-- ============================================================================
-- Migration 0039 — 工作台升级链与三视角能力补齐（M1-01-06 / M1-02-06 / M1-03）
-- 口径（用户 2026-12-12）：
--   * 「提交上级」：一线岗位落给主管、主管落给部门经理待处理
--     → review_queue(queue_type='escalate_leader', assigned_role=上级角色)；
--     上级角色由 packages/domain upperRole() 依主角色同线取「层级最接近的一档」推导，本线到顶回落 gm→owner。
--   * 「提交系统管理员」：采集 / 出站 / 背调等系统运行异常固定落给 system_admin
--     → review_queue(queue_type='escalate_admin', assigned_role='system_admin')。
--   * 今日工作台改为市场 / 销售 / admin 三工作台（管理工作台并入部门工作台），admin工作台仅 system_admin；
--     owner/gm 经前端全开旁路可见三工作台，故后端能力点需同步（owner 补 workbench:view）。
--   * 运营主管进市场工作台需与专员同等操作面（原先仅 review:approve，进页即 403）。
-- 纪律：能力授予必须双表同步 —— icap_role_permission（生效，守卫实时读）+
--   icap_role_permission_default（0036 冻结的默认基线，「恢复默认设置」据此回灌），漏后者会被回退抹掉。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) review_queue：新增两类升级队列取值 + 提交人留痕 ---------------------------------
ALTER TABLE review_queue DROP CONSTRAINT IF EXISTS chk_rq_type;
ALTER TABLE review_queue ADD CONSTRAINT chk_rq_type CHECK (queue_type IN
  ('low_confidence_triage','dedup_review','missing_elements','reject_appeal','level_fix',
   'diligence_review','draft_review','countersign','pia_task','recycle_confirm',
   'escalate_leader','escalate_admin'));

ALTER TABLE review_queue ADD COLUMN IF NOT EXISTS submitted_by_user_id bigint;
COMMENT ON COLUMN review_queue.submitted_by_user_id IS
  '升级队列提交人（「提交上级 / 提交系统管理员」的发起人 user 编号）；AI 与系统自动入队为空';

-- 工作台按「assigned_role 命中本人角色」路由待办，补一条 open 态部分索引
CREATE INDEX IF NOT EXISTS idx_rq_assigned_role
  ON review_queue (org_id, assigned_role, due_at) WHERE closed_at IS NULL;

-- 2) 新能力 escalation:create（发起升级）：全岗位可提交，链顶亦保留（代他人提单）----------
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'ops_specialist',   'escalation:create', 'allow', 'company'),
  (1, 'ops_supervisor',   'escalation:create', 'allow', 'company'),
  (1, 'marketing_manager','escalation:create', 'allow', 'company'),
  (1, 'sales_rep',        'escalation:create', 'allow', 'self'),
  (1, 'sales_supervisor', 'escalation:create', 'allow', 'team'),
  (1, 'sales_manager',    'escalation:create', 'allow', 'department'),
  (1, 'gm',               'escalation:create', 'allow', 'company'),
  (1, 'owner',            'escalation:create', 'allow', 'company'),
  (1, 'system_admin',     'escalation:create', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 3) 三工作台可见性带来的能力缺口补齐 -------------------------------------------------
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  -- 运营专员：读询盘列表 / 详情（今日新增、待处理队列与三道关详情页均按 inquiry:view 放行）
  (1, 'ops_specialist',   'inquiry:view',    'allow', 'company'),
  -- 运营主管：市场工作台完整操作面（对齐专员，另已持有 review:approve 审定）
  (1, 'ops_supervisor',   'workbench:view',  'allow', 'company'),
  (1, 'ops_supervisor',   'inquiry:view',    'allow', 'company'),
  (1, 'ops_supervisor',   'inquiry:ingest',  'allow', 'company'),
  (1, 'ops_supervisor',   'inquiry:qualify', 'allow', 'company'),
  (1, 'ops_supervisor',   'review:handle',   'allow', 'company'),
  (1, 'ops_supervisor',   'collection:retry','allow', 'company'),
  (1, 'ops_supervisor',   'source:health',   'allow', 'company'),
  (1, 'ops_supervisor',   'advisory:view',   'allow', 'company'),
  (1, 'ops_supervisor',   'assign:execute',  'allow', 'company'),
  -- owner：登录落 BI 看板，但经全开旁路仍可进三工作台，后端需同能力点（gm 已有）
  (1, 'owner',            'workbench:view',  'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 4) 回灌默认基线快照（与生效表逐行同源，含 effect/scope）------------------------------
INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
SELECT p.org_id, p.role_code, p.capability, p.effect, p.scope
  FROM icap_role_permission p
 WHERE p.capability = 'escalation:create'
    OR (p.role_code = 'ops_supervisor' AND
        p.capability IN ('workbench:view','inquiry:view','inquiry:ingest','inquiry:qualify',
                         'review:handle','collection:retry','source:health','advisory:view','assign:execute'))
    OR (p.role_code = 'ops_specialist' AND p.capability = 'inquiry:view')
    OR (p.role_code = 'owner' AND p.capability = 'workbench:view')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

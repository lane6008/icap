-- ============================================================================
-- Migration 0032 — 管理工作台任务定义（M1 管理工作台 + M8 系统设置可维护）
-- workbench_task_config：以配置驱动「哪些业务需要在管理工作台里被审批 / 操作，
--   由哪些角色处理，处理后跳去哪个页面做哪个动作」。避免把队列类型 / 标题 / 处理人
--   角色硬编码在服务层，改由系统设置模块在线维护（增删改、启停、改处理角色）。
--   source_kind：
--     approval_node → 取待我处理的审批节点（required_role 命中本人角色 或 assignee_user_id=本人）；
--                     source_ref 取 node_kind（supervisor / countersign）。
--     review_queue  → 取未闭环人工队列；source_ref 取 queue_type。
--   target_*：管理工作台「去处理」深链由配置给出（前端优先使用行内 target）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 任务定义表 --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workbench_task_config (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         int          NOT NULL DEFAULT 1,
  task_code      varchar(64)  NOT NULL,                     -- 稳定编码（幂等锚）
  task_name      varchar(64)  NOT NULL,                     -- 展示名（可维护，替代硬编码中文）
  category       varchar(16)  NOT NULL,                     -- approval 审批 / operation 其他操作
  source_kind    varchar(24)  NOT NULL,                     -- approval_node / review_queue
  source_ref     varchar(64),                               -- approval_node→node_kind；review_queue→queue_type
  handler_roles  text[]       NOT NULL DEFAULT '{}',        -- 可在管理工作台看到并处理本业务的角色
  target_route   varchar(128),                              -- 处理入口页面路由（缺省回落到按类型内置映射）
  action_key     varchar(64),                               -- 目标页操作 key（如 approve / decide / adjudicate）
  action_label   varchar(32),                               -- 「去处理」按钮文案
  enabled        boolean      NOT NULL DEFAULT true,        -- 停用则不出现在管理工作台、维护页仍可见
  sort_order     int          NOT NULL DEFAULT 0,           -- 展示顺序（小者前）
  note           text,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT chk_wtc_category CHECK (category IN ('approval','operation')),
  CONSTRAINT chk_wtc_source CHECK (source_kind IN ('approval_node','review_queue')),
  CONSTRAINT chk_wtc_ref CHECK (
    (source_kind = 'approval_node' AND source_ref IN ('supervisor','countersign'))
    OR (source_kind = 'review_queue' AND source_ref IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wtc_code ON workbench_task_config (org_id, task_code) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_wtc_list ON workbench_task_config (org_id, enabled, sort_order) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_wtc_updated BEFORE UPDATE ON workbench_task_config
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 授权 + RLS --------------------------------------------------------------
DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON workbench_task_config TO icap_app';
  EXECUTE 'ALTER TABLE workbench_task_config ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS org_isolation ON workbench_task_config';
  EXECUTE 'CREATE POLICY org_isolation ON workbench_task_config USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())';
END $$;

-- 3) 种子：当前已知的「需审批 / 需操作」业务（可维护，非硬编码口径来源）------------
INSERT INTO workbench_task_config
  (org_id, task_code, task_name, category, source_kind, source_ref, handler_roles, target_route, action_key, action_label, sort_order, note)
VALUES
  (1, 'quot_approval', '报价上级审批', 'approval', 'approval_node', 'supervisor',
   '{sales_supervisor,sales_manager,gm,owner}', '/app/M3/quotation', 'approve', '去审批', 10,
   '下属提交的报价升级审批；节点 required_role 命中本人角色即出现在管理工作台'),
  (1, 'quot_countersign', '职能会签确认', 'approval', 'review_queue', 'countersign',
   '{sales_supervisor,sales_manager,gm,owner,system_admin}', '/app/M3/quotation', 'decide', '去会签', 20,
   '财务 / 法务 / 技术职能会签待决；深链定位首个待决会签节点'),
  (1, 'recycle_confirm', '公海回收确认', 'operation', 'review_queue', 'recycle_confirm',
   '{sales_supervisor,sales_manager,gm,owner,system_admin}', '/app/M6/sea-rule', 'recycle-sweep', '去回收', 30,
   '保护期 / 超时待回收询盘的确认'),
  (1, 'pia_task', 'PIA 评估任务', 'operation', 'review_queue', 'pia_task',
   '{gm,owner,system_admin}', '/app/M8/compliance', 'attest', '去联签', 40,
   '跨境合规个人信息保护评估联签任务'),
  (1, 'dedup_review', '重复合并复核', 'operation', 'review_queue', 'dedup_review',
   '{marketing_manager,system_admin}', '/app/M2/ledger', 'adjudicate', '去改判', 50,
   '查重仲裁队列；台账改判'),
  (1, 'reject_appeal', '废单申诉', 'operation', 'review_queue', 'reject_appeal',
   '{marketing_manager,system_admin}', '/app/M2/ledger', 'adjudicate', '去改判', 60,
   '被拦截询盘申诉复核'),
  (1, 'low_confidence_triage', '低置信过滤复核', 'operation', 'review_queue', 'low_confidence_triage',
   '{marketing_manager,system_admin}', '/app/M2/ledger', 'adjudicate', '去改判', 70,
   '低置信分级复核'),
  (1, 'level_fix', '等级修正', 'operation', 'review_queue', 'level_fix',
   '{marketing_manager,system_admin}', '/app/M2/ledger', 'adjudicate', '去改判', 80,
   '分级结果人工修正')
ON CONFLICT (org_id, task_code) WHERE deleted_at IS NULL DO NOTHING;

-- 4) 字段注释 ----------------------------------------------------------------
COMMENT ON TABLE workbench_task_config IS
  '管理工作台任务定义（M8 系统设置可维护）：声明哪些业务需在管理工作台被审批/操作、由哪些角色处理、处理后跳去哪个页面做哪个动作';
COMMENT ON COLUMN workbench_task_config.task_code IS '稳定编码（幂等锚，服务层以此为键关联数据来源）';
COMMENT ON COLUMN workbench_task_config.task_name IS '工作台展示名（可维护，替代硬编码队列中文）';
COMMENT ON COLUMN workbench_task_config.category IS '业务类别：approval 审批 / operation 其他操作（DB CHECK）';
COMMENT ON COLUMN workbench_task_config.source_kind IS '数据来源：approval_node 审批节点 / review_queue 人工队列（DB CHECK）';
COMMENT ON COLUMN workbench_task_config.source_ref IS 'approval_node 取 node_kind(supervisor/countersign)；review_queue 取 queue_type';
COMMENT ON COLUMN workbench_task_config.handler_roles IS '可在管理工作台看到并处理本业务的角色集合（与登录用户 roles 求交集命中即展示；system_admin 兜底看全部启用项）';
COMMENT ON COLUMN workbench_task_config.target_route IS '处理入口页面路由（管理工作台「去处理」深链，缺省回落按类型内置映射）';
COMMENT ON COLUMN workbench_task_config.action_key IS '目标页面操作 key（深链 act=，如 approve/decide/adjudicate）';
COMMENT ON COLUMN workbench_task_config.action_label IS '「去处理」按钮文案（可维护）';
COMMENT ON COLUMN workbench_task_config.enabled IS '启用开关：停用则不出现在管理工作台，维护页仍可管理';
COMMENT ON COLUMN workbench_task_config.sort_order IS '管理工作台展示顺序，小者在前';

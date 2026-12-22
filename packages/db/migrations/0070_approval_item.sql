-- ============================================================================
-- Migration 0070 — 审批与委托规则（M6-10）：审批 / 会签 / 委托事项统一台账 approval_item
-- 背景（2026-12-21 用户定）：全系统审批、会签项散落在各业务模块（报价分级 / 风控闸门变更 /
--   境外规则变更 / 草稿审定 / 询盘改判 / 背调复核 / 升级链 / 回收确认 / 成交确认 / 财务·产品·
--   技术法务·PIA 会签…），无统一台账可见；且「所有审批、会签项人员均可委托，不写死」。
--   本表把「哪些事项要审批/会签」与「某事项谁委托给谁代行」收进同一张定义层台账：
--   · kind=approval/countersign 行 = 审批·会签事项（内置行由本迁移灌入，手工行由页面添加）；
--   · kind=delegation 行 = 挂在任一事项上的一次委托（锚定 target_item_id，含委托人/受托人/原因/有效期）；
--   · 审批行的「委托状态」由生效中的 delegation 行派生（无委托显示「—」），不落冗余列。
-- 与 M6-06 事件委托（event_delegation）的分工：M6-06 登记的是发送门禁 / 成交确认兜底两条
--   **执行链直接消费**的授权（matter 值域写死、联动写回）；本页是**全量事项台账**（事项不写死、
--   任何人可为任何事项挂委托），供全员查阅「谁有权审、谁被委托」。两边互不替代。
-- 纪律：新表必须 GRANT icap_app + ENABLE RLS + org_isolation，否则 appPool 查询 500；
--       读端点登录态即可读（全部人员可见），写端点挂既有 rule:edit（部门经理及以上 + 治理层/系统管理员），
--       不新增能力点；写操作留 agent_audit_event。
-- 运行身份：属主。幂等（IF NOT EXISTS / DROP+ADD CONSTRAINT / NOT EXISTS 守卫）。
-- ============================================================================

-- 1) 新表 approval_item ------------------------------------------------------
CREATE TABLE IF NOT EXISTS approval_item (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         int          NOT NULL DEFAULT 1,
  kind           varchar(16)  NOT NULL,
  name           varchar(128) NOT NULL,
  trigger_desc   text,
  chain_desc     text,
  exec_note      varchar(255),
  target_item_id bigint,
  delegator_id   bigint,
  delegatee_id   bigint,
  reason         text,
  until_at       timestamptz,
  enabled        boolean      NOT NULL DEFAULT true,
  builtin        boolean      NOT NULL DEFAULT false,
  note           text,
  created_by     bigint,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT chk_ai_kind CHECK (kind IN ('approval','countersign','delegation')),
  -- 委托行四要素齐全：锚定事项 + 委托人 + 受托人 + 原因，且不得自委托（口径与 event_delegation 一致）
  CONSTRAINT chk_ai_deleg CHECK (kind <> 'delegation' OR
    (target_item_id IS NOT NULL AND delegator_id IS NOT NULL AND delegatee_id IS NOT NULL
     AND COALESCE(trim(reason), '') <> '' AND delegatee_id <> delegator_id)),
  -- 非委托行不得携带委托字段（避免「半吊子委托」语义）
  CONSTRAINT chk_ai_plain CHECK (kind = 'delegation' OR
    (target_item_id IS NULL AND delegator_id IS NULL AND delegatee_id IS NULL AND reason IS NULL AND until_at IS NULL))
);

-- 同类事项名唯一（软删行不占名）
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_name ON approval_item (org_id, kind, name) WHERE deleted_at IS NULL;
-- 同一事项 + 委托人 + 受托人只允许一条启用中的委托（停用行可重登，历史留痕）
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_deleg ON approval_item (org_id, target_item_id, delegator_id, delegatee_id)
  WHERE deleted_at IS NULL AND kind = 'delegation' AND enabled;
CREATE INDEX IF NOT EXISTS idx_ai_list ON approval_item (org_id, kind, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ai_deleg_target ON approval_item (org_id, target_item_id) WHERE deleted_at IS NULL AND kind = 'delegation';
CREATE TRIGGER trg_ai_updated BEFORE UPDATE ON approval_item
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON approval_item TO icap_app';
  EXECUTE 'ALTER TABLE approval_item ENABLE ROW LEVEL SECURITY';
  DROP POLICY IF EXISTS org_isolation ON approval_item;
  CREATE POLICY org_isolation ON approval_item USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());
END $$;

-- 2) 表/列注释（与 @icap/domain approval 模块、前端 M6-10 页口径同源）---------
COMMENT ON TABLE approval_item IS
  '审批与委托事项台账（M6-10）：一行＝一个审批/会签事项，或某事项上一次「委托人 → 受托人」委托；全员可查，部门经理及以上可维护；审批行委托状态由生效委托行派生（无委托显示「—」）';
COMMENT ON COLUMN approval_item.id IS '主键（IDENTITY 自增）';
COMMENT ON COLUMN approval_item.org_id IS '组织编号（RLS org_isolation 依据，一期固定为 1）';
COMMENT ON COLUMN approval_item.kind IS '行类型：approval 审批事项 / countersign 会签事项 / delegation 委托登记（DB CHECK 限定，扩展须同步 domain 与前端值域中文）';
COMMENT ON COLUMN approval_item.name IS '事项名称（同一类型内唯一；委托行由服务端按被锚定事项自动命名，不可手填）';
COMMENT ON COLUMN approval_item.trigger_desc IS '触发场景（什么时候会走到这条审批/会签；委托行留空，列表以委托原因代显）';
COMMENT ON COLUMN approval_item.chain_desc IS '审批·会签口径（谁审、几级、禁自审等；委托行为「委托人 → 受托人」代行文本）';
COMMENT ON COLUMN approval_item.exec_note IS '执行入口（该事项在哪个页面被消费执行；M6 只登记定义，执行不回本页）';
COMMENT ON COLUMN approval_item.target_item_id IS '委托锚定的事项行 id（kind=delegation 必填，须指向未删除的 approval/countersign 行；不设物理外键，服务层校验）';
COMMENT ON COLUMN approval_item.delegator_id IS '委托人 icap_user(id)：把本应由自己审批/会签的动作交出去的人（仅委托行）';
COMMENT ON COLUMN approval_item.delegatee_id IS '受托人 icap_user(id)：被指定代行的人；DB CHECK 强制 ≠ 委托人（避免自委托绕过硬拦）';
COMMENT ON COLUMN approval_item.reason IS '委托原因（休假交接 / 协作代跟等，委托行必填留痕；非委托行恒为 NULL）';
COMMENT ON COLUMN approval_item.until_at IS '委托有效期至（仅委托行）；NULL＝长期有效（慎用），过期行不再视为生效但保留供对账';
COMMENT ON COLUMN approval_item.enabled IS '启用开关：审批/会签行＝事项是否在用；委托行＝委托是否未撤销（取消勾选即撤销委托，行仍可查）';
COMMENT ON COLUMN approval_item.builtin IS '是否系统内置：true＝本迁移随扫描灌入的既成审批/会签事项（对应真实代码链路，可补充说明与停用，不可删除）；false＝页面手工添加';
COMMENT ON COLUMN approval_item.note IS '备注（补充口径、限制说明，可空）';
COMMENT ON COLUMN approval_item.created_by IS '登记人 icap_user(id)（内置行为 NULL）';
COMMENT ON COLUMN approval_item.created_at IS '登记时间';
COMMENT ON COLUMN approval_item.updated_at IS '最后修改时间（trg_ai_updated 自动维护，列表按此倒序）';
COMMENT ON COLUMN approval_item.deleted_at IS '软删时间（列表查询惯例 deleted_at IS NULL；撤销委托走 enabled=false，不写本列）';

-- 3) 内置事项种子（2026-12-21 全系统扫描结论；builtin=true，幂等按 类型+名称 防重）
INSERT INTO approval_item (org_id, kind, name, trigger_desc, chain_desc, exec_note, builtin)
SELECT * FROM (VALUES
  (1, 'approval', '报价分级审批',
   '提交报价单时按折扣率 / 金额 / 付款风险 / 含税条款定档',
   '折扣≤5% 自决留痕；5~10% 销售主管；>10% 或 ≥USD5万 或 高/极高付款风险 经理+总经理；DDP/DAP/DPU 升一档；非自决档禁自确认、须严格上级',
   'M3-05 报价（审批链在报价单上流转执行）', true),
  (1, 'approval', '风控闸门阈值变更审批',
   '修改任一风控闸门阈值（折扣 / 大额 / 付款风险等）时',
   '提交变更申请 → 他人审批（不得自审，总经理/老板/系统管理员）→ 通过后自动跑测试集，全绿才生效',
   'M6-08 风控设置', true),
  (1, 'approval', '境外审核规则变更审批',
   '修改境外 A/B Agent 审核规则默认值时',
   '申请人 ≠ 审核人（rule:approve：总经理/老板/系统管理员），审核后再进会签；合规强制项不可关闭',
   'M6-09 境外审核规则', true),
  (1, 'approval', '首响/跟进草稿人工审定',
   'AI 生成首响或跟进草稿后、发送之前',
   '首响草稿 100% 人工审定才可发送；承诺类（价格/交期/认证）强制主管及以上审定，销售专员不得自批',
   'M1-02 销售工作台 / M3-05 跟单（draft_review 队列）', true),
  (1, 'approval', '有效询盘审核改判',
   'Agent 低置信分级、要素缺失、废单申诉、非目标国转人工时',
   '人工改判（放行/废单）由有权限者审定；拿不准可提交上级审核（escalate 链）',
   'M2-01 有效询盘 / M2-02 采集台账（三道关队列）', true),
  (1, 'approval', '背调结论复核',
   '背调报告出具后、线索转「可开发」前',
   '归属销售确认；有异议提交上级复核（diligence_review 队列 + 升级链）',
   'M3-04 背调', true),
  (1, 'approval', '提交上级升级审批',
   '一线岗/主管对越权事项点「提交上级」时',
   'escalate_leader 交直属上级审批；仍拿不准 escalate_admin 交系统管理员；已在链顶不再上送',
   'M1 三视角工作台（升级待办队列）', true),
  (1, 'approval', '公海回收确认',
   '私海任务超时即将释放回公海、或回收申诉时',
   '归属人或上级人工确认（recycle_confirm 队列），确认前不释放',
   'M3-06 分派与公海', true),
  (1, 'approval', '成交确认（赢单拍定）',
   '商机赢单、凭证齐备待拍定时',
   '须本人或 M6-06 登记的受托确认人拍定；层级顶端无上级者预先指定受托人',
   'M3-07 赢单', true),
  (1, 'approval', '越归属发件例外审批',
   '收件客户归属 ≠ 发件人、需越归属发送时',
   '由主管及以上在事件委托（M6-06）登记发件授权，门禁按有效期硬拦；撤销即恢复拦截',
   'M6-06 事件委托 / M3-05 跟单发送', true),
  (1, 'countersign', '财务会签',
   '每张报价单进入待审时（所有报价必签）',
   '财务职能会签人核价 / 退税 / 关税口径，只有否决与放行权；会签人由 M9-11 指派（系统内 / 外部双模式）',
   'M3-05 报价（countersign 队列）', true),
  (1, 'countersign', '产品会签',
   '非标（定制）产品报价时，在财务之外加签',
   '产品职能会签人评估设计方案与核算成本；会签人由 M9-11 指派',
   'M3-05 报价（countersign 队列）', true),
  (1, 'countersign', '技术法务会签',
   '税则校验命中禁运 / 管制项（block_manual）时',
   '技术 + 法务人工联判，判不过即拦截，不静默放行',
   'M3-05 报价（税则校验结论卡）', true),
  (1, 'countersign', 'PIA 联签（跨境上线门禁）',
   '真实客户数据需跨境摆渡之前',
   '三要素齐备才放行：PIA 已签署 + 出境路径已确认 + 法定路径三选一；未齐备一律拒绝真实数据出境',
   'M9 合规门禁 / 跨境摆渡（ferry 硬拦）', true),
  (1, 'countersign', '境外规则变更会签',
   '境外审核规则变更通过审核后',
   '第三人会签（申请人 ≠ 审核人 ≠ 会签人），全通过才生效',
   'M6-09 境外审核规则（变更列表）', true)
) AS seed(org_id, kind, name, trigger_desc, chain_desc, exec_note, builtin)
WHERE NOT EXISTS (
  SELECT 1 FROM approval_item a
   WHERE a.org_id = seed.org_id AND a.kind = seed.kind AND a.name = seed.name AND a.deleted_at IS NULL
);

DO $$
BEGIN
  RAISE NOTICE '0070: approval_item 内置事项 % 行（approval % / countersign %）',
    (SELECT count(*) FROM approval_item WHERE builtin),
    (SELECT count(*) FROM approval_item WHERE kind = 'approval'),
    (SELECT count(*) FROM approval_item WHERE kind = 'countersign');
END $$;

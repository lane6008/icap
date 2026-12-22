-- ============================================================================
-- Migration 0073 — M3-07「PI修改」/ M3-01「赢单」跳转 PI 制作表单 + M6-10 新增「PI会签」执行点
-- 口径（用户 2026-12-22 定）：
--   · Agent 出 PI 初稿（优先取最近报价要素，其次询盘要素），归属人审核修改后保存草稿或提交会签；
--   · PI 结构化草稿/会签与 won_pi_record（签署件上传归档）分离：草稿/会签通过都不直接点亮赢单门禁
--     「合同/PI 已归档」，该门禁仍以签署件上传归档为准（单一事实源不变）；
--   · 会签是否触发、触发门槛与职能、停用跳过、委托代行全部实时读 M6-10 approval_item「PI会签」行
--     （enforcer_key = pi.countersign，非合规强制行，可停用/改动作/设委托）。
-- 运行身份：属主。幂等（IF NOT EXISTS / NOT EXISTS 守卫）。
-- ============================================================================

-- 1) PI 单据表（一条询盘一条当前 PI 单，重提递增 version） ---------------------
CREATE TABLE IF NOT EXISTS pi_record (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  inquiry_id       bigint       NOT NULL REFERENCES inquiry(id),
  version          int          NOT NULL DEFAULT 1,
  status           varchar(24)  NOT NULL DEFAULT 'draft',
  pi_no            varchar(64)  NOT NULL,
  pi_date          date,
  seller_name      varchar(255),
  buyer_name       varchar(255),
  buyer_address    text,
  product_name     varchar(255),
  model_spec       text,
  quantity         numeric(14,2),
  unit             varchar(16),
  unit_price       numeric(14,4),
  currency         varchar(8),
  total_amount     numeric(16,2),
  incoterm         varchar(16),
  port_loading     varchar(128),
  port_destination varchar(128),
  payment_term     text,
  lead_time        varchar(128),
  validity_days    int,
  packing          text,
  remark           text,
  agent_notes      jsonb,
  owner_user_id    bigint,
  submitted_by     bigint,
  submitted_at     timestamptz,
  approved_at      timestamptz,
  reject_reason    text,
  cs_skipped_reason text,
  created_by       bigint,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT chk_pi_record_status CHECK (status IN ('draft','pending_countersign','approved','rejected')),
  CONSTRAINT chk_pi_record_qty CHECK (quantity IS NULL OR quantity >= 0),
  CONSTRAINT chk_pi_record_price CHECK (unit_price IS NULL OR unit_price >= 0),
  CONSTRAINT chk_pi_record_days CHECK (validity_days IS NULL OR validity_days >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pi_record_inquiry ON pi_record (org_id, inquiry_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pi_record_status ON pi_record (org_id, status, updated_at DESC) WHERE deleted_at IS NULL;
DROP TRIGGER IF EXISTS trg_pi_record_updated ON pi_record;
CREATE TRIGGER trg_pi_record_updated BEFORE UPDATE ON pi_record
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE pi_record IS 'PI（形式发票）制作单（M3-07 PI修改 / M3-01 赢单跳转）：Agent 初稿→归属人审核保存草稿或提交会签；与 won_pi_record 签署件归档分离，不直接点亮赢单「合同/PI 已归档」门禁';
COMMENT ON COLUMN pi_record.id IS '主键（IDENTITY 自增）';
COMMENT ON COLUMN pi_record.org_id IS '组织编号（RLS org_isolation 依据，一期固定为 1）';
COMMENT ON COLUMN pi_record.inquiry_id IS '所属询盘编号 inquiry(id)，一条询盘一条当前 PI 单（部分唯一索引 uq_pi_record_inquiry）';
COMMENT ON COLUMN pi_record.version IS 'PI 提交会签版本号：每次提交会签递增（草稿保存不变），供审计追溯';
COMMENT ON COLUMN pi_record.status IS 'PI 状态：draft 草稿 / pending_countersign 待会签 / approved 会签通过（含免会签直接生效） / rejected 已否决';
COMMENT ON COLUMN pi_record.pi_no IS 'PI 编号（Agent 预生成 PI-YYYYMMDD-XXXX，归属人可改）';
COMMENT ON COLUMN pi_record.pi_date IS 'PI 开票日期（YYYY-MM-DD）';
COMMENT ON COLUMN pi_record.seller_name IS '卖方名称（签约出口主体，归属人核对填写）';
COMMENT ON COLUMN pi_record.buyer_name IS '买方公司名称（默认取客户档案 company_name）';
COMMENT ON COLUMN pi_record.buyer_address IS '买方地址';
COMMENT ON COLUMN pi_record.product_name IS '品名';
COMMENT ON COLUMN pi_record.model_spec IS '型号规格';
COMMENT ON COLUMN pi_record.quantity IS '数量';
COMMENT ON COLUMN pi_record.unit IS '计量单位（pcs/set/carton/kg/ton）';
COMMENT ON COLUMN pi_record.unit_price IS 'PI 单价（取报价单价或归属人核定值，绝不预填客户目标价）';
COMMENT ON COLUMN pi_record.currency IS '币种（USD/EUR/CNY/GBP）';
COMMENT ON COLUMN pi_record.total_amount IS 'PI 总金额（缺省按数量×单价自动计算）';
COMMENT ON COLUMN pi_record.incoterm IS '贸易术语（Incoterms，如 FOB/CIF/EXW/FCA/DAP/DDP/CFR）';
COMMENT ON COLUMN pi_record.port_loading IS '装运港';
COMMENT ON COLUMN pi_record.port_destination IS '目的港 / 交货地点';
COMMENT ON COLUMN pi_record.payment_term IS '付款条件';
COMMENT ON COLUMN pi_record.lead_time IS '交期';
COMMENT ON COLUMN pi_record.validity_days IS 'PI 有效期（天）';
COMMENT ON COLUMN pi_record.packing IS '包装方式';
COMMENT ON COLUMN pi_record.remark IS '备注（含银行信息、唛头等补充说明）';
COMMENT ON COLUMN pi_record.agent_notes IS 'Agent 初稿生成说明与来源提示（jsonb 字符串数组快照）';
COMMENT ON COLUMN pi_record.owner_user_id IS '该询盘归属人对应的 icap_user(id)（保存/提交时快照）';
COMMENT ON COLUMN pi_record.submitted_by IS '最近一次提交会签人 icap_user(id)';
COMMENT ON COLUMN pi_record.submitted_at IS '最近一次提交会签时间';
COMMENT ON COLUMN pi_record.approved_at IS 'PI 会签通过（或直接生效）时间';
COMMENT ON COLUMN pi_record.reject_reason IS 'PI 会签否决理由（rejected 时记录）';
COMMENT ON COLUMN pi_record.cs_skipped_reason IS 'M6-10「PI会签」跳过会签原因留痕（停用/动作改为自决或跳过/未达起签金额下限）；正常会签为 NULL';
COMMENT ON COLUMN pi_record.created_by IS '首次创建人 icap_user(id)';
COMMENT ON COLUMN pi_record.created_at IS '创建时间';
COMMENT ON COLUMN pi_record.updated_at IS '最后修改时间（trg_pi_record_updated 自动维护）';
COMMENT ON COLUMN pi_record.deleted_at IS '软删时间（惯例查询 deleted_at IS NULL）';

-- 2) PI 会签节点表（当前一单一职能节点；同一 PI 至多一条待决节点） --------------
CREATE TABLE IF NOT EXISTS pi_countersign_node (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  pi_id            bigint       NOT NULL REFERENCES pi_record(id),
  seq              int          NOT NULL DEFAULT 1,
  signer_function  varchar(12)  NOT NULL,
  assignee_user_id bigint,
  external_signee  jsonb,
  status           varchar(12)  NOT NULL DEFAULT 'pending',
  decided_by       bigint,
  decided_at       timestamptz,
  reason           text,
  escalated        boolean      NOT NULL DEFAULT false,
  sla_deadline     timestamptz,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_pi_cs_node_fn CHECK (signer_function IN ('finance','product')),
  CONSTRAINT chk_pi_cs_node_status CHECK (status IN ('pending','approved','rejected','cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pi_cs_node_pending ON pi_countersign_node (org_id, pi_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_pi_cs_node_assignee ON pi_countersign_node (org_id, assignee_user_id, status) WHERE status = 'pending';
DROP TRIGGER IF EXISTS trg_pi_cs_node_updated ON pi_countersign_node;
CREATE TRIGGER trg_pi_cs_node_updated BEFORE UPDATE ON pi_countersign_node
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE pi_countersign_node IS 'PI 会签节点表：每次 PI 提交会签按 M6-10「PI会签」触发条件生成一条待决节点；决定纪律（仅被指人/受托人/治理层兜底、否决必填理由）与报价会签一致';
COMMENT ON COLUMN pi_countersign_node.id IS '主键（IDENTITY 自增）';
COMMENT ON COLUMN pi_countersign_node.org_id IS '组织编号（RLS org_isolation 依据，一期固定为 1）';
COMMENT ON COLUMN pi_countersign_node.pi_id IS '所属 PI 单据 pi_record(id)';
COMMENT ON COLUMN pi_countersign_node.seq IS '节点序号（同一 PI 内自增，便于追溯历次提交轮次）';
COMMENT ON COLUMN pi_countersign_node.signer_function IS '会签职能：finance 财务 / product 产品（由 M6-10 PI会签 when.signerFunction 决定）';
COMMENT ON COLUMN pi_countersign_node.assignee_user_id IS '被指会签人 icap_user(id)（系统内账号；系统外会签为 NULL）';
COMMENT ON COLUMN pi_countersign_node.external_signee IS '系统外会签人快照（jsonb：{department, name, feishuAccount}）；非空时结论仅治理层/系统管理员依飞书回复代录';
COMMENT ON COLUMN pi_countersign_node.status IS '节点状态：pending 待决 / approved 放行 / rejected 否决 / cancelled 已取消（重提或作废清理）';
COMMENT ON COLUMN pi_countersign_node.decided_by IS '实际处理人 icap_user(id)（受托代行时记真实受托人）';
COMMENT ON COLUMN pi_countersign_node.decided_at IS '处理时间';
COMMENT ON COLUMN pi_countersign_node.reason IS '处理理由 / 节点说明（否决必填；受托代行附「受委托代行」标记）';
COMMENT ON COLUMN pi_countersign_node.escalated IS '是否因指定会签人缺失而沿升级链（sales_manager→gm→owner）指派';
COMMENT ON COLUMN pi_countersign_node.sla_deadline IS '会签处理时限（按工作日历计算，默认 8 工作小时）';
COMMENT ON COLUMN pi_countersign_node.created_at IS '创建时间';
COMMENT ON COLUMN pi_countersign_node.updated_at IS '最后修改时间（trg_pi_cs_node_updated 自动维护）';

-- 3) 授权 + RLS ---------------------------------------------------------------
DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON pi_record TO icap_app';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON pi_countersign_node TO icap_app';
  EXECUTE 'ALTER TABLE pi_record ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE pi_countersign_node ENABLE ROW LEVEL SECURITY';
  DROP POLICY IF EXISTS org_isolation ON pi_record;
  DROP POLICY IF EXISTS org_isolation ON pi_countersign_node;
  EXECUTE 'CREATE POLICY org_isolation ON pi_record USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())';
  EXECUTE 'CREATE POLICY org_isolation ON pi_countersign_node USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())';
END $$;

-- 4) M6-10 新增内置执行点行「PI会签」（kind=countersign，mandatory=false 可停用/委托） ----
INSERT INTO approval_item (org_id, kind, name, trigger_desc, chain_desc, exec_note, enabled, builtin, note, enforcer_key, rules, mandatory)
SELECT 1, 'countersign', 'PI会签',
       '归属人在 M3-07「PI修改」或从 M3-01 点「赢单」跳转提交 PI 制作表单审核时触发',
       '按触发条件指派财务/产品会签人（quotation_signer 指定，缺人升级 sales_manager→gm→owner）；本事项支持委托代行',
       'M3-07 赢单（行内 PI修改）',
       true, true,
       'Agent 出 PI 初稿 → 归属人审核提交 → 按本行 PI会签 规则会签；停用本行或执行动作改为自决/跳过＝免会签直接生效并告警留痕',
       'pi.countersign',
       jsonb_build_object('when', jsonb_build_object('signerFunction', 'finance', 'minAmountUsd', 0), 'then', 'require_countersign'),
       false
WHERE NOT EXISTS (
  SELECT 1 FROM approval_item
   WHERE org_id = 1 AND deleted_at IS NULL
     AND (enforcer_key = 'pi.countersign' OR (kind = 'countersign' AND name = 'PI会签'))
);

COMMENT ON COLUMN approval_item.enforcer_key IS '执行点关联键（唯一定义入口的机器锚点：quotation.tier / send.override / won.confirm / pi.countersign 等 16 个内置值，见 domain/approval/registry；页面不可填改）';

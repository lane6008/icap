-- ============================================================================
-- Migration 0014 — 报价单 + 审批流（成本链 + 职能会签）（WP-13 / M3-03-01/03/06/07）
-- quotation：结构化报价单（要素 jsonb + 版本链 supersedes 不覆盖已批准 + 内部成本快照脱敏
--   + pending_pricing 待核价禁数字 + tariff_check 税则校验结论 + knowledge_refs 已验证税则/退税率引用）。
-- approval_node：审批流节点（业务上级 supervisor / 职能会签 countersign，duty_tag 派单，审批 SLA 走工作日历）。
-- 自决=免提审但生成已批记录（approver=self）；非自决须严格上级。consent_record 复用 0013。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 报价单 ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quotation (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  inquiry_id       bigint       REFERENCES inquiry(id),
  customer_id      bigint       REFERENCES customer(id),
  version          int          NOT NULL DEFAULT 1,          -- 版本链（新版本不覆盖已批准）
  supersedes_id    bigint       REFERENCES quotation(id),    -- 指向被取代的上一版本
  status           varchar(16)  NOT NULL DEFAULT 'draft',    -- draft/pending_review/approved/rejected/voided
  approval_tier    varchar(12)  NOT NULL DEFAULT 'self',     -- self/supervisor/manager_gm（多档取最严）
  elements         jsonb        NOT NULL DEFAULT '{}',       -- 对外要素（品名/型号/HS/规格/数量/单价/币种/Incoterms+place/付款/交期/有效期/MOQ/箱规/认证）
  currency         varchar(8)   NOT NULL DEFAULT 'USD',
  amount_usd       numeric(14,2),                            -- 报价总额（USD，用于档位阈值）
  discount_rate    numeric(6,4),                             -- 折扣率（0–1）
  payment_risk     varchar(12),                              -- 对齐 diligence：low/low_medium/medium/high/extreme
  incoterm         varchar(8),
  tax_inclusive    boolean      NOT NULL DEFAULT false,      -- DDP/DAP/DPU 含目的国税费
  dest_country     varchar(2),
  hs_code          varchar(16),
  cost_snapshot    jsonb        NOT NULL DEFAULT '{}',       -- 内部成本链（缺项仅存 pending 标记，不出数字；按 scope 脱敏）
  pending_pricing  boolean      NOT NULL DEFAULT false,      -- 待核价（缺成本项 → 禁数字）
  tariff_check     jsonb        NOT NULL DEFAULT '{}',       -- 反倾销/关税校验（verdict/reason/countersign/disclaimer）
  knowledge_refs   jsonb        NOT NULL DEFAULT '[]',       -- 引用的 M7 已验证税则/退税率条目 [{id,version,tier}]
  validity_days    int,
  expires_at       timestamptz,
  sendable         boolean      NOT NULL DEFAULT false,      -- 批准后 + 校验通过方可对外
  created_by       bigint,
  created_agent    varchar(64),
  submitter_id     bigint,                                   -- 提审人
  approved_by      bigint,                                   -- 批准人（自决=本人）
  approved_at      timestamptz,
  reject_reason    text,
  void_reason      text,
  trace_id         uuid,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT chk_quot_status CHECK (status IN ('draft','pending_review','approved','rejected','voided')),
  CONSTRAINT chk_quot_tier CHECK (approval_tier IN ('self','supervisor','manager_gm')),
  CONSTRAINT chk_quot_incoterm CHECK (incoterm IS NULL OR incoterm IN
    ('EXW','FCA','FAS','FOB','CFR','CIF','CPT','CIP','DPU','DAP','DDP')),
  -- 已批准须有批准人（自决亦生成已批记录，杜绝空批）
  CONSTRAINT chk_quot_approved CHECK (status <> 'approved' OR approved_by IS NOT NULL),
  CONSTRAINT chk_quot_version CHECK (version >= 1)
);
CREATE INDEX IF NOT EXISTS idx_quot_inquiry ON quotation (org_id, inquiry_id, version DESC) WHERE inquiry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quot_customer ON quotation (org_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quot_pending ON quotation (org_id, status, created_at) WHERE status = 'pending_review' AND deleted_at IS NULL;
-- 同一 supersedes 链内版本唯一（链根 supersedes_id 为空允许多条独立报价）
CREATE UNIQUE INDEX IF NOT EXISTS uq_quot_version ON quotation (org_id, supersedes_id, version) WHERE deleted_at IS NULL AND supersedes_id IS NOT NULL;
CREATE TRIGGER trg_quot_updated BEFORE UPDATE ON quotation
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 审批流节点（业务上级 supervisor + 职能会签 countersign）------------------
CREATE TABLE IF NOT EXISTS approval_node (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id             int          NOT NULL DEFAULT 1,
  quotation_id       bigint       NOT NULL REFERENCES quotation(id),
  node_kind          varchar(12)  NOT NULL,                  -- supervisor/countersign
  seq                int          NOT NULL DEFAULT 1,        -- 节点顺序
  duty_tag           varchar(8),                             -- countersign 时 finance/legal/tech；supervisor 为 NULL
  assignee_person_id bigint,                                 -- duty_tag 派单命中或升级目标
  required_role      varchar(32),                            -- supervisor 节点要求的上级角色（sales_supervisor/sales_manager/gm/owner）
  status             varchar(12)  NOT NULL DEFAULT 'pending',-- pending/approved/rejected
  decided_by         bigint,
  decided_at         timestamptz,
  reason             text,                                    -- 审批意见/驳回理由/改判留痕
  escalated          boolean      NOT NULL DEFAULT false,     -- 缺职能会签人自动升级
  escalate_to        varchar(16),                            -- sales_manager/gm/owner
  sla_deadline       timestamptz,                            -- 审批 SLA 截止（工作日历计算）
  created_at         timestamptz  NOT NULL DEFAULT now(),
  updated_at         timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_node_kind CHECK (node_kind IN ('supervisor','countersign')),
  CONSTRAINT chk_node_status CHECK (status IN ('pending','approved','rejected')),
  -- countersign 必须带合法 duty_tag；supervisor 不得带 duty_tag
  CONSTRAINT chk_node_duty CHECK (
    (node_kind = 'countersign' AND duty_tag IN ('finance','legal','tech'))
    OR (node_kind = 'supervisor' AND duty_tag IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_node_quot ON approval_node (org_id, quotation_id, seq);
CREATE INDEX IF NOT EXISTS idx_node_pending ON approval_node (org_id, status, sla_deadline) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS uq_node_seq ON approval_node (org_id, quotation_id, seq);
CREATE TRIGGER trg_node_updated BEFORE UPDATE ON approval_node
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quotation','approval_node'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- ============================================================================
-- 能力种子（报价创建/查看/提审/审批 + 会签决定）
-- 档位分级（自决/主管/经理+gm）由服务层 approverValid + 闭包校验，非 capability scope 单独区分。
-- 成本/退税口径脱敏由服务层按 scope 处理（财务会签方见全成本链）。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_rep',        'quotation:create',   'allow', 'self'),
  (1, 'sales_rep',        'quotation:view',     'allow', 'self'),
  (1, 'sales_rep',        'quotation:submit',   'allow', 'self'),
  (1, 'sales_supervisor', 'quotation:create',   'allow', 'team'),
  (1, 'sales_supervisor', 'quotation:view',     'allow', 'team'),
  (1, 'sales_supervisor', 'quotation:submit',   'allow', 'team'),
  (1, 'sales_supervisor', 'quotation:approve',  'allow', 'team'),   -- 一级（主管）
  (1, 'sales_manager',    'quotation:view',     'allow', 'department'),
  (1, 'sales_manager',    'quotation:submit',   'allow', 'department'),
  (1, 'sales_manager',    'quotation:approve',  'allow', 'department'), -- 二级（经理）
  (1, 'gm',               'quotation:view',     'allow', 'company'),
  (1, 'gm',               'quotation:approve',  'allow', 'company'), -- 终审
  (1, 'owner',            'quotation:view',     'allow', 'company'),
  (1, 'owner',            'quotation:approve',  'allow', 'company'), -- 重大
  (1, 'system_admin',     'quotation:view',     'allow', 'company'),
  -- 职能会签（duty_tag 派单，只有否决/放行权；能力仅入口，实际处理人由 approval_node 指派）
  (1, 'sales_supervisor', 'countersign:decide', 'allow', 'team'),
  (1, 'sales_manager',    'countersign:decide', 'allow', 'department'),
  (1, 'gm',               'countersign:decide', 'allow', 'company'),
  (1, 'owner',            'countersign:decide', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ============================================================================
-- Migration 0041 — 境外（新加坡）Agent 审核规则 + SG 落库 + 判定留痕 + 规则变更会签
-- 用户定稿口径（2026-12-14）：
--   A 询盘：SG 按数据源采集 → Agent 审核（必须是询盘 / 必须代表公司 / 去掉纯个人身份 /
--           判断不了就整条舍弃）→ 合格者落 OSS + RDS → 全量摆渡回广州过三道关。
--   B 背调：SG 采集 → Agent 剔除 PII 与「不能判定为非 PII 的个人信息」→ 合格者落库 →
--           全量摆渡回广州（原始不落广州）→ 供 Agent 出背调报告（报告落广州保存）。
--   关键：PII 仅指「纯个人身份」；**代表公司的身份信息必须保留**（Agent 要解决的关键）。
--   A/B 规则在 M6 可维护（规则码 sg_agent_review），修改须审核 + 会签后生效。
-- 说明：本迁移只建表与种子，不改既有门禁逻辑；合规强制项由 domain 校验强制（不可被配置关闭）。
--       SG 侧独立部署时 sg_review_staging / agent_review_log 落在 SG 库；当前单库形态与广州同库。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 规则码放开：compliance_rule.code 增加 sg_agent_review ----------------------
ALTER TABLE compliance_rule DROP CONSTRAINT IF EXISTS chk_cr_code;
ALTER TABLE compliance_rule ADD CONSTRAINT chk_cr_code CHECK (code IN
  ('collection_filter','diligence_channel','sg_agent_review'));

COMMENT ON COLUMN compliance_rule.code IS
  '规则码：collection_filter（M6-01 采集过滤）/ diligence_channel（M6-03 分渠道背调）/ sg_agent_review（境外 Agent 审核 A/B 规则）';

-- 2) SG 侧审核落库（询盘 + 背调同表，按 scope 区分）---------------------------
CREATE TABLE IF NOT EXISTS sg_review_staging (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id               int          NOT NULL DEFAULT 1,
  scope                varchar(16)  NOT NULL,                 -- inquiry / diligence
  source_id            bigint,                                -- → collection_source（逻辑引用）
  channel              varchar(32)  NOT NULL,
  external_ref         text,                                  -- 渠道原始 ID（幂等锚之一）
  report_ref           text,                                  -- 背调：广州侧报告/任务号（幂等锚）
  company_name         text         NOT NULL,                 -- 公司名（必须非空）
  domain               text,
  website              text,
  identities           jsonb        NOT NULL DEFAULT '[]'::jsonb, -- 仅代表公司的身份信息
  body                 text,                                  -- 询盘：已剔除纯个人身份的自由文本
  findings             jsonb        NOT NULL DEFAULT '[]'::jsonb, -- 背调：公司级取证结论
  oss_key              text,                                  -- 原始对象在 SG OSS 的键（原文永不出 SG）
  agent_confidence     numeric(5,4) NOT NULL,
  agent_model          varchar(64)  NOT NULL,
  agent_prompt_version varchar(32)  NOT NULL,
  ferry_status         varchar(16)  NOT NULL DEFAULT 'pending', -- pending / pushed / failed
  ferry_error          text,
  trace_id             uuid         NOT NULL,
  created_at           timestamptz  NOT NULL DEFAULT now(),
  updated_at           timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_sg_scope CHECK (scope IN ('inquiry','diligence')),
  CONSTRAINT chk_sg_ferry_status CHECK (ferry_status IN ('pending','pushed','failed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sg_staging_inquiry
  ON sg_review_staging (org_id, channel, external_ref) WHERE scope='inquiry' AND external_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sg_staging_diligence
  ON sg_review_staging (org_id, channel, report_ref) WHERE scope='diligence' AND report_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sg_staging_ferry ON sg_review_staging (org_id, ferry_status, created_at);

COMMENT ON TABLE sg_review_staging IS
  '新加坡前置区 Agent 审核合格的落库记录（询盘/背调）。仅含代表公司的身份信息；纯个人身份已剔除，判不了的按口径舍弃(询盘)/剔除字段(背调)。原始对象留 SG OSS（oss_key），不摆渡。';
COMMENT ON COLUMN sg_review_staging.identities IS
  '仅代表公司的身份信息 [{field,value}]：companyName/domain/website/companyEmail/companyPhone/contactName/socialAccount；纯个人身份字段一律不落库。';

DROP TRIGGER IF EXISTS trg_sg_staging_updated ON sg_review_staging;
CREATE TRIGGER trg_sg_staging_updated BEFORE UPDATE ON sg_review_staging
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3) Agent 判定留痕（仅追加：谁/哪条/为什么保留或舍弃）-------------------------
CREATE TABLE IF NOT EXISTS agent_review_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  scope         varchar(16)  NOT NULL,
  input_hash    varchar(64)  NOT NULL,                 -- 原始输入内容哈希（不存原文）
  accepted      boolean      NOT NULL,
  discard_reason text,
  reasons       jsonb        NOT NULL DEFAULT '[]'::jsonb,
  kept          jsonb        NOT NULL DEFAULT '[]'::jsonb,
  dropped       jsonb        NOT NULL DEFAULT '[]'::jsonb,
  model         varchar(64)  NOT NULL,
  prompt_version varchar(32) NOT NULL,
  confidence    numeric(5,4) NOT NULL,
  trace_id      uuid         NOT NULL,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_arl_scope CHECK (scope IN ('inquiry','diligence'))
);
CREATE INDEX IF NOT EXISTS idx_arl_trace ON agent_review_log (org_id, trace_id);
CREATE INDEX IF NOT EXISTS idx_arl_created ON agent_review_log (org_id, created_at DESC);

COMMENT ON TABLE agent_review_log IS
  '境外 Agent 审核判定留痕（仅追加）：记录每条保留/舍弃的理由、被剔除字段、模型与提示版本、置信度，供合规追溯；不存原文（仅存输入哈希）。';

-- 4) M6 规则变更：审核 + 会签后生效 -----------------------------------------
CREATE TABLE IF NOT EXISTS rule_change_request (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id             int          NOT NULL DEFAULT 1,
  rule_code          varchar(64)  NOT NULL,
  proposed_config    jsonb        NOT NULL,
  reason             text         NOT NULL,
  status             varchar(24)  NOT NULL DEFAULT 'pending_review',
  requested_by       bigint       NOT NULL,              -- → icap_user
  requested_at       timestamptz  NOT NULL DEFAULT now(),
  reviewed_by        bigint,                             -- 审核人（不得与申请人同一人）
  reviewed_at        timestamptz,
  review_note        text,
  countersigned_by   bigint,                             -- 会签人（不得与审核人同一人）
  countersigned_at   timestamptz,
  countersign_note   text,
  applied_version    int,                                -- 生效后的 compliance_rule.version
  created_at         timestamptz  NOT NULL DEFAULT now(),
  updated_at         timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_rcr_status CHECK (status IN ('pending_review','pending_countersign','approved','rejected')),
  CONSTRAINT chk_rcr_distinct_review CHECK (reviewed_by IS NULL OR reviewed_by <> requested_by),
  CONSTRAINT chk_rcr_distinct_countersign CHECK (countersigned_by IS NULL OR (reviewed_by IS NOT NULL AND countersigned_by <> reviewed_by))
);
CREATE INDEX IF NOT EXISTS idx_rcr_pending ON rule_change_request (org_id, status, created_at DESC);

COMMENT ON TABLE rule_change_request IS
  'M6 规则变更申请：申请人 → 审核（不得自审）→ 会签（不得与审核同人）→ 生效写回 compliance_rule。未完成审核+会签的变更不生效。';

DROP TRIGGER IF EXISTS trg_rcr_updated ON rule_change_request;
CREATE TRIGGER trg_rcr_updated BEFORE UPDATE ON rule_change_request
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5) 种子：境外 Agent 审核默认规则（active=true 即上线；强制项由 domain 校验把关）----
INSERT INTO compliance_rule (org_id, code, config, active) VALUES
  (1, 'sg_agent_review',
   '{"requireProductInquiry":true,"requireCompany":true,"dropPersonalIdentity":true,"redactFreeText":true,"uncertainPolicyInquiry":"discard_record","uncertainPolicyDiligence":"drop_field","minConfidence":0.7,"minRedactionConfidence":0.8,"freeEmailDomains":["gmail.com","googlemail.com","yahoo.com","yahoo.co.uk","hotmail.com","outlook.com","live.com","msn.com","aol.com","icloud.com","me.com","proton.me","protonmail.com","qq.com","163.com","126.com","sina.com","foxmail.com","yeah.net"],"companyFields":["companyName","domain","website","companyEmail","companyPhone","contactName","socialAccount"],"personalFields":["personalEmail","personalPhone","personalSocial","idNumber","homeAddress","personalMessenger"]}',
   true)
ON CONFLICT (org_id, code) DO NOTHING;

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sg_review_staging','agent_review_log','rule_change_request'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- ============================================================================
-- 能力种子：规则变更沿用 compliance:manage（system_admin / gm / owner），销售链显式 deny。
-- 境外审核结果回传入口沿用 ferry:callback（worker 面）。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_supervisor', 'compliance:manage', 'deny', 'department')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

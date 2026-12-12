-- ============================================================================
-- Migration 0018 — 规则补齐 + 跨境合规门禁（WP-17 / M6-01/03、PRD 第七章、PIPL/GDPR/PDPA）
-- compliance_gate：单组织一行，存上线门禁三要素（PIA 已出具 / 出境路径已确认 / 法定路径三选一）。
--   默认门禁关闭（未联签）——真实客户数据不得启用跨境链路，仅脱敏样本联调（由 api 层串联 ferry 强制）。
-- compliance_rule：M6-01 采集过滤规则 + M6-03 渠道背调方案，jsonb 配置 + active 生效标志（"上线"）+ 版本。
--   种子即生效（active=true）——规则上线；合规强制项由 domain 校验把关，不可被关闭。
-- 出境字段最小化清单复用 ferry/task（EXPORTABLE_FIELDS）；出境清单入审计复用 ferry.enqueue（0010 agent_audit_event）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 跨境合规门禁（单组织一行）------------------------------------------------
CREATE TABLE IF NOT EXISTS compliance_gate (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id                int          NOT NULL DEFAULT 1,
  pia_approved          boolean      NOT NULL DEFAULT false,   -- PIA 评估报告已出具并签署
  export_path_confirmed boolean      NOT NULL DEFAULT false,   -- 出境法定路径已确认
  lawful_basis          varchar(32),                           -- security_assessment/standard_contract/certification
  review_doc_ref        text,                                  -- 指向版本化合规文档（docs/compliance/…）
  note                  text,
  updated_by            bigint,                                -- 最近变更人 →icap_user（逻辑引用）
  created_at            timestamptz  NOT NULL DEFAULT now(),
  updated_at            timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_cgb_basis CHECK (lawful_basis IS NULL OR lawful_basis IN ('security_assessment','standard_contract','certification'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_compliance_gate_org ON compliance_gate (org_id);
DROP TRIGGER IF EXISTS trg_compliance_gate_updated ON compliance_gate;
CREATE TRIGGER trg_compliance_gate_updated BEFORE UPDATE ON compliance_gate
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 默认门禁关闭（未联签）；PIA 与出境路径未确认 → 真实数据禁用。
INSERT INTO compliance_gate (org_id, pia_approved, export_path_confirmed, lawful_basis)
  VALUES (1, false, false, NULL)
ON CONFLICT (org_id) DO NOTHING;

-- 2) 规则上线（M6-01 采集过滤 / M6-03 渠道背调），jsonb + active + 版本 --------
CREATE TABLE IF NOT EXISTS compliance_rule (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int          NOT NULL DEFAULT 1,
  code       varchar(64)  NOT NULL,                           -- collection_filter / diligence_channel
  config     jsonb        NOT NULL,
  active     boolean      NOT NULL DEFAULT false,             -- 生效标志（true=上线）
  version    int          NOT NULL DEFAULT 1,
  updated_by bigint,
  created_at timestamptz  NOT NULL DEFAULT now(),
  updated_at timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT uq_compliance_rule UNIQUE (org_id, code),
  CONSTRAINT chk_cr_code CHECK (code IN ('collection_filter','diligence_channel'))
);
DROP TRIGGER IF EXISTS trg_compliance_rule_updated ON compliance_rule;
CREATE TRIGGER trg_compliance_rule_updated BEFORE UPDATE ON compliance_rule
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 种子：采集过滤规则（合规强制项恒真）
INSERT INTO compliance_rule (org_id, code, config, active) VALUES
  (1, 'collection_filter',
   '{"noise":0.6,"priceHunting":0.6,"freightForwarder":0.6,"phishing":0.7,"maxRateRps":5,"authorizedAccountsOnly":true,"honorPlatformTerms":true,"dataMinimization":true,"targetCountries":["DE","PT","ES","FR","IT","RU","KR","JP","SA","TH","VN","TR","NL","ID","IL","IN"],"excludedCountries":[]}',
   true)
ON CONFLICT (org_id, code) DO NOTHING;

-- 种子：分渠道背调方案映射（渠道→快调/深调 + 数据源组合 + 红线清单）
INSERT INTO compliance_rule (org_id, code, config, active) VALUES
  (1, 'diligence_channel',
   '{"alibaba":{"plan":"quick","dataSources":["platform_buyer_profile","website_verify"],"redlineList":"sanction_basic"},"mic":{"plan":"quick","dataSources":["platform_buyer_profile","website_verify"],"redlineList":"sanction_basic"},"email":{"plan":"quick","dataSources":["domain_registry","business_registration","age_check"],"redlineList":"sanction_basic"},"website":{"plan":"quick","dataSources":["domain_registry","business_registration"],"redlineList":"sanction_basic"},"facebook":{"plan":"deep","dataSources":["public_profile_render","third_party_enrich"],"redlineList":"sanction_full"},"instagram":{"plan":"deep","dataSources":["public_profile_render","third_party_enrich"],"redlineList":"sanction_full"},"linkedin":{"plan":"deep","dataSources":["public_profile_render","third_party_enrich"],"redlineList":"sanction_full"},"whatsapp":{"plan":"deep","dataSources":["phone_carrier","business_registration"],"redlineList":"sanction_full"},"card":{"plan":"quick","dataSources":["domain_registry","business_registration"],"redlineList":"sanction_basic"}}',
   true)
ON CONFLICT (org_id, code) DO NOTHING;

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['compliance_gate','compliance_rule'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- ============================================================================
-- 能力种子
--   compliance:manage：跨境门禁联签/规则上线（system_admin + 治理层 gm/owner）；销售链显式 deny（不得自开跨境门禁）。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'system_admin', 'compliance:manage', 'allow', 'company'),
  (1, 'gm',           'compliance:manage', 'allow', 'company'),
  (1, 'owner',        'compliance:manage', 'allow', 'company'),
  (1, 'sales_rep',    'compliance:manage', 'deny',  'self'),
  (1, 'sales_manager','compliance:manage', 'deny',  'department')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ============================================================================
-- Migration 0012 — 知识库最小集（WP-12A / M7-01/02/03/04）
-- knowledge_entry：唯一知识主数据（多语言/结构化字段/字段级来源·时间戳/附件/证据三级/
--   有效期/版本链不覆盖）；DB CHECK 保证"无验证人不得 verified"；pgvector HNSW + tsvector GIN。
-- knowledge_verification：验证工作流留痕（提交→待验证→已验证/驳回，附理由）。
-- knowledge_reference：引用溯源（知识ID+版本+证据等级+承诺标记），每次引用可回溯。
-- 能力种子：knowledge:submit（提交验证）+ 补齐 view（销售侧引用）；verify 沿用 0002 种子。
-- 运行身份：属主。幂等。
-- ============================================================================

CREATE TABLE IF NOT EXISTS knowledge_entry (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  type          varchar(20)  NOT NULL,                 -- product/cert/faq/talking_point/value_point/clause_template/tariff/rebate
  title         varchar(255) NOT NULL,
  lang          varchar(16)  NOT NULL DEFAULT 'zh',
  content       text         NOT NULL DEFAULT '',
  fields        jsonb        NOT NULL DEFAULT '{}',    -- 结构化字段（HS 编码/规格/MOQ/税率…）
  field_sources jsonb        NOT NULL DEFAULT '{}',    -- 字段级来源 + 抽取/录入时间戳
  attachments   jsonb        NOT NULL DEFAULT '[]',    -- OSS 附件引用
  evidence_tier varchar(12)  NOT NULL DEFAULT 'unverified', -- verified/pending/unverified
  source        varchar(64),                           -- manual/excel/wiki/feishu…（外部源默认未验证）
  confidence    numeric(5,4),                          -- 0–1；< 阈值视同未验证
  verified_by   bigint,
  verified_at   timestamptz,
  valid_from    timestamptz,
  valid_until   timestamptz,                           -- 到期自动失效、不可引用（M7-04）
  version       int          NOT NULL DEFAULT 1,       -- 版本链
  supersedes_id bigint         REFERENCES knowledge_entry(id), -- 前版本（不可覆盖已批准）
  status        varchar(12)  NOT NULL DEFAULT 'active',-- active/archived
  embedding     vector(1536),
  tsv           tsvector,
  created_by    bigint,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT chk_ke_type CHECK (type IN
    ('product','cert','faq','talking_point','value_point','clause_template','tariff','rebate')),
  CONSTRAINT chk_ke_evidence CHECK (evidence_tier IN ('verified','pending','unverified')),
  CONSTRAINT chk_ke_status CHECK (status IN ('active','archived')),
  -- 无验证人不得 verified（M7-02 硬门控，落 DB）
  CONSTRAINT chk_ke_verifier CHECK (evidence_tier <> 'verified' OR verified_by IS NOT NULL),
  CONSTRAINT chk_ke_confidence CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1))
);
CREATE INDEX IF NOT EXISTS idx_ke_type ON knowledge_entry (org_id, type, evidence_tier) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ke_pending ON knowledge_entry (org_id, evidence_tier, updated_at) WHERE evidence_tier = 'pending' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ke_tsv ON knowledge_entry USING gin (tsv);
CREATE INDEX IF NOT EXISTS idx_ke_embedding ON knowledge_entry USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_ke_expiry ON knowledge_entry (org_id, valid_until) WHERE valid_until IS NOT NULL AND deleted_at IS NULL;

-- tsv 生成触发器（多语言起步用 simple 配置；title + content）
CREATE OR REPLACE FUNCTION ke_search_vector() RETURNS trigger AS $$
BEGIN
  NEW.tsv := to_tsvector('simple', coalesce(NEW.title, '') || ' ' || coalesce(NEW.content, ''));
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_ke_tsv ON knowledge_entry;
CREATE TRIGGER trg_ke_tsv BEFORE INSERT OR UPDATE ON knowledge_entry
  FOR EACH ROW EXECUTE FUNCTION ke_search_vector();
DROP TRIGGER IF EXISTS trg_ke_updated ON knowledge_entry;
CREATE TRIGGER trg_ke_updated BEFORE UPDATE ON knowledge_entry
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 验证工作流留痕
CREATE TABLE IF NOT EXISTS knowledge_verification (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      int          NOT NULL DEFAULT 1,
  entry_id    bigint       NOT NULL REFERENCES knowledge_entry(id),
  from_tier   varchar(12)  NOT NULL,
  to_tier     varchar(12)  NOT NULL,
  action      varchar(12)  NOT NULL,                   -- submit/approve/reject
  actor_user_id bigint,
  reason      text,                                    -- 驳回必填
  created_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_kv_action CHECK (action IN ('submit','approve','reject')),
  CONSTRAINT chk_kv_tier CHECK (from_tier IN ('verified','pending','unverified') AND to_tier IN ('verified','pending','unverified')),
  CONSTRAINT chk_kv_reject_reason CHECK (action <> 'reject' OR reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_kv_entry ON knowledge_verification (entry_id, created_at);

-- 引用溯源（每次引用可回溯：知识ID + 版本 + 证据等级）
CREATE TABLE IF NOT EXISTS knowledge_reference (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id            int          NOT NULL DEFAULT 1,
  entry_id          bigint       NOT NULL REFERENCES knowledge_entry(id),
  entry_version     int          NOT NULL,
  evidence_tier     varchar(12)  NOT NULL,
  commitment        boolean      NOT NULL DEFAULT false, -- 是否用于对外承诺类
  request_id        uuid,                               -- 一次检索/生成请求 traceId
  context_type      varchar(16),                        -- inquiry/draft/quotation
  context_id        bigint,
  requested_by      bigint,
  created_at        timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kr_entry ON knowledge_reference (entry_id, created_at);
CREATE INDEX IF NOT EXISTS idx_kr_request ON knowledge_reference (request_id);

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['knowledge_entry','knowledge_verification','knowledge_reference'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- ============================================================================
-- 能力种子（提交验证 + 销售侧引用查看；view/edit/verify 的 ops 组合并 0002）
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_rep',        'knowledge:view',   'allow', 'company'),
  (1, 'sales_supervisor', 'knowledge:view',   'allow', 'company'),
  (1, 'sales_manager',    'knowledge:view',   'allow', 'company'),
  (1, 'marketing_manager','knowledge:view',   'allow', 'company'),
  (1, 'gm',               'knowledge:view',   'allow', 'company'),
  (1, 'owner',            'knowledge:view',   'allow', 'company'),
  (1, 'system_admin',     'knowledge:view',   'allow', 'company'),
  (1, 'sales_rep',        'knowledge:submit', 'allow', 'company'),
  (1, 'marketing_manager','knowledge:submit', 'allow', 'company'),
  (1, 'marketing_manager','knowledge:edit',   'allow', 'company'),
  (1, 'sales_manager',    'knowledge:edit',   'allow', 'company'),
  (1, 'marketing_manager','knowledge:verify', 'allow', 'company'),  -- 商品/认证
  (1, 'sales_manager',    'knowledge:verify', 'allow', 'company')   -- 话术/模板
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

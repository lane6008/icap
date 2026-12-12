-- ============================================================================
-- Migration 0003 — 客户域 customer / contact / ownership（WP-05 / M2、M5-03、M6-05）
-- 批次对齐 PDP D3.22 M-03。ownership.owner_person_id 为归属唯一权威源（可写）；
--   inquiry.owner_person_id 为其只读投影（WP-06 建同步、WP-07 建投影守卫）。
-- customer.dedup_key_hash 部分唯一（软删不占位，复活同键）；contact 字段级验证状态。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 客户主数据 -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         int          NOT NULL DEFAULT 1,
  company_name   varchar(255) NOT NULL,
  country        varchar(64),
  region         varchar(64),
  type           varchar(32),                            -- 客户类型（制造商/贸易商/终端…）
  level          char(1),                                -- ABCD 询盘级（派生）
  value_tier     varchar(16),                            -- strategic/key/normal/watch（价值分层）
  credit_score   numeric(5,2),
  source_channel varchar(32),
  owner_ref      bigint,                                 -- 归属投影（→ownership 权威，只读语义）
  rfm            jsonb        NOT NULL DEFAULT '{}',
  aliases        jsonb        NOT NULL DEFAULT '[]',     -- 公司名别名集合
  website        varchar(255),
  tax_no         varchar(64),
  dedup_key      text,                                    -- 归一强键（email/domain+company/company）
  dedup_key_hash char(64),                                -- sha256(dedup_key)，部分唯一
  merged_into_id bigint        REFERENCES customer(id),   -- 合并指针（可回滚，不物理删）
  embedding      vector(1536),                            -- HNSW 索引随 0008
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT chk_cust_level CHECK (level IS NULL OR level IN ('A','B','C','D')),
  CONSTRAINT chk_cust_tier CHECK (value_tier IS NULL OR value_tier IN ('strategic','key','normal','watch'))
);
-- 软删不占位、同键复活：部分唯一（与 inquiry 同纪律）
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_dedup ON customer (org_id, dedup_key_hash)
  WHERE deleted_at IS NULL AND dedup_key_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customer_name ON customer (org_id, lower(company_name));
CREATE INDEX IF NOT EXISTS idx_customer_deleted ON customer (org_id, deleted_at);
CREATE TRIGGER trg_customer_updated BEFORE UPDATE ON customer
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 联系人 -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contact (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  customer_id   bigint       NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
  name          varchar(128),
  title         varchar(128),
  decision_role varchar(32),                             -- 决策角色
  email         varchar(255),
  phone         varchar(64),
  whatsapp      varchar(64),
  lang          varchar(16),
  tz            varchar(64),
  verify_state  jsonb        NOT NULL DEFAULT '{}',      -- 字段级：email/phone/wa 各 status·source·time
  consent_state varchar(16),                             -- unknown/granted/revoked
  source_channel varchar(32),
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT chk_contact_consent CHECK (consent_state IS NULL OR consent_state IN ('unknown','granted','revoked'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_contact_email ON contact (org_id, customer_id, lower(email))
  WHERE deleted_at IS NULL AND email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contact_customer ON contact (customer_id) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_contact_updated BEFORE UPDATE ON contact
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3) 归属（公私海，权威源）--------------------------------------------------
CREATE TABLE IF NOT EXISTS ownership (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  entity_type      varchar(16)  NOT NULL,                -- customer / inquiry
  entity_id        bigint       NOT NULL,
  owner_person_id  bigint,                              -- 归属唯一权威源（→person，逻辑引用不加 FK；NULL=公海）
  sea              varchar(8)   NOT NULL DEFAULT 'public',-- private/public
  owner_source     varchar(16)  NOT NULL DEFAULT 'manual',-- assign/claim/recycle/manual/inherited
  protection_start timestamptz,
  protection_end   timestamptz,
  recycled_at      timestamptz,
  note             text,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT chk_own_entity CHECK (entity_type IN ('customer','inquiry')),
  CONSTRAINT chk_own_sea CHECK (sea IN ('private','public')),
  CONSTRAINT chk_own_source CHECK (owner_source IN ('assign','claim','recycle','manual','inherited'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ownership_entity ON ownership (org_id, entity_type, entity_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ownership_owner ON ownership (org_id, owner_person_id) WHERE sea = 'private' AND deleted_at IS NULL;
CREATE TRIGGER trg_ownership_updated BEFORE UPDATE ON ownership
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer','contact','ownership'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- ============================================================================
-- 能力种子（三道关放行入私海/画像/复核）
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager', 'review:handle',    'allow', 'company'),
  (1, 'ops_specialist',    'review:handle',    'allow', 'company'),
  (1, 'sales_rep',         'customer:view',    'allow', 'self'),
  (1, 'sales_supervisor',  'customer:view',    'allow', 'team'),
  (1, 'sales_rep',         'inquiry:qualify',  'deny',  'self')   -- 销售专员不做三道关合格判定
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

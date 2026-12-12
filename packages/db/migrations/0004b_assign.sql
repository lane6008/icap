-- ============================================================================
-- Migration 0004b — 分派配置（WP-06 / M6-04、M6-05）
-- assign_profile：销售分派画像（区域/产品线/语言/资深级/负载上限），供 M6-04 匹配；
--   WP-09 主数据维护入口沿用本表。assign_rule：定向规则（区域/产品线/语言/渠道 → 固定人/组）。
-- 能力种子补齐：分派执行 / 归属管理（改派）/ 认领 / 公海管理。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 分派画像 --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assign_profile (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  person_id     bigint       NOT NULL,                 -- →person.id（逻辑引用；0030 更正旧误注）
  region        varchar(64),
  product_lines jsonb        NOT NULL DEFAULT '[]',
  languages     jsonb        NOT NULL DEFAULT '[]',
  seniority     int          NOT NULL DEFAULT 3,       -- 1 初级 … 5 资深
  load_cap      int          NOT NULL DEFAULT 50,      -- 私海活跃上限（M6-05 默认 50）
  group_tags    jsonb        NOT NULL DEFAULT '[]',
  enabled       boolean      NOT NULL DEFAULT true,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT chk_ap_seniority CHECK (seniority BETWEEN 1 AND 5),
  CONSTRAINT chk_ap_cap CHECK (load_cap > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_assign_profile_person ON assign_profile (org_id, person_id) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_assign_profile_updated BEFORE UPDATE ON assign_profile
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 定向规则 --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assign_rule (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  rule_type        varchar(16)  NOT NULL,              -- territory/product/language/channel
  match_key        varchar(64)  NOT NULL,             -- 命中信号值
  target_person_id bigint,                            -- 固定目标（可选）
  group_tag        varchar(64),                       -- 限定候选组（可选）
  priority         int          NOT NULL DEFAULT 100, -- 越小越优先
  enabled          boolean      NOT NULL DEFAULT true,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT chk_ar_type CHECK (rule_type IN ('territory','product','language','channel'))
);
CREATE INDEX IF NOT EXISTS idx_assign_rule_lookup ON assign_rule (org_id, rule_type, match_key) WHERE enabled AND deleted_at IS NULL;
CREATE TRIGGER trg_assign_rule_updated BEFORE UPDATE ON assign_rule
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3) 授权 + RLS ------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['assign_profile','assign_rule'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- 4) 能力种子 --------------------------------------------------------------
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'ops_specialist',   'assign:execute',   'allow', 'company'),
  (1, 'marketing_manager','assign:execute',   'allow', 'company'),
  (1, 'sales_manager',    'assign:execute',   'allow', 'company'),
  (1, 'sales_manager',    'ownership:manage', 'allow', 'company'),
  (1, 'sales_supervisor', 'ownership:manage', 'allow', 'team'),
  (1, 'marketing_manager','publicsea:manage', 'allow', 'company'),
  (1, 'sales_manager',    'publicsea:manage', 'allow', 'company'),
  (1, 'sales_rep',        'ownership:claim',  'allow', 'self')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

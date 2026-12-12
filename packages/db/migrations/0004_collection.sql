-- ============================================================================
-- Migration 0004（前置：采集部分）— collection_source / inquiry_raw
-- WP-04 / M2-01-01（全渠道采集）、M2-03（采集台账）、M2-04（数据源）、M8-01（源配置）
-- 批次对齐 PDP D3.22 M-02/M-03。inquiry/funnel_event/review_queue 随 WP-05 追加同批。
-- 运行身份：属主。幂等。
-- 纪律：inquiry_raw 仅追加（触发器拒绝 UPDATE/DELETE，纠错以补偿记录）；
--       凭据仅存 credential_ref（KMS 密文引用占位符），明文不落库；
--       fetched_at（抓取）与 received_at（客户发出）分离，SLA 锚点另用有效询盘入库时刻（inquiry.created_at，WP-05）。
-- ============================================================================

-- 1) 采集数据源（M2-04 / M8-01）--------------------------------------------
CREATE TABLE IF NOT EXISTS collection_source (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  channel_type  varchar(32)  NOT NULL,               -- alibaba/mic/globalsources/email/website/whatsapp/facebook/instagram/linkedin/card
  label         varchar(64)  NOT NULL,               -- 同渠道多源区分（邮箱/站点等）
  region        varchar(8)   NOT NULL DEFAULT 'cn',  -- cn/sg（地域节点）
  access_mode   varchar(16)  NOT NULL,               -- api/imap/webhook/playwright
  credential_ref text,                               -- KMS 密文引用占位符，明文不落库
  quota_rps     int,                                 -- 限流配额
  health        varchar(16)  NOT NULL DEFAULT 'ok',  -- ok/degraded/down
  last_pull_at  timestamptz,
  terms_note    text,                                -- 平台条款摘要
  owner_user_id bigint,                              -- 责任人（→icap_user）
  enabled       boolean      NOT NULL DEFAULT true,
  config        jsonb        NOT NULL DEFAULT '{}'::jsonb, -- 渠道专属参数（M8-01，见 0035）：非敏感明文回显，敏感凭据掩码不落显
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT uq_source_label UNIQUE (org_id, channel_type, label),
  CONSTRAINT chk_source_channel CHECK (channel_type IN
    ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','feishu_forward')),
  CONSTRAINT chk_source_region CHECK (region IN ('cn','sg')),
  CONSTRAINT chk_source_access CHECK (access_mode IN ('api','imap','webhook','playwright')),
  CONSTRAINT chk_source_health CHECK (health IN ('ok','degraded','down'))
);
CREATE INDEX IF NOT EXISTS idx_source_enabled ON collection_source (org_id, channel_type) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_collection_source_updated BEFORE UPDATE ON collection_source
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 采集台账（M2-03，只读留痕）--------------------------------------------
CREATE TABLE IF NOT EXISTS inquiry_raw (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id                 int          NOT NULL DEFAULT 1,
  source_id              bigint       REFERENCES collection_source(id),
  channel                varchar(32)  NOT NULL,
  external_ref           varchar(128),                 -- 渠道原始 ID（幂等键）
  raw_subject            text,
  raw_body               text         NOT NULL,
  attachments            jsonb        NOT NULL DEFAULT '[]',
  lang                   varchar(16),
  received_at            timestamptz,                  -- 客户发出/服务端收到
  fetched_at             timestamptz,                  -- 系统抓取
  triage_filter          jsonb,                        -- 三道关①过滤结论（WP-05 填充/补偿记录）
  triage_extract         jsonb,                        -- 三道关②识别结论
  triage_dedup           jsonb,                        -- 三道关③查重结论
  confidence             numeric(5,4),                 -- 综合置信度 0–1
  merged_into_inquiry_id bigint,                        -- →inquiry（WP-05 建表后补 FK）
  trace_id               varchar(64)  NOT NULL,
  ingested_at            timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_raw_channel CHECK (channel IN
    ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward')),
  CONSTRAINT chk_raw_conf CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1))
);
-- 幂等：同 org+channel+external_ref 仅一条留痕（缺 ref 允许多条，如手动新增）。异常重试不重复入库。
CREATE UNIQUE INDEX IF NOT EXISTS uq_raw_ext ON inquiry_raw (org_id, channel, external_ref) WHERE external_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_raw_channel_time ON inquiry_raw (org_id, channel, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_raw_trace ON inquiry_raw (trace_id);
CREATE INDEX IF NOT EXISTS idx_raw_pending ON inquiry_raw (id) WHERE merged_into_inquiry_id IS NULL;
-- 仅追加：拒绝 UPDATE/DELETE（ privilege 层再收紧，见 GRANT）
DROP TRIGGER IF EXISTS trg_inquiry_raw_append_only ON inquiry_raw;
CREATE TRIGGER trg_inquiry_raw_append_only BEFORE UPDATE OR DELETE ON inquiry_raw
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
-- 数据源配置：可维护（业务账号）
GRANT SELECT, INSERT, UPDATE, DELETE ON collection_source TO icap_app;
ALTER TABLE collection_source ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON collection_source;
CREATE POLICY org_isolation ON collection_source
  USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());

-- 采集台账：只读 + 仅追加（不授 UPDATE/DELETE，与触发器双层防护）
GRANT SELECT, INSERT ON inquiry_raw TO icap_app;
ALTER TABLE inquiry_raw ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON inquiry_raw;
CREATE POLICY org_isolation ON inquiry_raw
  USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());

-- ============================================================================
-- 能力种子：数据源配置（channel:edit 已存在，补执行角色）+ 采集入库
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'ops_specialist',    'channel:edit',    'allow', 'company'),
  (1, 'ops_specialist',    'inquiry:ingest',  'allow', 'company'),
  (1, 'marketing_manager', 'inquiry:ingest',  'allow', 'company'),
  (1, 'marketing_manager', 'source:health',   'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

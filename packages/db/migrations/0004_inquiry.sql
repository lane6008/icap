-- ============================================================================
-- Migration 0004（询盘域部分）— inquiry / funnel_event / review_queue（WP-05）
-- 批次对齐 PDP D3.22 M-03。
-- inquiry.funnel_stage / owner_person_id 为只读投影列（funnel_stage 唯一写来源=WP-07 投影器；
--   owner_person_id 唯一权威源=ownership，同步在 WP-06；本迁移仅建列，守卫随后续 WP）。
-- uq_inquiry_ext：org+channel+external_ref 在"未删除"集合内唯一（软删不占位、同键走复活，见 D3.3）。
-- funnel_event：事件溯源仅追加（触发器拒改删，修正以补偿事件）。review_queue：统一人工队列。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 询盘（结构化主对象）----------------------------------------------------
CREATE TABLE IF NOT EXISTS inquiry (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  customer_id      bigint       REFERENCES customer(id),   -- 查重归一后关联
  raw_id           bigint       REFERENCES inquiry_raw(id),-- 原始留痕
  channel          varchar(32)  NOT NULL,
  external_ref     varchar(128),                            -- 渠道原始 ID（部分唯一，软删不占位）
  elements         jsonb        NOT NULL DEFAULT '{}',      -- 产品/型号/数量/规格/目的港/认证/交期/付款/预算
  purchase_stage   varchar(32),
  score            numeric(5,2),                            -- 0–100 五维加权
  level            char(1),                                 -- A/B/C/D
  triage           jsonb        NOT NULL DEFAULT '{}',      -- 三道关结论（filter/identify/dedup + 置信 + 理由）
  confidence       numeric(5,4),                            -- 综合置信度 0–1
  funnel_stage     varchar(6)   NOT NULL DEFAULT 'S1',      -- 只读投影（仅投影器可写，WP-07 守卫）
  stage_entered_at timestamptz  NOT NULL DEFAULT now(),     -- 只读投影
  owner_person_id  bigint,                                  -- 只读投影（权威源 ownership，WP-06 同步）
  sla_due_at       timestamptz,                             -- 首响 SLA 截止（工作日历算，WP-03）
  source           varchar(16)  NOT NULL DEFAULT 'auto',    -- auto/manual
  status           varchar(16)  NOT NULL DEFAULT 'active',  -- active/rejected/review
  embedding        vector(1536),
  created_at       timestamptz  NOT NULL DEFAULT now(),     -- = 有效询盘入库时刻（SLA 锚点）
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT chk_inq_channel CHECK (channel IN
    ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward')),
  CONSTRAINT chk_inq_stage CHECK (funnel_stage IN ('S1','S2','S3','S4','S5','S6','S7','S8','lost')),
  CONSTRAINT chk_inq_level CHECK (level IS NULL OR level IN ('A','B','C','D')),
  CONSTRAINT chk_inq_conf CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  CONSTRAINT chk_inq_status CHECK (status IN ('active','rejected','review'))
);
-- 同键复活纪律：部分唯一索引（软删/归档记录不永久占用外部业务键）
CREATE UNIQUE INDEX IF NOT EXISTS uq_inquiry_ext ON inquiry (org_id, channel, external_ref)
  WHERE deleted_at IS NULL AND external_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inq_stage ON inquiry (org_id, funnel_stage) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_inq_owner ON inquiry (org_id, owner_person_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_inq_level ON inquiry (org_id, level) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_inq_revive ON inquiry (org_id, deleted_at, channel);  -- 复活查询命中软删行
CREATE INDEX IF NOT EXISTS idx_inq_sla ON inquiry (org_id, sla_due_at) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_inquiry_updated BEFORE UPDATE ON inquiry
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 漏斗事件（事件溯源，仅追加）-------------------------------------------
CREATE TABLE IF NOT EXISTS funnel_event (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  inquiry_id    bigint       NOT NULL REFERENCES inquiry(id),
  from_stage    varchar(6),
  to_stage      varchar(6)   NOT NULL,
  event_type    varchar(32)  NOT NULL,                     -- auto/manual/revive/revert/skip…
  actor_user_id bigint,
  actor_agent   varchar(64),
  reason        text,
  trace_id      varchar(64),
  created_at    timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_fe_stage CHECK (to_stage IN ('S1','S2','S3','S4','S5','S6','S7','S8','lost'))
);
CREATE INDEX IF NOT EXISTS idx_fe_inquiry ON funnel_event (inquiry_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fe_trace ON funnel_event (trace_id);
DROP TRIGGER IF EXISTS trg_funnel_event_append_only ON funnel_event;
CREATE TRIGGER trg_funnel_event_append_only BEFORE UPDATE OR DELETE ON funnel_event
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();

-- 3) 统一人工队列（M1 三视角 + M4 预警共用）--------------------------------
CREATE TABLE IF NOT EXISTS review_queue (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  queue_type       varchar(32)  NOT NULL,                  -- 见 CHECK 枚举
  ref_type         varchar(16)  NOT NULL,                  -- inquiry/customer/raw/draft…
  ref_id           bigint       NOT NULL,
  priority         int          NOT NULL DEFAULT 5,        -- 1 最高
  assigned_role    varchar(32),
  assigned_user_id bigint,
  reason           text,
  due_at           timestamptz,                            -- 由工作日历计算（如复核 ≤4 工作小时）
  closed_at        timestamptz,
  outcome          jsonb,                                  -- 关闭必填（回流优化样本）
  sla_paused       boolean      NOT NULL DEFAULT false,
  pause_reason     varchar(64),
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_rq_type CHECK (queue_type IN
    ('low_confidence_triage','dedup_review','missing_elements','reject_appeal','level_fix',
     'diligence_review','draft_review','countersign','pia_task','recycle_confirm')),
  CONSTRAINT chk_rq_ref CHECK (ref_type IN ('inquiry','customer','raw','draft','deal'))
);
CREATE INDEX IF NOT EXISTS idx_rq_open ON review_queue (org_id, queue_type, due_at) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_rq_ref ON review_queue (ref_type, ref_id);
CREATE TRIGGER trg_review_queue_updated BEFORE UPDATE ON review_queue
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inquiry','review_queue'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
  END LOOP;
  -- funnel_event：仅追加 → 只授 SELECT, INSERT（改删由触发器 + privilege 双层拦截）
  EXECUTE 'GRANT SELECT, INSERT ON funnel_event TO icap_app';
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inquiry','funnel_event','review_queue'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

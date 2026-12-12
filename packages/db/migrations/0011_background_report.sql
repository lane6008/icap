-- ============================================================================
-- Migration 0011 — 背调报告（WP-11 / M3-01-01…04）
-- background_report：8 层证据链（jsonb）+ 绿/黄/红 + 来源·时间戳字段级溯源 +
--   合规筛查结果（含覆盖局限，不静默放行）+ 审核状态机（pending/approved/overridden）+
--   红线冻结与首响计时挂起（sla_paused/pause_reason）。
-- 能力种子：diligence:run / diligence:view / diligence:review（"确认可开发"人工审核）。
-- 运行身份：属主。幂等。
-- ============================================================================

CREATE TABLE IF NOT EXISTS background_report (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         int          NOT NULL DEFAULT 1,
  customer_id    bigint       REFERENCES customer(id),
  inquiry_id     bigint       REFERENCES inquiry(id),
  channel        varchar(32),                              -- 分渠道快调方案来源
  scheme         varchar(8)   NOT NULL DEFAULT 'quick',    -- quick / deep
  light          varchar(8)   NOT NULL DEFAULT 'yellow',   -- green/yellow/red
  redline        boolean      NOT NULL DEFAULT false,      -- 红线（制裁命中/冒名/主体不符/诈骗/欺诈史）
  review_status  varchar(16)  NOT NULL DEFAULT 'pending',  -- pending/approved/overridden（确认可开发=approved）
  evidence       jsonb        NOT NULL DEFAULT '[]',       -- 8 层证据链：layer/conclusion/source/observedAt/verified/notFound
  screening      jsonb        NOT NULL DEFAULT '{}',       -- 合规筛查结果（hits/redline/coverage/coverageNote）
  pending_verify jsonb        NOT NULL DEFAULT '[]',       -- 待核实清单（未查到/未验证）
  reasons        jsonb        NOT NULL DEFAULT '[]',       -- 定级理由
  payment_type   varchar(16),                              -- 付款条款类型
  payment_risk   varchar(12),                              -- low/low_medium/medium/high/extreme
  deep_diligence boolean      NOT NULL DEFAULT false,      -- 是否触发深调
  coverage       varchar(8)   NOT NULL DEFAULT 'manual',   -- full/partial/manual（本阶段默认 manual）
  coverage_note  text,                                     -- 明示覆盖局限（不静默放行）
  sla_paused     boolean      NOT NULL DEFAULT false,      -- 红线 → 首响钟挂起
  pause_reason   varchar(120),
  pdf_ref        text,                                     -- 报告 PDF（OSS 引用）
  duration_ms    int,                                      -- 快调实测耗时（验收 ≤60s）
  trace_id       uuid,
  created_by     bigint,
  created_agent  varchar(64),
  reviewed_by    bigint,
  reviewed_at    timestamptz,
  review_reason  text,                                     -- 改判留痕
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_br_light CHECK (light IN ('green','yellow','red')),
  CONSTRAINT chk_br_review CHECK (review_status IN ('pending','approved','overridden')),
  CONSTRAINT chk_br_scheme CHECK (scheme IN ('quick','deep')),
  CONSTRAINT chk_br_coverage CHECK (coverage IN ('full','partial','manual')),
  CONSTRAINT chk_br_payment_risk CHECK (payment_risk IS NULL OR payment_risk IN ('low','low_medium','medium','high','extreme'))
);
CREATE INDEX IF NOT EXISTS idx_br_customer ON background_report (org_id, customer_id, created_at DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_br_inquiry ON background_report (org_id, inquiry_id, created_at DESC) WHERE inquiry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_br_pending ON background_report (org_id, review_status, created_at) WHERE review_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_br_redline ON background_report (org_id, redline) WHERE redline;

ALTER TABLE background_report ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON background_report;
CREATE POLICY org_isolation ON background_report
  USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());
DROP TRIGGER IF EXISTS trg_background_report_updated ON background_report;
CREATE TRIGGER trg_background_report_updated BEFORE UPDATE ON background_report
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
GRANT SELECT, INSERT, UPDATE ON background_report TO icap_app;

-- ============================================================================
-- 能力种子（M3-01 背调：执行/查看/确认可开发审核）
-- 背调由销售业务执行；"确认可开发"人工审核限销售主管及以上；红线解冻须上级。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_rep',        'diligence:run',    'allow', 'self'),
  (1, 'sales_supervisor', 'diligence:run',    'allow', 'team'),
  (1, 'sales_manager',    'diligence:run',    'allow', 'department'),
  (1, 'sales_rep',        'diligence:view',   'allow', 'self'),
  (1, 'sales_supervisor', 'diligence:view',   'allow', 'team'),
  (1, 'sales_manager',    'diligence:view',   'allow', 'department'),
  (1, 'gm',               'diligence:view',   'allow', 'company'),
  (1, 'owner',            'diligence:view',   'allow', 'company'),
  (1, 'system_admin',     'diligence:view',   'allow', 'company'),
  (1, 'sales_supervisor', 'diligence:review', 'allow', 'team'),
  (1, 'sales_manager',    'diligence:review', 'allow', 'department'),
  (1, 'gm',               'diligence:review', 'allow', 'company'),
  (1, 'owner',            'diligence:review', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

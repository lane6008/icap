-- ============================================================================
-- Migration 0006 — 工作日历 work_calendar（WP-03 / M6-08）
-- 唯一 SLA 计时基准的数据侧。day_type: work/rest/holiday/makeup。
-- 缺失日期由应用层 libs/sla 回落"周一至周五 09:00–18:00"并告警 source=fallback（不入库）。
-- 运行身份：属主。幂等。
-- ============================================================================

CREATE TABLE IF NOT EXISTS work_calendar (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      int          NOT NULL DEFAULT 1,
  day         date         NOT NULL,
  day_type    varchar(8)   NOT NULL,                 -- work/rest/holiday/makeup
  tz          varchar(64)  NOT NULL DEFAULT 'Asia/Shanghai',
  team_scope  varchar(64)  NOT NULL DEFAULT 'all',   -- all 或具体团队键
  work_start  varchar(5),                            -- HH:mm（day_type=work/makeup 生效）
  work_end    varchar(5),
  note        text,
  source      varchar(16)  NOT NULL DEFAULT 'manual',-- manual/import
  created_at  timestamptz  NOT NULL DEFAULT now(),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CONSTRAINT uq_calendar_day UNIQUE (org_id, day, team_scope),
  CONSTRAINT chk_day_type CHECK (day_type IN ('work','rest','holiday','makeup')),
  CONSTRAINT chk_work_hms CHECK (work_start IS NULL OR work_start ~ '^[0-9]{1,2}:[0-9]{2}$'),
  CONSTRAINT chk_work_end CHECK (work_end IS NULL OR work_end ~ '^[0-9]{1,2}:[0-9]{2}$')
);
CREATE INDEX IF NOT EXISTS idx_calendar_range ON work_calendar (org_id, day) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_work_calendar_updated BEFORE UPDATE ON work_calendar
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 授权 + RLS（icap_app 可维护业务日历）
GRANT SELECT, INSERT, UPDATE, DELETE ON work_calendar TO icap_app;
ALTER TABLE work_calendar ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON work_calendar;
CREATE POLICY org_isolation ON work_calendar
  USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());

-- 日历维护能力（仅 system_admin，company 范围）
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'system_admin', 'calendar:edit', 'allow', 'company'),
  (1, 'gm',           'calendar:view', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

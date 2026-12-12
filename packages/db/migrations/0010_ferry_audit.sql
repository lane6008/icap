-- ============================================================================
-- Migration 0010 — 跨境摆渡 + 全链路审计底座（WP-10 / M8-03、M8-06/07）
-- ferry_task：task_id+attempt 幂等、方向、前缀防环、状态机、租约心跳、DLQ、出境清单引用。
-- agent_audit_event：仅追加（意图→规划→授权→工具→产出、traceId、actor_type、decision、dlp_result、≥2 年）；
--   UPDATE/DELETE 被 deny_audit_mutation 触发器拒绝，privilege 仅授 SELECT+INSERT。出境清单 100% 入此表。
-- 能力种子：ferry:manage / ferry:callback / dbcheck:view（仅 system_admin；非管理员 403）。
-- 运行身份：属主。幂等。
-- ============================================================================

CREATE TABLE IF NOT EXISTS ferry_task (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  task_id       varchar(120) NOT NULL,                 -- 摆渡任务业务 ID
  attempt       int          NOT NULL DEFAULT 0,       -- 重试次数（幂等键 = task_id + attempt）
  direction     varchar(12)  NOT NULL,                 -- outbound / inbound
  prefix        varchar(160),                          -- 对象前缀（tasks/ | results|meta|shots/）
  source_region varchar(8),                            -- cn / sg
  dest_region   varchar(8),                            -- sg / cn
  status        varchar(12)  NOT NULL DEFAULT 'pending', -- pending/running/success/failed/dead
  lease_owner   varchar(120),                          -- 领取者（worker 实例）
  lease_until   timestamptz,                           -- 租约到期（心跳 TTL）
  heartbeat_at  timestamptz,                           -- 最近心跳
  attempts      int          NOT NULL DEFAULT 0,       -- 已尝试次数
  max_attempts  int          NOT NULL DEFAULT 3,
  manifest      jsonb        NOT NULL DEFAULT '[]',    -- 出境清单（仅非个人检索键）
  dlq_reason    text,                                  -- DLQ 归因
  trace_id      uuid,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  completed_at  timestamptz,
  CONSTRAINT chk_ferry_direction CHECK (direction IN ('outbound','inbound')),
  CONSTRAINT chk_ferry_status CHECK (status IN ('pending','running','success','failed','dead'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ferry_task_attempt ON ferry_task (org_id, task_id, attempt);
CREATE INDEX IF NOT EXISTS idx_ferry_claimable ON ferry_task (status, lease_until) WHERE status IN ('pending','failed');
CREATE INDEX IF NOT EXISTS idx_ferry_dlq ON ferry_task (org_id, status, created_at) WHERE status = 'dead';

ALTER TABLE ferry_task ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON ferry_task;
CREATE POLICY org_isolation ON ferry_task
  USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());
DROP TRIGGER IF EXISTS trg_ferry_task_updated ON ferry_task;
CREATE TRIGGER trg_ferry_task_updated BEFORE UPDATE ON ferry_task
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
GRANT SELECT, INSERT, UPDATE ON ferry_task TO icap_app;

-- agent_audit_event：仅追加审计底座
CREATE TABLE IF NOT EXISTS agent_audit_event (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      int          NOT NULL DEFAULT 1,
  trace_id    uuid,
  actor_type  varchar(12)  NOT NULL DEFAULT 'system', -- user / system / agent
  actor_id    bigint,
  intent      text,
  plan        text,
  tool_id     varchar(120),
  authz       varchar(8),                              -- allow / ask / deny
  output_ref  text,
  dlp_result  varchar(16),                             -- clean / masked / blocked
  payload     jsonb        NOT NULL DEFAULT '{}',
  created_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_audit_actor_type CHECK (actor_type IN ('user','system','agent')),
  CONSTRAINT chk_audit_authz CHECK (authz IS NULL OR authz IN ('allow','ask','deny'))
);
CREATE INDEX IF NOT EXISTS idx_audit_trace ON agent_audit_event (trace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON agent_audit_event (org_id, actor_type, created_at);

ALTER TABLE agent_audit_event ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON agent_audit_event;
CREATE POLICY org_isolation ON agent_audit_event
  USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());
-- 仅追加：拒绝 UPDATE/DELETE（trg + privilege 双层）
DROP TRIGGER IF EXISTS trg_agent_audit_append_only ON agent_audit_event;
CREATE TRIGGER trg_agent_audit_append_only BEFORE UPDATE OR DELETE ON agent_audit_event
  FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation();
REVOKE UPDATE, DELETE ON agent_audit_event FROM icap_app;
GRANT SELECT, INSERT ON agent_audit_event TO icap_app;

-- 能力种子：摆渡/回调/自检仅 system_admin
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'system_admin', 'ferry:manage',    'allow', 'company'),
  (1, 'system_admin', 'ferry:callback',  'allow', 'company'),
  (1, 'system_admin', 'dbcheck:view',    'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

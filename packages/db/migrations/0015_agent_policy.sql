-- ============================================================================
-- Migration 0015 — 风控闸门 + 安全护栏全量（WP-14 / M8-05/06）
-- agent_policy：Agent 动作三态授权策略（allow/ask/deny + is_hard_rule 不可降级 + 通配 + 版本 + 生效位）。
-- risk_gate_config：风控闸门阈值配置（付款矩阵/折扣/大额/红线/高风险条款/批量阈值）+ 测试集结论（保存前跑通才生效）。
-- data_snapshot：事后恢复——破坏性批量软删除留快照 + 超阈值审批 + 整轮回滚状态机。
-- agent_audit_event 已在 0010（仅追加底座，意图→规划→授权→工具→产出，traceId 回放）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) agent_policy -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_policy (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id       int          NOT NULL DEFAULT 1,
  code         varchar(64)  NOT NULL,                        -- 策略代码（组织内唯一）
  tool         varchar(120) NOT NULL,                        -- 工具/动作标识；'*' 全局（如熔断）
  decision     varchar(8)   NOT NULL,                        -- allow / ask / deny
  is_hard_rule boolean      NOT NULL DEFAULT false,          -- 硬规则：不可被其他 allow 覆盖/降级
  priority     int          NOT NULL DEFAULT 100,            -- 展示排序（合并逻辑取最严，非优先级覆盖）
  note         varchar(255),
  conditions   jsonb        NOT NULL DEFAULT '{}',           -- 触发条件（tier=commit / scope 等，服务层解释）
  active       boolean      NOT NULL DEFAULT true,
  version      int          NOT NULL DEFAULT 1,
  updated_by   bigint,
  created_at   timestamptz  NOT NULL DEFAULT now(),
  updated_at   timestamptz  NOT NULL DEFAULT now(),
  deleted_at   timestamptz,
  CONSTRAINT chk_policy_decision CHECK (decision IN ('allow','ask','deny')),
  CONSTRAINT uq_policy_code UNIQUE (org_id, code)
);
CREATE INDEX IF NOT EXISTS idx_policy_tool ON agent_policy (org_id, tool) WHERE active AND deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_policy_updated ON agent_policy;
CREATE TRIGGER trg_policy_updated BEFORE UPDATE ON agent_policy
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) risk_gate_config -------------------------------------------------------
CREATE TABLE IF NOT EXISTS risk_gate_config (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id       int          NOT NULL DEFAULT 1,
  code         varchar(64)  NOT NULL,                        -- 闸门集代码（如 default）
  config       jsonb        NOT NULL DEFAULT '{}',           -- RiskGateConfig（阈值/红线/条款/批量）
  suite_result jsonb,                                        -- 保存前测试集结论 {passed,total,allPassed,failures}
  active       boolean      NOT NULL DEFAULT false,          -- 仅测试集全通过后方可生效
  version      int          NOT NULL DEFAULT 1,
  updated_by   bigint,
  created_at   timestamptz  NOT NULL DEFAULT now(),
  updated_at   timestamptz  NOT NULL DEFAULT now(),
  deleted_at   timestamptz,
  CONSTRAINT uq_risk_gate_code UNIQUE (org_id, code)
);
DROP TRIGGER IF EXISTS trg_risk_gate_updated ON risk_gate_config;
CREATE TRIGGER trg_risk_gate_updated BEFORE UPDATE ON risk_gate_config
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3) data_snapshot ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS data_snapshot (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  scope            varchar(64)  NOT NULL,                    -- 操作范围/动作标识（如 customer:bulk_delete）
  actor_type       varchar(12)  NOT NULL DEFAULT 'user',     -- user / system / agent
  actor_id         bigint,
  affected_count   int          NOT NULL DEFAULT 0,
  destructive      boolean      NOT NULL DEFAULT false,      -- 删除/覆盖类
  requires_approval boolean     NOT NULL DEFAULT false,     -- 超批量阈值 → 需审批
  status           varchar(20)  NOT NULL DEFAULT 'committed',-- pending_approval/committed/rolling_back/rolled_back/expired/rejected
  refs             jsonb        NOT NULL DEFAULT '[]',       -- 受影响行主键（整轮回滚依据）
  payload          jsonb        NOT NULL DEFAULT '{}',       -- 快照内容/前镜像引用
  trace_id         uuid,
  approved_by      bigint,
  approved_at      timestamptz,
  rolled_back_at   timestamptz,
  expires_at       timestamptz,
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_snapshot_status CHECK (status IN ('pending_approval','committed','rolling_back','rolled_back','expired','rejected')),
  CONSTRAINT chk_snapshot_actor CHECK (actor_type IN ('user','system','agent')),
  CONSTRAINT chk_snapshot_count CHECK (affected_count >= 0)
);
CREATE INDEX IF NOT EXISTS idx_snapshot_status ON data_snapshot (org_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_snapshot_trace ON data_snapshot (trace_id);

DROP TRIGGER IF EXISTS trg_snapshot_updated ON data_snapshot;
CREATE TRIGGER trg_snapshot_updated BEFORE UPDATE ON data_snapshot
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_policy','risk_gate_config','data_snapshot'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- ============================================================================
-- 能力种子（护栏/闸门/熔断/回滚仅 system_admin；审计导出 system_admin）
-- 注：agent_policy:edit / audit:view 已在 0002 授予 system_admin，此处补细粒度。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'system_admin', 'guardrail:edit',        'allow', 'company'), -- 注入/DLP/三态策略维护
  (1, 'system_admin', 'risk_gate:edit',        'allow', 'company'), -- 风控闸门阈值 + 测试集
  (1, 'system_admin', 'circuit_breaker:engage','allow', 'company'), -- 一键熔断
  (1, 'system_admin', 'snapshot:rollback',     'allow', 'company'), -- 整轮回滚
  (1, 'system_admin', 'audit:export',          'allow', 'company'), -- 审计导出（≥2 年）
  (1, 'gm',           'audit:export',          'allow', 'company'), -- 治理审计导出
  (1, 'owner',        'audit:export',          'allow', 'company'),
  (1, 'sales_rep',    'guardrail:edit',        'deny',  'company'), -- 销售链不得改护栏
  (1, 'sales_rep',    'risk_gate:edit',        'deny',  'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 默认生效护栏策略种子（承诺类强制人工审定 = 硬规则；对外发送动作默认 ask）
INSERT INTO agent_policy (org_id, code, tool, decision, is_hard_rule, note, conditions) VALUES
  (1, 'commit_requires_review',  'commit_action',    'ask',  true,  '承诺类动作强制人工审定（M7 门控，不可降级）', '{"tier":"commit"}'),
  (1, 'outbound_send_confirm',   'external_send',    'ask',  true,  '对外发送/出站动作执行前强制确认',                 '{}'),
  (1, 'bulk_delete_approval',    'bulk_delete',      'ask',  false, '批量删除需审批 + 软删除留快照整轮回滚',           '{}')
ON CONFLICT (org_id, code) DO NOTHING;

-- ============================================================================
-- Migration 0017 — 飞书集成 + 出站 + 临时密码直发 + 二次因子（WP-16 / M10-01/02/03、M9-05）
-- feishu_event：出站/入站消息留痕 + 幂等（message_id/event_id → dedupe_key 部分唯一）。仅存摘要+回链，
--   不含客户 PII 全文 / 不含明文密码（临时密码经机器人私聊直发本人，事件只记"已投递"不含明文）。
-- icap_verify_challenge：admin/gm/owner 敏感操作一次性验证码（走飞书私聊下发）；仅存哈希、短 TTL、单次消费、限尝试。
-- 交付审计复用 agent_audit_event（0010 仅追加底座）。open_id 绑定列 icap_user.feishu_open_id 已在 0002。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 飞书消息事件（出站/入站留痕 + 幂等）------------------------------------
CREATE TABLE IF NOT EXISTS feishu_event (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id          int          NOT NULL DEFAULT 1,
  direction       varchar(8)   NOT NULL,                     -- inbound / outbound
  channel         varchar(20)  NOT NULL,                     -- group_webhook / bot_p2p
  kind            varchar(24)  NOT NULL,                     -- notify / temp_password / verify_code / inbound
  open_id         varchar(64),                               -- 收件/发件飞书身份（一一对应回 ICAP 用户）
  user_id         bigint,                                    -- →icap_user.id（逻辑引用）
  message_id      varchar(64),                               -- 飞书消息 ID（出站回执 / 入站幂等键）
  event_id        varchar(64),                               -- 飞书事件 ID（入站幂等键）
  dedupe_key      varchar(96),                               -- 幂等键（入站 event_id/message_id；出站 trace+kind）
  status          varchar(12)  NOT NULL DEFAULT 'pending',   -- pending / sent / failed / degraded / received
  content_digest  text,                                      -- 摘要（PII 已脱敏，非全文）
  link            text,                                       -- 回链（点开回 ICAP 鉴权看全文）
  error           text,                                       -- 失败原因（降级触发）
  trace_id        uuid,
  created_at      timestamptz  NOT NULL DEFAULT now(),
  updated_at      timestamptz  NOT NULL DEFAULT now(),
  delivered_at    timestamptz,
  deleted_at      timestamptz,
  CONSTRAINT chk_fe_direction CHECK (direction IN ('inbound','outbound')),
  CONSTRAINT chk_fe_channel CHECK (channel IN ('group_webhook','bot_p2p')),
  CONSTRAINT chk_fe_kind CHECK (kind IN ('notify','temp_password','verify_code','inbound')),
  CONSTRAINT chk_fe_status CHECK (status IN ('pending','sent','failed','degraded','received'))
);
-- 幂等：同组织同 dedupe_key 仅一条（入站重复事件不二次入库；出站重试可查回）
CREATE UNIQUE INDEX IF NOT EXISTS uq_feishu_dedupe ON feishu_event (org_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_feishu_user ON feishu_event (org_id, user_id, created_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_feishu_trace ON feishu_event (trace_id);
DROP TRIGGER IF EXISTS trg_feishu_event_updated ON feishu_event;
CREATE TRIGGER trg_feishu_event_updated BEFORE UPDATE ON feishu_event
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 敏感操作一次性验证码（M9-05 P1 二次因子；仅存哈希）----------------------
CREATE TABLE IF NOT EXISTS icap_verify_challenge (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id       int          NOT NULL DEFAULT 1,
  user_id      bigint       NOT NULL,                        -- →icap_user.id
  purpose      varchar(48)  NOT NULL,                        -- 敏感操作标识（如 password_reset / role_grant / won_confirm）
  code_hash    varchar(255) NOT NULL,                        -- 验证码哈希（不落明文）
  alg          varchar(16)  NOT NULL DEFAULT 'argon2id',
  attempts     int          NOT NULL DEFAULT 0,
  max_attempts int          NOT NULL DEFAULT 5,
  expires_at   timestamptz  NOT NULL,
  consumed_at  timestamptz,
  created_at   timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_vc_attempts CHECK (attempts >= 0 AND attempts <= max_attempts)
);
CREATE INDEX IF NOT EXISTS idx_vc_active ON icap_verify_challenge (org_id, user_id, purpose) WHERE consumed_at IS NULL;

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['feishu_event','icap_verify_challenge'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- ============================================================================
-- 能力种子
--   notify:send：手动出站（system_admin + 治理层）；系统触发通知由服务内部发送不受此约束。
--   password:reset：管理员重置发起入口（M9-04），销售/市场部经理限本部门、gm/owner/admin 全司。
--   feishu:bind：open_id 绑定维护（M10-01，仅 system_admin）。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'system_admin',     'notify:send',     'allow', 'company'),
  (1, 'gm',               'notify:send',     'allow', 'company'),
  (1, 'owner',            'notify:send',     'allow', 'company'),
  (1, 'system_admin',     'password:reset',  'allow', 'company'),
  (1, 'gm',               'password:reset',  'allow', 'company'),
  (1, 'owner',            'password:reset',  'allow', 'company'),
  (1, 'sales_manager',    'password:reset',  'allow', 'department'),
  (1, 'marketing_manager','password:reset',  'allow', 'department'),
  (1, 'system_admin',     'feishu:bind',     'allow', 'company'),
  (1, 'sales_rep',        'password:reset',  'deny',  'self')  -- 销售专员不得自助/越权重置（仅管理员发起）
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

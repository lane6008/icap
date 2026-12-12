-- ============================================================================
-- Migration 0013 — 首响/跟进草稿 + 通道合规 + 发件权限（WP-12 / M3-02-01/05、M6-07）
-- inquiry_draft：AI 首响/跟进草稿（tier info/commit、status 审核状态机、锚定 last_touch_ref、
--   引用溯源 knowledge_refs、发送留痕 sent_*、首响达标 first_response_* ）。100% 人工审定后方可发。
-- consent_record：通道许可（GDPR/CAN-SPAM opt-in/withdrawn），承诺/群发前置。
-- send_exception：发件白名单例外（须主管审批留痕，未过期方可越归属发送）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 首响/跟进草稿 ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS inquiry_draft (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  inquiry_id       bigint       NOT NULL REFERENCES inquiry(id),
  customer_id      bigint       REFERENCES customer(id),
  channel          varchar(32)  NOT NULL,                 -- email/whatsapp/facebook/instagram/linkedin/...（对齐 chk_inq_channel 子集）
  kind             varchar(20)  NOT NULL DEFAULT 'first_response', -- first_response/followup_2/followup_3/receipt
  tier             varchar(8)   NOT NULL DEFAULT 'info',  -- info/commit（承诺类强制人工审定 + 仅引用已验证知识）
  status           varchar(16)  NOT NULL DEFAULT 'pending_review', -- pending_review/approved/rejected/voided
  lang             varchar(16)  NOT NULL DEFAULT 'en',
  subject          varchar(255),
  body             text         NOT NULL DEFAULT '',
  knowledge_refs   jsonb        NOT NULL DEFAULT '[]',    -- 引用溯源：[{id,version,tier,commitment}]
  last_touch_ref   varchar(64),                           -- 二/三次跟进锚定最近一次已发送触达
  auto_receipt     boolean      NOT NULL DEFAULT false,   -- 渠道自动回执（即时、不计首响、无承诺）
  sendable         boolean      NOT NULL DEFAULT false,   -- 审定后计算：状态/门控/归属/通道综合
  owner_person_id  bigint,                                -- 收件归属快照（发件权限校验基准）
  created_by       bigint,
  created_agent    varchar(64),                           -- 首响 Agent 标识（mock，本阶段）
  reviewed_by      bigint,
  reviewed_at      timestamptz,
  review_reason    text,
  void_reason      text,
  sent_at          timestamptz,
  sent_message_id  varchar(64),                           -- 发送成功回执消息 ID（首响事实源自 message，不另立表）
  first_response_work_hours numeric,                      -- 锚点(有效询盘入库)→发送的工作小时（扣除红线挂起）
  first_response_sla_hours  numeric,                      -- 该询盘首响 SLA（A 级 4 / 其余 24 工作小时）
  first_response_met        boolean,                      -- 达标判定
  trace_id         varchar(64),
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT chk_draft_channel CHECK (channel IN
    ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward')),
  CONSTRAINT chk_draft_kind CHECK (kind IN ('first_response','followup_2','followup_3','receipt')),
  CONSTRAINT chk_draft_tier CHECK (tier IN ('info','commit')),
  CONSTRAINT chk_draft_status CHECK (status IN ('pending_review','approved','rejected','voided')),
  -- 硬门控：人工审定的草稿（approved）须有审者；自动回执（系统即时生成、不计首响）豁免
  CONSTRAINT chk_draft_reviewer CHECK (status <> 'approved' OR reviewed_by IS NOT NULL OR auto_receipt),
  -- 回执不得为承诺类（无价格/交期/认证承诺）
  CONSTRAINT chk_draft_receipt_no_commit CHECK (kind <> 'receipt' OR tier = 'info')
);
CREATE INDEX IF NOT EXISTS idx_draft_inquiry ON inquiry_draft (org_id, inquiry_id, created_at);
CREATE INDEX IF NOT EXISTS idx_draft_pending ON inquiry_draft (org_id, status, created_at) WHERE status = 'pending_review' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_draft_owner ON inquiry_draft (org_id, owner_person_id) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_draft_updated BEFORE UPDATE ON inquiry_draft
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 通道许可（GDPR/CAN-SPAM opt-in）---------------------------------------
CREATE TABLE IF NOT EXISTS consent_record (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  customer_id   bigint       REFERENCES customer(id),
  contact_id    bigint,                                   -- 逻辑引用 contact（不加 FK，允许已删联系人的许可留痕）
  channel       varchar(32)  NOT NULL,
  state         varchar(12)  NOT NULL,                    -- granted/withdrawn/unknown
  source        varchar(32),                              -- signup/email_reply/manual/platform
  evidence      text,                                     -- 许可证据（时间/出处）
  granted_at    timestamptz,
  withdrawn_at  timestamptz,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_consent_state CHECK (state IN ('granted','withdrawn','unknown'))
);
CREATE INDEX IF NOT EXISTS idx_consent_subject ON consent_record (org_id, customer_id, channel, state);
CREATE TRIGGER trg_consent_updated BEFORE UPDATE ON consent_record
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3) 发件白名单例外（M6-07：须主管审批留痕）--------------------------------
CREATE TABLE IF NOT EXISTS send_exception (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         int          NOT NULL DEFAULT 1,
  customer_id    bigint       NOT NULL REFERENCES customer(id),
  person_id      bigint       NOT NULL,                    -- 被授权可越归属发送的人
  approved_by    bigint,                                   -- 主管审批人（NULL 视为未批，发送拦截）
  approved_at    timestamptz,
  until_at       timestamptz,                              -- 例外到期（NULL=长期，慎用）
  reason         text,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_send_exception ON send_exception (org_id, customer_id, person_id) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_send_exception_updated BEFORE UPDATE ON send_exception
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inquiry_draft','consent_record','send_exception'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())', t);
  END LOOP;
END $$;

-- ============================================================================
-- 能力种子（首响/跟进：创建/审定/发送/查看 + 许可维护 + 例外审批）
-- 发件权限（M6-07）为业务层归属校验，独立于 RBAC 能力点；此处仅授操作入口。
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_rep',        'draft:create',    'allow', 'self'),
  (1, 'sales_rep',        'draft:send',      'allow', 'self'),
  (1, 'sales_rep',        'draft:view',      'allow', 'self'),
  (1, 'sales_supervisor', 'draft:view',      'allow', 'team'),
  (1, 'sales_manager',    'draft:view',      'allow', 'department'),
  (1, 'gm',               'draft:view',      'allow', 'company'),
  (1, 'owner',            'draft:view',      'allow', 'company'),
  (1, 'system_admin',     'draft:view',      'allow', 'company'),
  (1, 'sales_supervisor', 'draft:approve_commit', 'allow', 'team'), -- 承诺类强制主管及以上审定
  (1, 'sales_manager',    'draft:approve_commit', 'allow', 'department'),
  (1, 'gm',               'draft:approve_commit', 'allow', 'company'),
  (1, 'owner',            'draft:approve_commit', 'allow', 'company'),
  (1, 'sales_rep',        'consent:manage',  'allow', 'self'),
  (1, 'sales_supervisor', 'consent:manage',  'allow', 'team'),
  (1, 'marketing_manager','consent:manage',  'allow', 'company'),
  (1, 'sales_supervisor', 'draft:exception', 'allow', 'team'),  -- 白名单例外须主管审批
  (1, 'sales_manager',    'draft:exception', 'allow', 'department'),
  (1, 'gm',               'draft:exception', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

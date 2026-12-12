-- ============================================================================
-- Migration 0031 — 预警与建议：建议卡（WP-26 / M4-05，P2）
-- advisory：预警智能体按规则扫描产出的「建议卡」。人机协同边界（PRD 8.4）：
--   建议未确认采纳不产生任何业务动作；采纳/忽略均留痕（decided_* + agent_audit_event）。
--   detail 必附证据（指标值/阈值/来源口径），对应门禁「洞察/建议 100% 附来源」。
-- 同段扩展 review_queue queue_type 枚举（采纳建议卡生成的队列任务类型：
--   followup_prompt 催跟进 / rule_review 规则评审 / price_review 价格评审）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 建议卡 ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS advisory (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id           int          NOT NULL DEFAULT 1,
  kind             varchar(24)  NOT NULL,                  -- sla_breach/stage_stall/load_imbalance/win_rate_drop/channel_quality
  ref_type         varchar(16)  NOT NULL,                  -- inquiry/customer/person/channel/org
  ref_id           bigint,                                 -- 关联对象主键（org 级为 NULL）
  ref_key          varchar(64),                            -- 文本锚（渠道码等无主键对象）
  ref_label        varchar(200),                           -- 生成时的对象摘要（展示用，不随对象改名漂移）
  title            varchar(200) NOT NULL,
  detail           jsonb        NOT NULL DEFAULT '{}',     -- 证据：指标值/阈值/来源（100% 附来源）
  confidence       numeric(4,3),                           -- 0–1
  suggested_action varchar(20)  NOT NULL,                  -- reassign/recall/rule_review/price_review/followup_prompt
  action_payload   jsonb        NOT NULL DEFAULT '{}',     -- 执行参数（目标人/队列引用询盘等）
  status           varchar(12)  NOT NULL DEFAULT 'pending',-- pending/adopted/dismissed
  decided_by       bigint,                                 -- 采纳/忽略操作人 icap_user.id
  decided_at       timestamptz,
  decide_note      text,
  outcome          jsonb,                                  -- 采纳执行结果（新归属/队列项编号等）
  trace_id         varchar(64),
  created_at       timestamptz  NOT NULL DEFAULT now(),
  updated_at       timestamptz  NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT chk_adv_kind CHECK (kind IN
    ('sla_breach','stage_stall','load_imbalance','win_rate_drop','channel_quality')),
  CONSTRAINT chk_adv_ref CHECK (ref_type IN ('inquiry','customer','person','channel','org')),
  CONSTRAINT chk_adv_action CHECK (suggested_action IN
    ('reassign','recall','rule_review','price_review','followup_prompt')),
  CONSTRAINT chk_adv_status CHECK (status IN ('pending','adopted','dismissed')),
  CONSTRAINT chk_adv_conf CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1))
);
-- 同一对象同类建议未决期间不重复生成（NULL 锚以 0/'' 归一参与唯一）
CREATE UNIQUE INDEX IF NOT EXISTS uq_adv_open
  ON advisory (org_id, kind, ref_type, COALESCE(ref_id, 0), COALESCE(ref_key, ''))
  WHERE status = 'pending' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_adv_list ON advisory (org_id, status, created_at DESC);
CREATE TRIGGER trg_advisory_updated BEFORE UPDATE ON advisory
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) review_queue 队列类型扩展（建议卡采纳后的任务类型） ----------------------
ALTER TABLE review_queue DROP CONSTRAINT IF EXISTS chk_rq_type;
ALTER TABLE review_queue ADD CONSTRAINT chk_rq_type CHECK (queue_type IN
  ('low_confidence_triage','dedup_review','missing_elements','reject_appeal','level_fix',
   'diligence_review','draft_review','countersign','pia_task','recycle_confirm',
   'followup_prompt','rule_review','price_review'));

-- 3) 授权 + RLS ---------------------------------------------------------------
DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON advisory TO icap_app';
  EXECUTE 'ALTER TABLE advisory ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS org_isolation ON advisory';
  EXECUTE 'CREATE POLICY org_isolation ON advisory USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())';
END $$;

-- 4) 能力种子 -----------------------------------------------------------------
--   advisory:view 查看建议卡；advisory:decide 生成/采纳/忽略（仅管理层，销售业务不参与判定）。
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager','advisory:view',  'allow', 'company'),
  (1, 'ops_specialist',   'advisory:view',  'allow', 'company'),
  (1, 'sales_supervisor', 'advisory:view',  'allow', 'team'),
  (1, 'sales_manager',    'advisory:view',  'allow', 'department'),
  (1, 'gm',               'advisory:view',  'allow', 'company'),
  (1, 'owner',            'advisory:view',  'allow', 'company'),
  (1, 'system_admin',     'advisory:view',  'allow', 'company'),
  (1, 'marketing_manager','advisory:decide','allow', 'company'),
  (1, 'sales_manager',    'advisory:decide','allow', 'department'),
  (1, 'gm',               'advisory:decide','allow', 'company'),
  (1, 'owner',            'advisory:decide','allow', 'company'),
  (1, 'system_admin',     'advisory:decide','allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO UPDATE SET effect = EXCLUDED.effect, scope = EXCLUDED.scope;

-- 5) 字段注释 -----------------------------------------------------------------
COMMENT ON TABLE advisory IS
  '预警与建议卡（M4-05）：规则扫描生成，人工确认采纳后才执行改派/回收/入队等动作；未采纳不产生任何业务动作';
COMMENT ON COLUMN advisory.kind IS '预警类型：sla_breach 首响超时 / stage_stall 阶段停滞 / load_imbalance 负载失衡 / win_rate_drop 赢单率异常 / channel_quality 渠道质量下滑';
COMMENT ON COLUMN advisory.ref_type IS '对象类型：inquiry/customer/person/channel/org（DB CHECK）';
COMMENT ON COLUMN advisory.ref_id IS '对象主键（按 ref_type 指向对应表 id）；org 级为 NULL';
COMMENT ON COLUMN advisory.ref_key IS '文本锚（渠道码等无主键对象），与 ref_id 二选一';
COMMENT ON COLUMN advisory.ref_label IS '生成时的对象摘要文字（展示用冗余，不随对象改名漂移）';
COMMENT ON COLUMN advisory.title IS '一句话预警标题（含对象与指标，中文）';
COMMENT ON COLUMN advisory.detail IS '证据 jsonb：指标值/阈值/来源口径（门禁：建议 100% 附来源）';
COMMENT ON COLUMN advisory.confidence IS '置信度 0–1；低于 0.5 不建议采纳';
COMMENT ON COLUMN advisory.suggested_action IS '建议动作：reassign 改派 / recall 回收公海 / rule_review 规则评审 / price_review 价格评审 / followup_prompt 催跟进（DB CHECK）';
COMMENT ON COLUMN advisory.action_payload IS '执行参数 jsonb（targetPersonId=person.id、inquiryId=队列引用询盘等）';
COMMENT ON COLUMN advisory.status IS 'pending 待确认 / adopted 已采纳 / dismissed 已忽略（DB CHECK）';
COMMENT ON COLUMN advisory.decided_by IS '采纳/忽略操作人 icap_user(id)';
COMMENT ON COLUMN advisory.decided_at IS '决策时间';
COMMENT ON COLUMN advisory.decide_note IS '采纳备注或忽略理由（忽略必填）';
COMMENT ON COLUMN advisory.outcome IS '采纳执行结果 jsonb：动作、新归属、生成的队列项编号等留痕';
COMMENT ON COLUMN advisory.trace_id IS '全链路追踪 ID（与 agent_audit_event.trace_id 串联）';

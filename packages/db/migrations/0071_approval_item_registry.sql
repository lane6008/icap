-- ============================================================================
-- Migration 0071 — M6-10 升级为「审批规则·委托事项唯一定义入口」：
--   approval_item 增执行关联列（enforcer_key / rules / mandatory / ref / legacy_deleg_id）
--   + 15 内置行回填 + M6-06 event_delegation 存量并表（用户 2026-12-21 定）。
-- 背景：V1.0（0070）台账只是"人读定义层"，各执行点读源散落在代码常量（报价阈值）、
--   event_delegation（发送门/成交确认）等处。V2.0 定调：
--   · 业务执行必读本表——执行点按 enforcer_key 实时取行的 enabled/rules/委托行；
--   · 阈值可配 + 铁律锁死——rules jsonb 承载可配参数（如报价档位阈值），审批人合法性
--     纪律（非自决禁自确认、严格上级、三方分离、PIA）恒定在代码，不受台账控制；
--   · 停用=跳过+告警留痕——可停内置行 enabled=false 时执行点跳过该闸门并出告警入审计；
--     合规强制行 mandatory=true 锁死 enabled 恒真（DB CHECK 兜底，页面/接口不可停）；
--   · M6-06 收编退役——event_delegation 存量委托并为本表 kind=delegation 行
--     （send_auth→send.override、deal_confirm→won.confirm），icap_user.delegated_confirmer_id
--     保留为派生快照列、写源改由 M6-10 委托行联动（won 执行链零改动）；旧表退役只读留档。
-- 纪律：enforcer_key 仅系统内置行由本迁移回填，页面不可填改；委托行 ref_type/ref_id
--   承接 send_auth 的客户范围口径；legacy_deleg_id 记录并表来源行，幂等防重与对账用。
-- 运行身份：属主。幂等（ADD COLUMN IF NOT EXISTS / DROP+ADD CONSTRAINT / NOT EXISTS 守卫）。
-- ============================================================================

-- 1) 新列 -------------------------------------------------------------------
ALTER TABLE approval_item
  ADD COLUMN IF NOT EXISTS enforcer_key    varchar(64),
  ADD COLUMN IF NOT EXISTS rules           jsonb,
  ADD COLUMN IF NOT EXISTS mandatory       boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ref_type        varchar(32),
  ADD COLUMN IF NOT EXISTS ref_id          bigint,
  ADD COLUMN IF NOT EXISTS legacy_deleg_id bigint;

-- 2) 约束/索引 ---------------------------------------------------------------
-- 执行点关联键全库唯一（仅内置行回填；软删行不占位）
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_enforcer ON approval_item (org_id, enforcer_key)
  WHERE deleted_at IS NULL AND enforcer_key IS NOT NULL;
-- 并表来源行唯一（同一 event_delegation 行只并一次）
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_legacy ON approval_item (org_id, legacy_deleg_id)
  WHERE deleted_at IS NULL AND legacy_deleg_id IS NOT NULL;
-- 强制行 enabled 锁死：mandatory=true 的行不得停用（DB 兜底，接口/页面再校验）
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_mandatory;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_mandatory CHECK (mandatory = false OR enabled = true);
-- rules 只收对象形态（值域校验在 domain registry 层）
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_rules;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_rules CHECK (rules IS NULL OR jsonb_typeof(rules) = 'object');
-- ref 范围列仅委托行可携带（send_auth 并表行＝customer 范围授权）
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_ref;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_ref CHECK (kind = 'delegation' OR (ref_type IS NULL AND ref_id IS NULL));
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_deleg_ref;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_deleg_ref CHECK (kind <> 'delegation' OR ref_type IS NULL OR ref_id IS NOT NULL);
-- 同一范围内的生效委托唯一：原 uq_ai_deleg 不含 ref 维度，会误拦同一对人多客户授权；重建含范围
DROP INDEX IF EXISTS uq_ai_deleg;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_deleg ON approval_item (org_id, target_item_id, delegator_id, delegatee_id, COALESCE(ref_id, 0))
  WHERE deleted_at IS NULL AND kind = 'delegation' AND enabled;
-- 事项名唯一仅限审批/会签行：委托行名称由锚定事项自动命名（0070 误把委托行也纳入 uq_ai_name，
--   同一事项挂第二条委托必撞索引），重建排除委托行
DROP INDEX IF EXISTS uq_ai_name;
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_name ON approval_item (org_id, kind, name)
  WHERE deleted_at IS NULL AND kind <> 'delegation';

-- 3) 新列注释（db:comments:check 全列口径）-----------------------------------
COMMENT ON COLUMN approval_item.enforcer_key IS '执行点关联键（唯一定义入口的机器锚点：quotation.tier / send.override / won.confirm 等 15 个内置值，见 domain/approval/registry；仅本迁移回填内置行，页面不可填改，手工行恒 NULL）';
COMMENT ON COLUMN approval_item.rules IS '可配执行参数（jsonb 对象，由各执行点实时读取，如报价档位阈值 discountSelfMax/amountGmMinUsd；值域与默认值在 domain registry 定义；NULL＝该事项无可配参数，用代码默认）';
COMMENT ON COLUMN approval_item.mandatory IS '合规强制行：true＝enabled 锁死不可停用（chk_ai_mandatory 兜底，如首响100%人工审定、财务必签、PIA 联签）；false＝内置行停用＝执行点跳过该闸门并告警留痕，手工行可自由停用';
COMMENT ON COLUMN approval_item.ref_type IS '委托生效范围类型（仅委托行，承接 0063 send_auth 口径：''customer''＝越归属发件按客户授权；NULL＝对该事项全局生效）';
COMMENT ON COLUMN approval_item.ref_id IS '委托生效范围编号（ref_type 对应实体 id，如 customer(id)；仅委托行）';
COMMENT ON COLUMN approval_item.legacy_deleg_id IS '并表来源 event_delegation.id（0071 收编 M6-06 存量委托的一次性血缘标记，幂等防重与对账用；新登记行恒 NULL）';

-- 4) 内置 15 行回填 enforcer_key / rules / mandatory（按 类型+名称 锚定，可重跑）
-- mandatory 名单（合规强制，不可停）：draft.review / won.confirm / send.override /
--   sg_rule.change / sg_rule.countersign / quotation.countersign.finance / quotation.countersign.product /
--   compliance.block_manual / pia.joint_sign；其余 6 行可停（停用=跳过+告警留痕）。
UPDATE approval_item a SET
  enforcer_key = seed.enforcer_key,
  rules        = seed.rules,
  mandatory    = seed.mandatory
FROM (VALUES
  ('approval',    '报价分级审批',           'quotation.tier',
      jsonb_build_object('discountSelfMax', 0.05, 'discountSupervisorMax', 0.10, 'amountGmMinUsd', 50000, 'highRiskPayments', '["high","extreme"]'::jsonb, 'taxInclusiveUplift', true),
      false),
  ('approval',    '风控闸门阈值变更审批',   'risk_gate.change',               NULL, false),
  ('approval',    '境外审核规则变更审批',   'sg_rule.change',                 NULL, true),
  ('approval',    '首响/跟进草稿人工审定',  'draft.review',                   NULL, true),
  ('approval',    '有效询盘审核改判',       'inquiry.adjudicate',             NULL, false),
  ('approval',    '背调结论复核',           'diligence.review',               NULL, false),
  ('approval',    '提交上级升级审批',       'escalation.chain',               NULL, false),
  ('approval',    '公海回收确认',           'sea.recycle_confirm',            NULL, false),
  ('approval',    '成交确认（赢单拍定）',   'won.confirm',                    NULL, true),
  ('approval',    '越归属发件例外审批',     'send.override',                  NULL, true),
  ('countersign', '财务会签',               'quotation.countersign.finance',
      jsonb_build_object('signerFunction', 'finance', 'applyTo', 'all'), true),
  ('countersign', '产品会签',               'quotation.countersign.product',
      jsonb_build_object('signerFunction', 'product', 'applyTo', 'non_standard'), true),
  ('countersign', '技术法务会签',           'compliance.block_manual',        NULL, true),
  ('countersign', 'PIA 联签（跨境上线门禁）', 'pia.joint_sign',               NULL, true),
  ('countersign', '境外规则变更会签',       'sg_rule.countersign',            NULL, true)
) AS seed(kind, name, enforcer_key, rules, mandatory)
WHERE a.org_id = 1 AND a.kind = seed.kind AND a.name = seed.name AND a.builtin AND a.deleted_at IS NULL;

-- 5) M6-06 event_delegation 存量并表为委托行（幂等：legacy_deleg_id 血缘防重）
--    matter→锚定事项：send_auth→send.override 行、deal_confirm→won.confirm 行；
--    status→enabled：active→true（生效中）、revoked→false（已撤销留痕）；ref 照搬。
INSERT INTO approval_item (org_id, kind, name, target_item_id, delegator_id, delegatee_id,
                           reason, until_at, enabled, builtin, note, created_by, created_at, updated_at,
                           ref_type, ref_id, legacy_deleg_id)
SELECT e.org_id, 'delegation', t.name, t.id, e.delegator_id, e.delegatee_id,
       e.reason, e.until_at, (e.status = 'active'), false,
       '由 M6-06 事件委托并表（matter=' || e.matter || '，原记录 #' || e.id || '）',
       e.created_by, e.created_at, now(),
       e.ref_type, e.ref_id, e.id
FROM event_delegation e
JOIN approval_item t ON t.org_id = e.org_id AND t.deleted_at IS NULL AND t.builtin
  AND t.enforcer_key = CASE e.matter WHEN 'send_auth' THEN 'send.override' WHEN 'deal_confirm' THEN 'won.confirm' END
WHERE e.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM approval_item x
     WHERE x.org_id = e.org_id AND x.kind = 'delegation' AND x.legacy_deleg_id = e.id AND x.deleted_at IS NULL
  );

DO $$
BEGIN
  RAISE NOTICE '0071: approval_item 执行关联回填 % 行（mandatory %），并表委托 % 行',
    (SELECT count(*) FROM approval_item WHERE enforcer_key IS NOT NULL AND deleted_at IS NULL),
    (SELECT count(*) FROM approval_item WHERE mandatory AND deleted_at IS NULL),
    (SELECT count(*) FROM approval_item WHERE legacy_deleg_id IS NOT NULL AND deleted_at IS NULL);
END $$;

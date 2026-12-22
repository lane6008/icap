-- ============================================================================
-- Migration 0072 — M6-10 从「阈值可配台账」升级为「唯一执行规则定义」：
--   把 approval_item 内置 15 行的 rules 由 0071 扁平参数重构为受治理的结构化定义
--   { when: {…触发参数}, then: '<GateAction>' }，执行点运行时读它决定「触发条件 + 执行动作」
--   ——改这里＝改行为（用户 2026-12-22 定）。
-- 背景：0071 只做到"阈值可配 + 铁律锁在代码"，触发条件（when）与执行动作（then）仍硬编码。
--   V2.1 定调：
--   · 受治理词表——then 只能取固定枚举（domain/approval/enforcer-spec GATE_ACTIONS），
--     when 只能取该执行点声明的类型化字段；非任意 DSL（值域在 domain 层，DB 只锁形状+动作枚举）。
--   · 铁律只读锁定——合规强制行（mandatory）的 then 由 domain 词表锁死（如分档→审批链、
--     草稿人工审定、红线拦截），页面不可改动作；本迁移仍回填其缺省 then 供执行侧实时读。
--   · 手工行必须绑执行点——不再有无执行点的纯说明行（chk_ai_bind_enforcer 兜底，服务层先行校验）。
-- 纪律：历史迁移（0071 及以前）不可改写；本迁移幂等（UPDATE 按 类型+名称 锚定内置行、
--   DROP+ADD CONSTRAINT）。domain 读侧仍兼容 0071 扁平形状（normalizeEnforcerDefinition），
--   但落库自本迁移起恒为 {when, then}（chk_ai_rules_shape 强制）。
-- 运行身份：属主。
-- ============================================================================

-- 1) 内置 15 行 rules 重构为 {when, then}（可重跑；then 取 domain ENFORCER_SPECS.thenDefault）
UPDATE approval_item a SET
  rules = seed.rules
FROM (VALUES
  ('approval',    '报价分级审批',
      jsonb_build_object('when', jsonb_build_object('discountSelfMax', 0.05, 'discountSupervisorMax', 0.10, 'amountGmMinUsd', 50000, 'highRiskPayments', '["high","extreme"]'::jsonb, 'taxInclusiveUplift', true), 'then', 'require_approval')),
  ('approval',    '风控闸门阈值变更审批',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_approval')),
  ('approval',    '境外审核规则变更审批',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_approval')),
  ('approval',    '首响/跟进草稿人工审定',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_manual_review')),
  ('approval',    '有效询盘审核改判',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_manual_review')),
  ('approval',    '背调结论复核',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_manual_review')),
  ('approval',    '提交上级升级审批',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'escalate')),
  ('approval',    '公海回收确认',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_manual_review')),
  ('approval',    '成交确认（赢单拍定）',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_approval')),
  ('approval',    '越归属发件例外审批',
      jsonb_build_object('when', jsonb_build_object('scope', 'customer'), 'then', 'require_approval')),
  ('countersign', '财务会签',
      jsonb_build_object('when', jsonb_build_object('signerFunction', 'finance', 'applyTo', 'all'), 'then', 'require_countersign')),
  ('countersign', '产品会签',
      jsonb_build_object('when', jsonb_build_object('signerFunction', 'product', 'applyTo', 'non_standard'), 'then', 'require_countersign')),
  ('countersign', '技术法务会签',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'block')),
  ('countersign', 'PIA 联签（跨境上线门禁）',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_joint_sign')),
  ('countersign', '境外规则变更会签',
      jsonb_build_object('when', '{}'::jsonb, 'then', 'require_countersign'))
) AS seed(kind, name, rules)
WHERE a.org_id = 1 AND a.kind = seed.kind AND a.name = seed.name AND a.builtin AND a.deleted_at IS NULL;

-- 2) 结构化形状 CHECK（值域在 domain 层；DB 锁形状 + then 动作枚举，向后 0071 扁平自此退役）
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_rules_shape;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_rules_shape CHECK (
  rules IS NULL OR (
    jsonb_typeof(rules) = 'object'
    AND jsonb_typeof(rules -> 'when') = 'object'
    AND jsonb_typeof(rules -> 'then') = 'string'
    AND (rules ->> 'then') IN (
      'self_decide', 'require_approval', 'require_countersign', 'require_joint_sign',
      'require_manual_review', 'escalate', 'block', 'auto_apply', 'skip'
    )
  )
);

-- 3) 手工行必须绑执行点：不再有无执行点的纯说明行（委托行除外，其锚定 target_item）
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_bind_enforcer;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_bind_enforcer CHECK (
  kind = 'delegation' OR enforcer_key IS NOT NULL
);

-- 4) 列注释更新（rules 语义从"可配参数"升级为"结构化执行定义"）
COMMENT ON COLUMN approval_item.rules IS '结构化执行定义（jsonb：{ when: {…类型化触发参数}, then: ''<GateAction>'' }，执行点运行时实时读取决定触发条件与执行动作——改这里＝改行为；值域/默认/铁律锁定见 domain/approval/enforcer-spec；NULL＝委托行不携带，锚定 target_item 的执行定义）';

DO $$
BEGIN
  RAISE NOTICE '0072: approval_item 结构化定义回填 % 行（then 齐备 % 行），无执行点非委托行 % 行',
    (SELECT count(*) FROM approval_item WHERE enforcer_key IS NOT NULL AND deleted_at IS NULL),
    (SELECT count(*) FROM approval_item WHERE rules ? 'then' AND deleted_at IS NULL),
    (SELECT count(*) FROM approval_item WHERE kind <> 'delegation' AND enforcer_key IS NULL AND deleted_at IS NULL);
END $$;

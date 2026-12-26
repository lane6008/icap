-- ============================================================================
-- Migration 0082 — M6-10 审批与会签「按 S1-S8 分组 + 人员指定」定改造（用户 2026-12-25 定）：
--   ① approval_item 增 stage（漏斗归属 S1..S8/LOST/GOV，供 M6-10-02 列表分组）与
--      approver_person_ids（审批人 jsonb 数组，仅台账；会签人沿用 signer_person_ids）；
--   ② 全部事项改为系统内置：取消「添加审批事项 / 添加会签」入口（前端移除），仅列表行内修改；
--   ③ 补齐 S1-S8 全清单：新增 7 个业界常见事项为内置行（纯台账定义，暂不接执行点消费）。
-- 纪律：历史迁移不可改写；本迁移幂等（ADD COLUMN IF NOT EXISTS / DROP+ADD CONSTRAINT / NOT EXISTS 守卫）。
--   新增执行点键须三处同步：本迁移 seed、domain/approval/registry.ts ENFORCER_KEYS、enforcer-spec.ts ENFORCER_SPECS、
--   前端 labels.ts enforcer_text 中文映射。运行身份：属主。
-- ============================================================================

-- 1) 新列 -------------------------------------------------------------------
ALTER TABLE approval_item
  ADD COLUMN IF NOT EXISTS stage               varchar(8),
  ADD COLUMN IF NOT EXISTS approver_person_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 2) 约束 -------------------------------------------------------------------
-- stage 值域：S1..S8 漏斗阶段 / LOST 丢单 / GOV 跨阶段治理；委托行不带 stage（NULL 允许）
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_stage;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_stage CHECK (
  stage IS NULL OR stage IN ('S1','S2','S3','S4','S5','S6','S7','S8','LOST','GOV')
);
-- 审批人 jsonb 数组（元素为 person.id 整数；仅台账，不参与执行鉴权）
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_approver_ids;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_approver_ids CHECK (jsonb_typeof(approver_person_ids) = 'array');
-- 注：chk_ai_stage_plain（非委托行必须有 stage）须待 stage 回填与新增完成后再添加，见第 6 节。

-- 3) 新列注释（db:comments:check 全列口径）-----------------------------------
COMMENT ON COLUMN approval_item.stage IS '漏斗归属阶段（S1 询盘采集/S2 询盘审核/S3 线索分派/S4 背调/S5 线索跟进/S6 报价/S7 寄样/S8 赢单/LOST 丢单/GOV 跨阶段治理）；M6-10-02 列表按此分组展开；委托行恒 NULL';
COMMENT ON COLUMN approval_item.approver_person_ids IS '审批人 person.id 数组（jsonb，仅台账：M6-10-02 行内「人员指定」维护，展示在列表/详情，不回写执行链鉴权；会签人另见 signer_person_ids）';

-- 4) 既有 16 内置行回填 stage（按 enforcer_key 锚定，幂等可重跑）---------------
UPDATE approval_item a SET stage = seed.stage
FROM (VALUES
  ('inquiry.adjudicate',          'S2'),
  ('sea.recycle_confirm',         'S3'),
  ('diligence.review',            'S4'),
  ('draft.review',                'S5'),
  ('send.override',               'S5'),
  ('quotation.tier',              'S6'),
  ('quotation.countersign.finance','S6'),
  ('quotation.countersign.product','S6'),
  ('compliance.block_manual',     'S6'),
  ('pi.countersign',              'S8'),
  ('won.confirm',                 'S8'),
  ('risk_gate.change',            'GOV'),
  ('sg_rule.change',              'GOV'),
  ('sg_rule.countersign',         'GOV'),
  ('pia.joint_sign',              'GOV'),
  ('escalation.chain',            'GOV')
) AS seed(enforcer_key, stage)
WHERE a.org_id = 1 AND a.kind <> 'delegation' AND a.enforcer_key = seed.enforcer_key AND a.deleted_at IS NULL;

-- 5) 补齐 S1-S8 全清单：新增 7 个业界常见内置事项（纯台账，builtin=true，非强制可停）
--    rules 取 {when:{}, then:'<对应动作>'} 满足 chk_ai_rules_shape；enforcer_key 已在 domain 注册。
-- 列顺序：stage 紧随 name，与 VALUES 每行第 4 值对齐；不再重复末位 stage。
INSERT INTO approval_item (org_id, kind, name, stage, trigger_desc, chain_desc, exec_note, builtin, enforcer_key, rules, mandatory)
SELECT * FROM (VALUES
  (1, 'approval', '受限对象例外放行审批', 'S4',
   '背调/税则命中制裁、出口管制、黑名单红线冻结后，业务坚持开发时',
   '申请人与放行审批人分离；须法务 + 合规 + 总经理会签后放行（台账登记，执行暂按红线硬拦）',
   'M3-04 背调 / M3-05 报价（红线拦截）', true, 'restricted.release.approval',
   jsonb_build_object('when', '{}'::jsonb, 'then', 'require_approval'), false),
  (1, 'countersign', '汇率与贸易条款变更会签', 'S6',
   '报价含汇率敞口、或变更 Incoterm（FOB/CIF/DDP 等）导致责任与成本转移时',
   '财务核汇价与税费口径、单证核贸易条款、业务确认报价一致性（并行会签）',
   'M3-05 报价', true, 'price.term.countersign',
   jsonb_build_object('when', '{}'::jsonb, 'then', 'require_countersign'), false),
  (1, 'approval', '报价延期与退款折让特批', 'S6',
   '已批准报价需延长有效期、改价、或发生退款/折让例外时',
   '按金额档位重走审批链（主管→经理→总经理），退款须财务复核，历史版本不覆盖',
   'M3-05 报价（版本链）', true, 'quote.extend.approval',
   jsonb_build_object('when', '{}'::jsonb, 'then', 'require_approval'), false),
  (1, 'approval', '样品费用与运费审批', 'S7',
   '寄样决策通过后，样品货值或快递/运费超出门槛时',
   '货值/运费分档：门槛内销售主管自决留痕，超限升级经理/财务；全程可追溯',
   'M3-06 寄样', true, 'sample.cost.approval',
   jsonb_build_object('when', '{}'::jsonb, 'then', 'require_approval'), false),
  (1, 'approval', '样品失败回退重报价确认', 'S7',
   '客户实测样品失败、需 S7→S6 退回重报价时',
   '销售申报失败原因 + 主管确认（≤2 工作日）；不删历史版本与沟通记录',
   'M3-06 寄样 / M3-05 报价', true, 'sample.fail.review',
   jsonb_build_object('when', '{}'::jsonb, 'then', 'require_manual_review'), false),
  (1, 'countersign', '销售合同与框架协议会签', 'S8',
   '回签 PI/PO 之外另需签署销售合同或年度框架协议时',
   '业务 + 法务 + 财务 + 总经理并行会签（大额/非标条款），任一否决整单退回',
   'M3-07 赢单 / ERP 移交', true, 'contract.countersign',
   jsonb_build_object('when', '{}'::jsonb, 'then', 'require_countersign'), false),
  (1, 'approval', '客户信用额度与授信审批', 'S8',
   '客户要求账期/赊销，需核定信用额度时（赢单移交 ERP 后的履约前置）',
   '财务核信用 + 总经理批准额度与账期；确认人 ≠ 归属人 ≠ 申报人（三方分离）',
   'M3-07 赢单 / ERP 移交', true, 'credit.grant.approval',
   jsonb_build_object('when', '{}'::jsonb, 'then', 'require_approval'), false)
) AS seed(org_id, kind, name, stage, trigger_desc, chain_desc, exec_note, builtin, enforcer_key, rules, mandatory)
WHERE NOT EXISTS (
  SELECT 1 FROM approval_item a
   WHERE a.org_id = seed.org_id AND a.kind = seed.kind AND a.name = seed.name AND a.deleted_at IS NULL
);

-- 6) 非委托行必须有 stage（列表按阶段分组依赖它）；回填与新增均完成后再校验；委托行 stage 恒 NULL
ALTER TABLE approval_item DROP CONSTRAINT IF EXISTS chk_ai_stage_plain;
ALTER TABLE approval_item ADD CONSTRAINT chk_ai_stage_plain CHECK (kind = 'delegation' OR stage IS NOT NULL);

DO $$
BEGIN
  RAISE NOTICE '0082: approval_item 内置事项 % 行（有 stage % / 缺 stage 非委托 %），审批人行 %',
    (SELECT count(*) FROM approval_item WHERE kind <> 'delegation' AND deleted_at IS NULL),
    (SELECT count(*) FROM approval_item WHERE kind <> 'delegation' AND stage IS NOT NULL AND deleted_at IS NULL),
    (SELECT count(*) FROM approval_item WHERE kind <> 'delegation' AND stage IS NULL AND deleted_at IS NULL),
    (SELECT count(*) FROM approval_item WHERE kind <> 'delegation' AND jsonb_array_length(approver_person_ids) > 0 AND deleted_at IS NULL);
END $$;

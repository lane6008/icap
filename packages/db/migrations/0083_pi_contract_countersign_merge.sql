-- ============================================================================
-- Migration 0083 — M6-10 S8 会签事项合并：「PI会签」+「销售合同与框架协议会签」→「PI/合同会签」
-- （用户 2026-12-25 定）
--   ① 保留真实执行点 pi.countersign 台账行，名称改为「PI/合同会签」，触发场景/执行链说明合并覆盖 PI 与合同会签；
--      PI 四方并行会签执行链仍按 enforcer_key = 'pi.countersign' 实时读取本行（金额门槛、启停、委托逻辑不变）；
--   ② 原 contract.countersign 纯台账行软删除（deleted_at 留痕、enabled=false），列表不再单列；
--      其名下若有生效委托子行则同步停用（enabled=false）避免悬挂锚定，已撤销历史记录不动；
-- 纪律：不改表结构 / 列 / CHECK / 索引 / 注释，SDD §7.1/§7.2 体量不变；历史迁移不改写，幂等可重跑。
-- 运行身份：属主。
-- ============================================================================

-- 1) 保留并更新 pi.countersign 行为合并后的「PI/合同会签」 ----------------------
UPDATE approval_item
   SET name = 'PI/合同会签',
       trigger_desc = '归属人提交 PI 制作表单审核触发 PI 会签；或回签 PI/PO 之外另需签署销售合同、年度框架协议时',
       chain_desc = 'PI 会签：财务 / 法务 / 产品 / 总经理四方并行（全部放行生效、任一否决退回）；合同会签：业务 + 法务 + 财务 + 总经理并行会签（台账口径）',
       exec_note = 'M3-07 赢单（行内 PI修改）/ 销售合同签署（台账）',
       updated_at = now()
 WHERE org_id = 1
   AND kind = 'countersign'
   AND enforcer_key = 'pi.countersign'
   AND deleted_at IS NULL
   AND name <> 'PI/合同会签';

-- 2) 停用原合同会签行名下仍生效的委托子行（防止锚定行软删后委托悬空） -------------
UPDATE approval_item d
   SET enabled = false, updated_at = now()
  FROM approval_item c
 WHERE c.org_id = 1
   AND c.enforcer_key = 'contract.countersign'
   AND d.org_id = c.org_id
   AND d.kind = 'delegation'
   AND d.target_item_id = c.id
   AND d.deleted_at IS NULL
   AND d.enabled = true;

-- 3) 软删除原「销售合同与框架协议会签」纯台账行 ----------------------------------
UPDATE approval_item
   SET enabled = false, deleted_at = now(), updated_at = now()
 WHERE org_id = 1
   AND kind = 'countersign'
   AND enforcer_key = 'contract.countersign'
   AND deleted_at IS NULL;

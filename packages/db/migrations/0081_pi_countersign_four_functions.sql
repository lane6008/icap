-- ============================================================================
-- 0081_pi_countersign_four_functions.sql
-- PI 会签升级为「财务 / 法务 / 产品 / 总经理」四方并行会签（用户 2026-12-24 定）：
--   1) pi_countersign_node.signer_function CHECK 扩为 finance/legal/product/gm；
--   2) 放开「同一 PI 至多一条待决节点」的唯一约束：改为「同一 PI 同一职能至多一条
--      待决节点」，允许一次提交并行挂 4 个职能节点；四方全部放行 PI 才生效，
--      任一否决整单驳回（完成判定沿用既有「pending 计数=0 → approved」逻辑）；
--   3) 表/列注释同步四方口径。
-- 总经理（gm）节点被指人由服务层直接解析系统 gm 角色账号（缺位回落 owner），
--   不经 M5-04 台账登记；finance/legal/product 仍按 M5-04 quotation_signer 指定。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) signer_function CHECK 扩四方 --------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pi_cs_node_fn') THEN
    ALTER TABLE pi_countersign_node DROP CONSTRAINT chk_pi_cs_node_fn;
  END IF;
  ALTER TABLE pi_countersign_node
    ADD CONSTRAINT chk_pi_cs_node_fn CHECK (signer_function IN ('finance', 'legal', 'product', 'gm'));
END $$;

-- 2) 待决唯一约束：从「每 PI 一条 pending」放宽为「每 PI 每职能一条 pending」 ----
DROP INDEX IF EXISTS uq_pi_cs_node_pending;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pi_cs_node_pending_fn
  ON pi_countersign_node (org_id, pi_id, signer_function) WHERE status = 'pending';

-- 3) 内置台账行 when 收敛：M6-10「PI会签」行剔除旧 signerFunction 键（职能集合已固定四方） --
UPDATE approval_item
   SET rules = jsonb_set(rules, '{when}', ((rules->'when') - 'signerFunction'::text))
 WHERE org_id = 1
   AND enforcer_key = 'pi.countersign'
   AND deleted_at IS NULL
   AND rules ? 'when'
   AND rules->'when' ? 'signerFunction';

-- 4) 注释对齐 -----------------------------------------------------------------
COMMENT ON TABLE pi_countersign_node IS 'PI 会签节点表：每次 PI 提交会签固定生成财务/法务/产品/总经理四方待决节点（gm 职能解析系统总经理账号）；同一 PI 同一职能至多一条 pending，四方全部放行整单生效、任一否决整单驳回；决定纪律与报价会签一致';
COMMENT ON COLUMN pi_countersign_node.signer_function IS '会签职能：finance 财务 / legal 法务 / product 产品 / gm 总经理（四方并行，一次提交各生成一条待决节点）';
COMMENT ON COLUMN pi_countersign_node.seq IS '节点序号（同一 PI 内自增，四方节点按 财务→法务→产品→总经理 顺序编号）';
COMMENT ON COLUMN pi_countersign_node.assignee_user_id IS '被指会签人 icap_user(id)：finance/legal/product 取 M5-04 台账指定账号，gm 取系统总经理角色账号（缺位沿升级链/治理层兜底）';
COMMENT ON COLUMN pi_countersign_node.escalated IS '是否因指定会签人缺失而沿升级链（sales_manager→gm→owner）指派';

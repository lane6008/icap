-- ============================================================================
-- Migration 0059 — 报价审批模型重构：取消 duty_tag 职能标签，改为「产品类型 + 指定会签账号 + 飞书提醒」
-- 变更面（全链路移除 duty_tag，见计划「报价审批模型重构」）：
--   1) icap_user：删除 duty_tag 列 + chk_user_duty_tag + idx_user_duty_tag（受托确认人 delegated_confirmer_id 保留，属另一功能）。
--   2) quotation：新增 product_type（standard/non_standard），驱动会签需求。
--   3) approval_node：清历史 countersign 节点（旧 duty_tag 派单，均演示数据）；duty_tag → signer_function（finance/product）。
--   4) 新表 quotation_signer：按 function 指定会签 icap_user 账号（system_admin 在 M9-11 维护，复用 setting:edit）。
--   5) 能力：删除 identity:duty_tag:manage 的全部授予（双表）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) icap_user 去 duty_tag ---------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_user_duty_tag') THEN
    ALTER TABLE icap_user DROP CONSTRAINT chk_user_duty_tag;
  END IF;
END $$;
DROP INDEX IF EXISTS idx_user_duty_tag;
ALTER TABLE icap_user DROP COLUMN IF EXISTS duty_tag;

-- 2) quotation 增 product_type ----------------------------------------------
ALTER TABLE quotation
  ADD COLUMN IF NOT EXISTS product_type varchar(12) NOT NULL DEFAULT 'standard';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_quot_product_type') THEN
    ALTER TABLE quotation ADD CONSTRAINT chk_quot_product_type CHECK (product_type IN ('standard','non_standard'));
  END IF;
END $$;
COMMENT ON COLUMN quotation.product_type IS '产品类型：standard 标准品 / non_standard 非标（需定制）。standard 仅需财务会签；non_standard 追加产品会签（评估设计方案与核算成本）';

-- 3) approval_node：duty_tag → signer_function ------------------------------
-- 历史 countersign 节点系旧 duty_tag 派单产物（演示数据），新模型重生成，先清理避免列删除后语义悬挂。
DELETE FROM approval_node WHERE node_kind = 'countersign';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_node_duty') THEN
    ALTER TABLE approval_node DROP CONSTRAINT chk_node_duty;
  END IF;
END $$;
ALTER TABLE approval_node DROP COLUMN IF EXISTS duty_tag;
ALTER TABLE approval_node ADD COLUMN IF NOT EXISTS signer_function varchar(12);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_node_signer') THEN
    ALTER TABLE approval_node ADD CONSTRAINT chk_node_signer CHECK (
      (node_kind = 'countersign' AND signer_function IN ('finance','product'))
      OR (node_kind = 'supervisor' AND signer_function IS NULL)
    );
  END IF;
END $$;
COMMENT ON COLUMN approval_node.signer_function IS '会签职能：finance 财务（所有报价必签）/ product 产品（非标加签）；supervisor 节点必须为 NULL（DB CHECK 强制）';
COMMENT ON COLUMN approval_node.assignee_user_id IS '被指定的会签账号 icap_user(id)（取自 quotation_signer，或缺人升级后的目标）';

-- 4) 新表 quotation_signer（一行一个「职能 → 指定账号」映射）------------------
CREATE TABLE IF NOT EXISTS quotation_signer (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int          NOT NULL DEFAULT 1,
  "function" varchar(12)  NOT NULL,                     -- finance / product
  user_id    bigint       NOT NULL,                     -- 被指定的会签账号 icap_user(id)
  enabled    boolean      NOT NULL DEFAULT true,        -- 停用即不再派单给该账号
  note       text,
  created_at timestamptz  NOT NULL DEFAULT now(),
  updated_at timestamptz  NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT chk_qsig_function CHECK ("function" IN ('finance','product'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_qsig ON quotation_signer (org_id, "function", user_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_qsig_list ON quotation_signer (org_id, "function", enabled) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_qsig_updated BEFORE UPDATE ON quotation_signer
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON quotation_signer TO icap_app';
  EXECUTE 'ALTER TABLE quotation_signer ENABLE ROW LEVEL SECURITY';
  DROP POLICY IF EXISTS org_isolation ON quotation_signer;
  CREATE POLICY org_isolation ON quotation_signer USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());
END $$;

COMMENT ON TABLE quotation_signer IS
  '报价会签人指定（M9-11 系统设置可维护）：按职能（finance/product）指定 icap_user 账号；财务对所有报价必签，产品仅非标加签；缺指定账号运行时升级 sales_manager→gm→owner 并告警';
COMMENT ON COLUMN quotation_signer."function" IS '会签职能：finance 财务 / product 产品';
COMMENT ON COLUMN quotation_signer.user_id IS '被指定为该项会签人的系统账号（icap_user.id，需已登录系统；飞书提醒依赖其 feishu_open_id）';
COMMENT ON COLUMN quotation_signer.enabled IS '启用开关：停用则该账号不再被派单';

-- 4b) 种子（幂等 + 守卫：账号存在才插，缺库/未装演示数据即空表，运行时走升级兜底）
INSERT INTO quotation_signer (org_id, "function", user_id, note)
SELECT 1, 'finance', u.id, '演示：财务会签人'
  FROM icap_user u WHERE u.org_id = 1 AND u.username = 'wangwu' AND u.deleted_at IS NULL
ON CONFLICT (org_id, "function", user_id) WHERE deleted_at IS NULL DO NOTHING;
INSERT INTO quotation_signer (org_id, "function", user_id, note)
SELECT 1, 'product', u.id, '演示：产品会签人（非标加签）'
  FROM icap_user u WHERE u.org_id = 1 AND u.username = 'hushisan' AND u.deleted_at IS NULL
ON CONFLICT (org_id, "function", user_id) WHERE deleted_at IS NULL DO NOTHING;

-- 5) 删除 identity:duty_tag:manage 能力授予（双表）--------------------------
DELETE FROM icap_role_permission WHERE capability = 'identity:duty_tag:manage';
DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    DELETE FROM icap_role_permission_default WHERE capability = 'identity:duty_tag:manage';
  END IF;
END $$;

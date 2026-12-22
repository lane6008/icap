-- ============================================================================
-- 0060 报价会签人支持「系统外」会签（M9-11 表单改造）
-- 背景：原 quotation_signer 只能指定已开通系统的 icap_user 账号（user_id NOT NULL）。
--       实务中财务、产品经理 / 项目经理常不登录本系统，改由「部门 + 人名 + 飞书账号」登记，
--       提审时直接飞书私信会签、结论回录入系统。故本迁移把「会签人」扩展为两类：
--         1) kind='user'     ：系统内账号（沿用 user_id，下拉「编号 + 部门 + 人名」选择）；
--         2) kind='external' ：系统外人员（user_id 置空，改填 department / signer_name / feishu_account）。
-- 变更面（幂等，属主运行）：
--   1) quotation_signer：加 signer_kind / department / signer_name / feishu_account；
--      user_id 改可空；加 kind CHECK + 目标一致性 CHECK；重建 uq_qsig 表达式唯一索引
--      （系统内按 user_id、系统外按飞书账号去重）；同步列注释。
--   2) approval_node：加 external_signee jsonb（记外部会签人身份，供展示与结论回录）。
--   既有历史行全部视为 kind='user'（DEFAULT 'user' 自动回填），语义不变。
-- ============================================================================

-- 1) quotation_signer：两类会签人 -------------------------------------------
ALTER TABLE quotation_signer ADD COLUMN IF NOT EXISTS signer_kind    varchar(12) NOT NULL DEFAULT 'user';
ALTER TABLE quotation_signer ADD COLUMN IF NOT EXISTS department      varchar(80);
ALTER TABLE quotation_signer ADD COLUMN IF NOT EXISTS signer_name     varchar(80);
ALTER TABLE quotation_signer ADD COLUMN IF NOT EXISTS feishu_account  varchar(120);
ALTER TABLE quotation_signer ALTER COLUMN user_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_qsig_kind') THEN
    ALTER TABLE quotation_signer ADD CONSTRAINT chk_qsig_kind CHECK (signer_kind IN ('user', 'external'));
  END IF;
  -- 目标一致性：系统内必须有 user_id 且不填外部三要素；系统外必须无 user_id 且飞书账号必填
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_qsig_target') THEN
    ALTER TABLE quotation_signer ADD CONSTRAINT chk_qsig_target CHECK (
      (signer_kind = 'user'     AND user_id IS NOT NULL)
      OR
      (signer_kind = 'external' AND user_id IS NULL AND COALESCE(feishu_account, '') <> '')
    );
  END IF;
END $$;

-- 重建唯一索引：同 org + 职能下，系统内按 user_id、系统外按飞书账号（小写）各唯一
DROP INDEX IF EXISTS uq_qsig;
CREATE UNIQUE INDEX IF NOT EXISTS uq_qsig
  ON quotation_signer (org_id, "function", COALESCE(user_id::text, 'ext:' || lower(feishu_account)))
  WHERE deleted_at IS NULL;

COMMENT ON TABLE quotation_signer IS
  '报价会签人指定（M9-11 系统设置可维护）：按职能（finance/product）指定会签人，分系统内账号（user_id）与系统外人员（部门/人名/飞书账号）两类；财务对所有报价必签，产品仅非标加签；缺指定账号运行时升级 sales_manager→gm→owner 并告警';
COMMENT ON COLUMN quotation_signer.signer_kind IS '会签人类别：user 系统内账号（下拉选择，取 user_id）/ external 系统外人员（手填部门+人名+飞书账号）';
COMMENT ON COLUMN quotation_signer.user_id IS '系统内会签账号 icap_user.id（signer_kind=user 时非空；飞书提醒依赖其 feishu_open_id）';
COMMENT ON COLUMN quotation_signer.department IS '系统外会签人部门（signer_kind=external 时使用）';
COMMENT ON COLUMN quotation_signer.signer_name IS '系统外会签人姓名（signer_kind=external 时使用）';
COMMENT ON COLUMN quotation_signer.feishu_account IS '系统外会签人飞书账号 / open_id（signer_kind=external 时必填，会签经此飞书私信下发）';

-- 2) approval_node：记外部会签人身份 ----------------------------------------
ALTER TABLE approval_node ADD COLUMN IF NOT EXISTS external_signee jsonb;
COMMENT ON COLUMN approval_node.external_signee IS
  '系统外会签节点的被签人身份 {department,name,feishuAccount}（signer_kind=external 时写入，assignee_user_id 置空；结论由 gm/owner/system_admin 依飞书回复回录）';

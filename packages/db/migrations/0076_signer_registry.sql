-- ============================================================================
-- 0076 会签人登记（M9-11）与审批/会签授权会签人（M6-10）
-- 背景：M9-11 由原「报价会签人指定」升级为通用「会签人登记」，面向财务主管 / 法务 / 产品经理等岗位，
--       人员统一从 person 表选择，登记「部门 + 姓名 + 飞书账号 + 系统中会签事项」，不再区分系统内外；
--       M9-11 登记后进入 M6-10 会签人候选池，M6-10 会签事项上的授权与生效委托同步回显到 M9-11 列表。
-- 变更面（幂等，属主运行，expand-contract 不改旧派单读取列语义）：
--   1) quotation_signer：加 person_id（关联 person.id）、approval_item_id（关联会签事项 approval_item.id）；
--      存量行按 user_id → icap_user.person_id 与职能执行点回填；function CHECK 扩支持 legal（法务）；
--      唯一索引按「会签事项 + person」去重（无 person_id 的历史遗留行沿用原账号/飞书去重）；
--      内部 signer_kind / user_id 仍由服务层按 person 是否有关联启用账号自动写入，兼容既有报价/PI 派单链。
--   2) approval_item：加 signer_person_ids jsonb（M6-10 会签事项授权的人员 person.id 数组，默认 []）。
--   3) 清理「系统内 / 外部双模式」过时描述，更新表/列中文注释。
-- ============================================================================

-- 1) quotation_signer 扩展 ---------------------------------------------------
ALTER TABLE quotation_signer ADD COLUMN IF NOT EXISTS person_id integer;
ALTER TABLE quotation_signer ADD COLUMN IF NOT EXISTS approval_item_id bigint;

-- 存量回填：优先由 icap_user 取 person_id；由职能执行点取会签事项 id
UPDATE quotation_signer s
   SET person_id = u.person_id
  FROM icap_user u
 WHERE u.org_id = s.org_id AND u.id = s.user_id
   AND s.person_id IS NULL AND u.person_id IS NOT NULL;

UPDATE quotation_signer s
   SET approval_item_id = (
     SELECT a.id FROM approval_item a
      WHERE a.org_id = s.org_id AND a.deleted_at IS NULL
        AND a.enforcer_key = CASE s."function"
          WHEN 'finance' THEN 'quotation.countersign.finance'
          WHEN 'product' THEN 'quotation.countersign.product'
          ELSE NULL END
      ORDER BY a.id LIMIT 1
   )
 WHERE s.approval_item_id IS NULL;

ALTER TABLE quotation_signer DROP CONSTRAINT IF EXISTS chk_qsig_function;
ALTER TABLE quotation_signer ADD CONSTRAINT chk_qsig_function CHECK ("function" IN ('finance', 'product', 'legal'));

DROP INDEX IF EXISTS uq_qsig;
CREATE UNIQUE INDEX IF NOT EXISTS uq_qsig_person_item
  ON quotation_signer (org_id, COALESCE(approval_item_id, 0), "function", person_id)
  WHERE deleted_at IS NULL AND person_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_qsig_legacy_target
  ON quotation_signer (org_id, "function", COALESCE(user_id::text, 'ext:' || lower(feishu_account)))
  WHERE deleted_at IS NULL AND person_id IS NULL;

COMMENT ON TABLE quotation_signer IS
  '会签人登记（M9-11）：按系统中会签事项（approval_item_id）从 person 表选择人员（person_id）登记财务主管/法务/产品经理等会签人，记录部门/姓名/飞书账号；本页登记人员进入 M6-10 会签人候选池；内部 signer_kind/user_id 按 person 关联启用账号自动落库以兼容报价/PI 派单链';
COMMENT ON COLUMN quotation_signer.person_id IS '会签人员 person.id（M9-11 表单从 person 表选择，部门与姓名以其为准）';
COMMENT ON COLUMN quotation_signer.approval_item_id IS '会签事项 approval_item.id（kind=countersign 的系统中会签事项）';
COMMENT ON COLUMN quotation_signer.department IS '部门名称（默认取 person 所属 department.name 快照）';
COMMENT ON COLUMN quotation_signer.signer_name IS '会签人姓名（取 person.real_name 快照）';
COMMENT ON COLUMN quotation_signer.feishu_account IS '飞书账号 / open_id（表单选择姓名后自动带出关联账号 feishu_open_id，可修改或手填飞书号）';

-- 2) approval_item 会签授权会签人 ---------------------------------------------
ALTER TABLE approval_item ADD COLUMN IF NOT EXISTS signer_person_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_ai_signer_person_ids') THEN
    ALTER TABLE approval_item ADD CONSTRAINT chk_ai_signer_person_ids
      CHECK (jsonb_typeof(signer_person_ids) = 'array');
  END IF;
END $$;

COMMENT ON COLUMN approval_item.signer_person_ids IS
  'M6-10 会签事项指定的会签人员 person.id 数组（候选取自 M9-11 已登记启用人员池，M9-11 列表同步回显，不分系统内外）';

-- 3) 清理过时的内外部双模式描述 ----------------------------------------------
UPDATE approval_item
   SET chain_desc = REPLACE(chain_desc, '（系统内 / 外部双模式）', '')
 WHERE chain_desc LIKE '%系统内 / 外部双模式%';

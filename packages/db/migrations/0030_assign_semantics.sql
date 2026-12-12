-- ============================================================================
-- Migration 0030 — 分派/审批 ID 体系口径统一（person/user 语义清理）
-- ① assign_profile.person_id 与 assign_rule.target_person_id 实际都存 person.id
--   （loadCandidates 用 assign_profile.person_id 联 ownership.owner_person_id 计负载、
--   domain 定向固定人比对候选 personId），但 0004b 内联注释误写 →icap_user.id，
--   且演示种子第 16 段曾填 icap_user.id 导致定向规则固定人永不命中。此处立正口径；
--   种子与实库数据修复随 demo_seed.sql / 一次性脚本完成。
-- ② approval_node.assignee_person_id：运行时 #buildCountersigns 与种子存的一直是
--   icap_user.id（列名历史误称），按「字段带 user 存 icap_user.id、带 person 存
--   person.id」铁律改名为 assignee_user_id（该列无读取方，仅展示；service/seed/labels 已同步）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) approval_node 列改名（已改名则跳过） ------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'approval_node' AND column_name = 'assignee_person_id'
  ) THEN
    ALTER TABLE approval_node RENAME COLUMN assignee_person_id TO assignee_user_id;
  END IF;
END $$;

-- 2) 口径注释 ----------------------------------------------------------------
COMMENT ON COLUMN assign_profile.person_id IS
  '被画像人员 person(id)（HR 主数据，逻辑引用）；与 ownership.owner_person_id 同体系，负载联查/认领上限均按此口径';
COMMENT ON COLUMN assign_rule.target_person_id IS
  '定向规则固定目标 person(id)（逻辑引用）；与 assign_profile.person_id 同体系，域层按候选 personId 精确匹配，填 icap_user.id 将永不命中';
COMMENT ON COLUMN approval_node.assignee_user_id IS
  '实际指派处理人 icap_user(id)（duty_tag 派单命中或缺人升级后的目标）；原名 assignee_person_id 系历史误称，0030 改名';

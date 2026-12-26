-- ============================================================================
-- verify.sql — 数据库结构/约束/门禁断言（事务内执行，末尾 ROLLBACK 无残留）
-- WP-01 基线：扩展 / ICAP 角色 / 基础函数 / 人事只读。
-- 后续 WP 追加：RLS、投影守卫、赢单门禁、知识证据三级、部分唯一索引等断言。
-- ============================================================================
BEGIN;

-- 1) 三扩展已安装
DO $$
DECLARE e text;
BEGIN
  FOREACH e IN ARRAY ARRAY['vector','pgcrypto','pg_trgm'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = e) THEN
      RAISE EXCEPTION 'verify: 缺少扩展 %', e;
    END IF;
  END LOOP;
END $$;

-- 2) ICAP 角色存在且非超级用户
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['icap_app','icap_projection','icap_ownership_sync'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r AND rolsuper = false) THEN
      RAISE EXCEPTION 'verify: 角色 % 不存在或为超级用户', r;
    END IF;
  END LOOP;
END $$;

-- 3) 基础函数存在
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname IN ('set_updated_at','deny_audit_mutation','current_org_id')) THEN
    RAISE EXCEPTION 'verify: 基础函数缺失';
  END IF;
END $$;

-- 4) 人事表只读：icap_app 对 person 无写权限
DO $$
BEGIN
  IF has_table_privilege('icap_app','person','INSERT')
     OR has_table_privilege('icap_app','person','UPDATE')
     OR has_table_privilege('icap_app','person','DELETE') THEN
    RAISE EXCEPTION 'verify: icap_app 不应对 person 有写权限';
  END IF;
END $$;

-- 5) WP-02 身份族：表存在、10 角色（含 0080 signer 会签人）、RLS 开启、icap_app 可写 icap_user
DO $$
BEGIN
  IF to_regclass('public.icap_user') IS NULL OR to_regclass('public.icap_role_permission') IS NULL THEN
    RAISE EXCEPTION 'verify: WP-02 身份表缺失';
  END IF;
  IF (SELECT count(*) FROM icap_role) < 10 THEN
    RAISE EXCEPTION 'verify: 角色种子不足 10';
  END IF;
  -- 0080 会签人纳入系统内：signer 角色及其能力双表授权必须就位
  IF NOT EXISTS (SELECT 1 FROM icap_role WHERE code = 'signer') THEN
    RAISE EXCEPTION 'verify: signer（会签人）角色缺失（0080）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='signer' AND capability='countersign:decide' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: signer 缺 countersign:decide 授权';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission_default WHERE role_code='signer' AND capability='countersign:decide' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: signer 缺 countersign:decide 默认授权（恢复主表会被抹掉）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='icap_user' AND relrowsecurity) THEN
    RAISE EXCEPTION 'verify: icap_user 未启用 RLS';
  END IF;
  IF NOT has_table_privilege('icap_app','icap_user','INSERT') THEN
    RAISE EXCEPTION 'verify: icap_app 应对 icap_user 有写权限';
  END IF;
END $$;

-- 6) WP-02A 权限闭包：manager_user_id 列、icap_user_closure 表、build_user_closure 函数、icap_app 可执行
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name='icap_user' AND column_name='manager_user_id') THEN
    RAISE EXCEPTION 'verify: icap_user.manager_user_id 缺失（WP-02A）';
  END IF;
  IF to_regclass('public.icap_user_closure') IS NULL THEN
    RAISE EXCEPTION 'verify: icap_user_closure 表缺失（WP-02A）';
  END IF;
  IF to_regprocedure('build_user_closure(int)') IS NULL THEN
    RAISE EXCEPTION 'verify: build_user_closure(int) 函数缺失（WP-02A）';
  END IF;
  IF NOT has_function_privilege('icap_app','build_user_closure(int)','EXECUTE') THEN
    RAISE EXCEPTION 'verify: icap_app 应可执行 build_user_closure';
  END IF;
END $$;

-- 7) WP-03 工作日历：work_calendar 表/约束/RLS + calendar:edit 归业务口（0045：system_admin + 两部门经理）
DO $$
BEGIN
  IF to_regclass('public.work_calendar') IS NULL THEN
    RAISE EXCEPTION 'verify: work_calendar 表缺失（WP-03）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='work_calendar' AND relrowsecurity) THEN
    RAISE EXCEPTION 'verify: work_calendar 未启用 RLS';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM icap_role_permission
     WHERE role_code='system_admin' AND capability='calendar:edit' AND effect='allow'
  ) THEN
    RAISE EXCEPTION 'verify: system_admin 应有 calendar:edit 能力';
  END IF;
  -- 0045：calendar:view / calendar:edit 扩授市场部经理与销售部经理（工作日历＝唯一 SLA 计时基准，归业务口）
  IF NOT EXISTS (
    SELECT 1 FROM icap_role_permission
     WHERE role_code='marketing_manager' AND capability='calendar:edit' AND effect='allow'
  ) OR NOT EXISTS (
    SELECT 1 FROM icap_role_permission
     WHERE role_code='sales_manager' AND capability='calendar:edit' AND effect='allow'
  ) THEN
    RAISE EXCEPTION 'verify: 市场部经理与销售部经理应持有 calendar:edit（0045 业务口扩授）';
  END IF;
  IF EXISTS (
    SELECT 1 FROM icap_role_permission
     WHERE role_code IN ('sales_rep','sales_supervisor','ops_supervisor','ops_specialist') AND capability='calendar:edit'
  ) THEN
    RAISE EXCEPTION 'verify: 一线岗 / 运营岗不应持有 calendar:edit';
  END IF;
END $$;

-- 8) WP-04 采集：collection_source/inquiry_raw 存在、RLS、台账仅追加、幂等部分唯一索引、入库能力
DO $$
BEGIN
  IF to_regclass('public.collection_source') IS NULL OR to_regclass('public.inquiry_raw') IS NULL THEN
    RAISE EXCEPTION 'verify: WP-04 采集表缺失';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='inquiry_raw' AND relrowsecurity)
     OR NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='collection_source' AND relrowsecurity) THEN
    RAISE EXCEPTION 'verify: WP-04 采集表未启用 RLS';
  END IF;
  -- 台账只读：icap_app 无 UPDATE/DELETE，但有 SELECT/INSERT
  IF has_table_privilege('icap_app','inquiry_raw','UPDATE')
     OR has_table_privilege('icap_app','inquiry_raw','DELETE') THEN
    RAISE EXCEPTION 'verify: icap_app 不应对 inquiry_raw 有改删权限（仅追加台账）';
  END IF;
  IF NOT (has_table_privilege('icap_app','inquiry_raw','SELECT') AND has_table_privilege('icap_app','inquiry_raw','INSERT')) THEN
    RAISE EXCEPTION 'verify: icap_app 应对 inquiry_raw 有 SELECT/INSERT';
  END IF;
  -- 仅追加触发器存在
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
     WHERE c.relname='inquiry_raw' AND t.tgname='trg_inquiry_raw_append_only' AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'verify: inquiry_raw 仅追加触发器缺失';
  END IF;
  -- 幂等：部分唯一索引 uq_raw_ext
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='uq_raw_ext' AND relkind='i') THEN
    RAISE EXCEPTION 'verify: uq_raw_ext 部分唯一索引缺失';
  END IF;
  -- 采集入库能力
  IF NOT EXISTS (
    SELECT 1 FROM icap_role_permission
     WHERE role_code='ops_specialist' AND capability='inquiry:ingest' AND effect='allow'
  ) THEN
    RAISE EXCEPTION 'verify: ops_specialist 应有 inquiry:ingest 能力';
  END IF;
END $$;

-- 9) WP-05：三道关 + 分级 + 画像（customer/contact/ownership/inquiry/funnel_event/review_queue）
DO $$
DECLARE t text;
BEGIN
  -- 表存在
  FOREACH t IN ARRAY ARRAY['customer','contact','ownership','inquiry','funnel_event','review_queue'] LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE EXCEPTION 'verify: WP-05 表 % 缺失', t;
    END IF;
  END LOOP;
  -- 全部启用 RLS
  FOREACH t IN ARRAY ARRAY['customer','contact','ownership','inquiry','funnel_event','review_queue'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = t AND relrowsecurity) THEN
      RAISE EXCEPTION 'verify: WP-05 表 % 未启用 RLS', t;
    END IF;
  END LOOP;
  -- inquiry 部分唯一索引 uq_inquiry_ext（软删行不阻塞同键复活：谓词 WHERE deleted_at IS NULL AND external_ref IS NOT NULL）
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='uq_inquiry_ext' AND relkind='i') THEN
    RAISE EXCEPTION 'verify: uq_inquiry_ext 部分唯一索引缺失';
  END IF;
  IF (SELECT indpred IS NOT NULL AND indisunique FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE c.relname='uq_inquiry_ext') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: uq_inquiry_ext 应为带谓词的部分唯一索引';
  END IF;
  -- customer 部分唯一 dedup_key
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='uq_customer_dedup' AND relkind='i') THEN
    RAISE EXCEPTION 'verify: uq_customer_dedup 部分唯一索引缺失';
  END IF;
  -- ownership 权威源部分唯一
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='uq_ownership_entity' AND relkind='i') THEN
    RAISE EXCEPTION 'verify: uq_ownership_entity 部分唯一索引缺失';
  END IF;
  -- funnel_event 仅追加触发器 + 台账只读（icap_app 无 UPDATE/DELETE，有 SELECT/INSERT）
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger tr JOIN pg_class c ON c.oid=tr.tgrelid
     WHERE c.relname='funnel_event' AND tr.tgname='trg_funnel_event_append_only' AND NOT tr.tgisinternal
  ) THEN
    RAISE EXCEPTION 'verify: funnel_event 仅追加触发器缺失';
  END IF;
  IF has_table_privilege('icap_app','funnel_event','UPDATE')
     OR has_table_privilege('icap_app','funnel_event','DELETE') THEN
    RAISE EXCEPTION 'verify: icap_app 不应对 funnel_event 有改删权限（仅追加事件源）';
  END IF;
  IF NOT (has_table_privilege('icap_app','funnel_event','SELECT') AND has_table_privilege('icap_app','funnel_event','INSERT')) THEN
    RAISE EXCEPTION 'verify: icap_app 应对 funnel_event 有 SELECT/INSERT';
  END IF;
  -- 三道关处理/复核能力
  IF NOT EXISTS (
    SELECT 1 FROM icap_role_permission
     WHERE capability='inquiry:qualify' AND effect='allow'
  ) THEN
    RAISE EXCEPTION 'verify: inquiry:qualify 能力种子缺失';
  END IF;
END $$;

-- 10) WP-06：智能分派 + 公私海（ownership 权威 + outbox + 分派配置）
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbox_event','assign_profile','assign_rule'] LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE EXCEPTION 'verify: WP-06 表 % 缺失', t;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = t AND relrowsecurity) THEN
      RAISE EXCEPTION 'verify: WP-06 表 % 未启用 RLS', t;
    END IF;
  END LOOP;
  -- outbox_event 非仅追加（relay 需改状态）：icap_app 有 INSERT+UPDATE
  IF NOT (has_table_privilege('icap_app','outbox_event','INSERT') AND has_table_privilege('icap_app','outbox_event','UPDATE')) THEN
    RAISE EXCEPTION 'verify: icap_app 应对 outbox_event 有 INSERT/UPDATE（relay 回写状态）';
  END IF;
  -- 同事务幂等：uq_outbox_dedup 部分唯一
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='uq_outbox_dedup' AND relkind='i') THEN
    RAISE EXCEPTION 'verify: uq_outbox_dedup 部分唯一索引缺失';
  END IF;
  -- 一人一画像（活跃）：uq_assign_profile_person 部分唯一
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='uq_assign_profile_person' AND relkind='i') THEN
    RAISE EXCEPTION 'verify: uq_assign_profile_person 部分唯一索引缺失';
  END IF;
  -- 分派/归属能力种子
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_manager' AND capability='assign:execute' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_manager 应有 assign:execute 能力';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_supervisor' AND capability='ownership:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_supervisor 应有 ownership:manage（组内改派）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_rep' AND capability='ownership:claim' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_rep 应有 ownership:claim（认领）';
  END IF;
  -- 0052：分派与公海收口到销售部主管及以上（销售主管可分派；市场/运营岗不再持有分派能力）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_supervisor' AND capability='assign:execute' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_supervisor 应有 assign:execute（分派与公海页可操作）';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='assign:execute'
               AND role_code IN ('ops_specialist','ops_supervisor','marketing_manager')) THEN
    RAISE EXCEPTION 'verify: 市场/运营岗不应再持有 assign:execute（分派属销售转化漏斗）';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission_default WHERE capability='assign:execute'
               AND role_code IN ('ops_specialist','ops_supervisor','marketing_manager')) THEN
    RAISE EXCEPTION 'verify: 默认基线快照仍留有市场/运营岗 assign:execute（恢复默认会复活越权）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission_default WHERE role_code='sales_supervisor' AND capability='assign:execute' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_supervisor assign:execute 未入默认基线快照（0052）';
  END IF;
END $$;

-- 11) WP-07：漏斗事件溯源 + 投影写保护（列级 GRANT + 触发器双层）+ 对账能力
DO $$
BEGIN
  -- 投影守卫触发器存在（BEFORE UPDATE ON inquiry）
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
     JOIN pg_class c ON c.oid = t.tgrelid
     WHERE t.tgname = 'trg_inquiry_projection_guard' AND c.relname = 'inquiry' AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'verify: trg_inquiry_projection_guard 触发器缺失';
  END IF;
  -- 业务账号 icap_app 对投影列无 UPDATE 权（无直写入口）
  IF has_column_privilege('icap_app','inquiry','funnel_stage','UPDATE')
     OR has_column_privilege('icap_app','inquiry','funnel_sub_stage','UPDATE')
     OR has_column_privilege('icap_app','inquiry','stage_entered_at','UPDATE')
     OR has_column_privilege('icap_app','inquiry','owner_person_id','UPDATE') THEN
    RAISE EXCEPTION 'verify: icap_app 不应对投影列（funnel_stage/funnel_sub_stage/stage_entered_at/owner_person_id）有 UPDATE 权';
  END IF;
  -- 专用投影角色仅拥有对应投影列权
  IF NOT (has_column_privilege('icap_projection','inquiry','funnel_stage','UPDATE')
          AND has_column_privilege('icap_projection','inquiry','funnel_sub_stage','UPDATE')
          AND has_column_privilege('icap_projection','inquiry','stage_entered_at','UPDATE')) THEN
    RAISE EXCEPTION 'verify: icap_projection 应有 funnel_stage/funnel_sub_stage/stage_entered_at UPDATE 权';
  END IF;
  IF NOT has_column_privilege('icap_ownership_sync','inquiry','owner_person_id','UPDATE') THEN
    RAISE EXCEPTION 'verify: icap_ownership_sync 应有 owner_person_id UPDATE 权';
  END IF;
  -- icap_projection 可读事件流（重放）
  IF NOT has_table_privilege('icap_projection','funnel_event','SELECT') THEN
    RAISE EXCEPTION 'verify: icap_projection 应可读 funnel_event';
  END IF;
  -- 阶段推进/对账能力种子
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_rep' AND capability='funnel:advance' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_rep 应有 funnel:advance 能力';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='funnel:reconcile' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 funnel:reconcile 能力';
  END IF;
END $$;

-- 12) WP-08：三视角工作台（无新表，读聚合；校验能力种子 + 数据源就绪）
DO $$
DECLARE t text; r record;
BEGIN
  -- 数据源表就绪（review_queue/collection_source/outbox_event）
  FOREACH t IN ARRAY ARRAY['review_queue','collection_source','outbox_event'] LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE EXCEPTION 'verify: WP-08 数据源表 % 缺失', t;
    END IF;
  END LOOP;
  -- workbench:view 能力种子（销售/运营/管理员均有 allow）
  FOR r IN SELECT 'sales_rep'::text AS rc UNION SELECT 'ops_specialist' UNION SELECT 'system_admin' LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code=r.rc AND capability='workbench:view' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 workbench:view', r.rc;
    END IF;
  END LOOP;
  -- collection:retry 能力（运营可重拉数据异常）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='ops_specialist' AND capability='collection:retry' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: ops_specialist 应有 collection:retry';
  END IF;
END $$;

-- 13) WP-09：人员/客户主数据（delegated_confirmer 列 + 能力种子；duty_tag 已随报价审批重构移除，迁移 0059）
DO $$
DECLARE c text;
BEGIN
  -- icap_user 增列存在
  FOREACH c IN ARRAY ARRAY['delegated_confirmer_id'] LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='icap_user' AND column_name=c) THEN
      RAISE EXCEPTION 'verify: icap_user 缺少列 %', c;
    END IF;
  END LOOP;
  -- duty_tag 列/约束应已彻底移除（迁移 0059）
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='icap_user' AND column_name='duty_tag') THEN
    RAISE EXCEPTION 'verify: icap_user.duty_tag 应已移除（报价审批重构）';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_user_duty_tag') THEN
    RAISE EXCEPTION 'verify: chk_user_duty_tag 应已移除';
  END IF;
  -- identity/customer 能力种子
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='identity:user:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 identity:user:manage';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='customer:merge' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 customer:merge';
  END IF;
  -- identity:duty_tag:manage 能力应已彻底删除（不再有任何授予）
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='identity:duty_tag:manage') THEN
    RAISE EXCEPTION 'verify: identity:duty_tag:manage 应已删除（改由 quotation_signer + setting:edit）';
  END IF;
END $$;

-- 14) WP-10：跨境摆渡 + 审计底座 + DB 自检（ferry_task 幂等/状态、agent_audit_event 仅追加、能力种子）
DO $$
BEGIN
  -- ferry_task 就绪：幂等唯一索引 + 状态/方向 CHECK + RLS
  IF to_regclass('public.ferry_task') IS NULL THEN
    RAISE EXCEPTION 'verify: ferry_task 表缺失';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relname='uq_ferry_task_attempt' AND c.relkind='i') THEN
    RAISE EXCEPTION 'verify: 缺 uq_ferry_task_attempt 幂等唯一索引';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname IN ('chk_ferry_status','chk_ferry_direction')) THEN
    RAISE EXCEPTION 'verify: ferry_task 缺状态/方向 CHECK';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='ferry_task') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: ferry_task 未启用 RLS';
  END IF;
  -- agent_audit_event 仅追加：触发器存在 + icap_app 无 UPDATE/DELETE 权
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='trg_agent_audit_append_only') THEN
    RAISE EXCEPTION 'verify: agent_audit_event 缺仅追加触发器';
  END IF;
  IF has_table_privilege('icap_app','agent_audit_event','UPDATE') OR has_table_privilege('icap_app','agent_audit_event','DELETE') THEN
    RAISE EXCEPTION 'verify: icap_app 不应对 agent_audit_event 有 UPDATE/DELETE 权';
  END IF;
  IF NOT has_table_privilege('icap_app','agent_audit_event','INSERT') THEN
    RAISE EXCEPTION 'verify: icap_app 应可向 agent_audit_event 插入（出境清单入审计）';
  END IF;
  -- dbcheck 可读迁移记账表
  IF NOT has_table_privilege('icap_app','icap_schema_migrations','SELECT') THEN
    RAISE EXCEPTION 'verify: icap_app 应可读 icap_schema_migrations（DB 自检迁移版本项）';
  END IF;
  -- 能力种子：摆渡/自检仅 system_admin
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='ferry:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 ferry:manage';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability IN ('ferry:manage','dbcheck:view') AND effect='allow' AND role_code <> 'system_admin') THEN
    RAISE EXCEPTION 'verify: ferry:manage/dbcheck:view 仅应授予 system_admin';
  END IF;
END $$;

-- 15) WP-11：背调报告 + 合规审核（background_report 状态机/评级 CHECK + RLS + 能力种子边界）
DO $$
BEGIN
  IF to_regclass('public.background_report') IS NULL THEN
    RAISE EXCEPTION 'verify: background_report 表缺失';
  END IF;
  -- 审核状态机 + 绿黄红 + 覆盖 CHECK 就位
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_br_review') THEN
    RAISE EXCEPTION 'verify: background_report 缺 chk_br_review 审核状态机 CHECK';
  END IF;
  -- 统一「改判」四态（0053）：枚举必须含 不通过 / 上级审核中，否则后端写 escalated/rejected 会被 CHECK 拒
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_br_review'
                   AND pg_get_constraintdef(oid) LIKE '%rejected%'
                   AND pg_get_constraintdef(oid) LIKE '%escalated%') THEN
    RAISE EXCEPTION 'verify: chk_br_review 应含 rejected/escalated（背调改判四态，迁移 0053）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_br_light') THEN
    RAISE EXCEPTION 'verify: background_report 缺 chk_br_light 绿黄红 CHECK';
  END IF;
  -- 待审队列（pending）索引就绪
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='idx_br_pending' AND relkind='i') THEN
    RAISE EXCEPTION 'verify: 缺 idx_br_pending 待审队列索引';
  END IF;
  -- 待人工判定（pending / escalated）部分索引（背调页与上级队列按状态筛）
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname='idx_br_open_review' AND relkind='i') THEN
    RAISE EXCEPTION 'verify: 缺 idx_br_open_review 待人工判定索引';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='background_report') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: background_report 未启用 RLS';
  END IF;
  -- 能力种子：确认可开发审核存在；红线解冻审批仅销售主管及以上（无 sales_rep/ops/system_admin）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_supervisor' AND capability='diligence:review' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_supervisor 应有 diligence:review（确认可开发）';
  END IF;
  -- 注：system_admin 按用户要求持有全部权限（含 diligence:review），故不在此排除清单内。
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='diligence:review' AND effect='allow' AND role_code IN ('sales_rep','ops_specialist','ops_supervisor','marketing_manager')) THEN
    RAISE EXCEPTION 'verify: diligence:review 不应对销售专员/运营/市场开放';
  END IF;
END $$;

-- 16) WP-12A：知识库最小集（证据门控 DB CHECK + HNSW/GIN 索引 + RLS + 验证人授权边界）
DO $$
BEGIN
  IF to_regclass('public.knowledge_entry') IS NULL THEN
    RAISE EXCEPTION 'verify: knowledge_entry 表缺失';
  END IF;
  IF to_regclass('public.knowledge_verification') IS NULL OR to_regclass('public.knowledge_reference') IS NULL THEN
    RAISE EXCEPTION 'verify: knowledge_verification/reference 表缺失';
  END IF;
  -- 硬门控：无验证人不得 verified
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_ke_verifier') THEN
    RAISE EXCEPTION 'verify: knowledge_entry 缺 chk_ke_verifier（无验证人不得 verified）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_ke_evidence') THEN
    RAISE EXCEPTION 'verify: knowledge_entry 缺 chk_ke_evidence 证据三级 CHECK';
  END IF;
  -- 驳回必填理由
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_kv_reject_reason') THEN
    RAISE EXCEPTION 'verify: knowledge_verification 缺 chk_kv_reject_reason';
  END IF;
  -- RAG 检索索引：全文 GIN + 向量 HNSW
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='idx_ke_tsv' AND indexdef ILIKE '%gin%') THEN
    RAISE EXCEPTION 'verify: 缺 idx_ke_tsv GIN 全文索引';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='idx_ke_embedding' AND indexdef ILIKE '%hnsw%') THEN
    RAISE EXCEPTION 'verify: 缺 idx_ke_embedding HNSW 向量索引';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='knowledge_entry') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: knowledge_entry 未启用 RLS';
  END IF;
  -- 验证人授权边界：商品/认证=市场部经理，话术/模板=销售部经理；销售专员不得验证
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='marketing_manager' AND capability='knowledge:verify' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: marketing_manager 应有 knowledge:verify（商品/认证）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_manager' AND capability='knowledge:verify' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_manager 应有 knowledge:verify（话术/模板）';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='knowledge:verify' AND effect='allow' AND role_code IN ('sales_rep','ops_specialist')) THEN
    RAISE EXCEPTION 'verify: knowledge:verify 不应对销售专员/运营开放';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='knowledge:submit' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: 缺 knowledge:submit 提交验证能力种子';
  END IF;
END $$;

-- 17) WP-12 首响/发件门控（inquiry_draft/consent_record/send_exception/事件委托）----
DO $$
BEGIN
  IF to_regclass('public.inquiry_draft') IS NULL THEN
    RAISE EXCEPTION 'verify: inquiry_draft 表缺失';
  END IF;
  IF to_regclass('public.consent_record') IS NULL OR to_regclass('public.send_exception') IS NULL THEN
    RAISE EXCEPTION 'verify: consent_record/send_exception 表缺失';
  END IF;
  -- 状态机/回执无承诺/人工审定硬门控
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_draft_status') THEN
    RAISE EXCEPTION 'verify: inquiry_draft 缺 chk_draft_status';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_draft_receipt_no_commit') THEN
    RAISE EXCEPTION 'verify: inquiry_draft 缺 chk_draft_receipt_no_commit（回执不得承诺）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_draft_reviewer') THEN
    RAISE EXCEPTION 'verify: inquiry_draft 缺 chk_draft_reviewer（审定须有审者）';
  END IF;
  -- 白名单例外同键唯一（仅未删）；0063 起本表退役为归档只读，新登记写 event_delegation
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_send_exception') THEN
    RAISE EXCEPTION 'verify: 缺 uq_send_exception 部分唯一索引';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='inquiry_draft') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: inquiry_draft 未启用 RLS';
  END IF;
  -- 承诺类审定授权边界：仅销售主管/经理/gm/owner；销售专员不得批 commit
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_supervisor' AND capability='draft:approve_commit' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_supervisor 应有 draft:approve_commit';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='draft:approve_commit' AND effect='allow' AND role_code='sales_rep') THEN
    RAISE EXCEPTION 'verify: draft:approve_commit 不应对销售专员开放';
  END IF;
  -- 发件授权的唯一来源已收至事件委托（旧能力点随入口退役）
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='draft:exception') THEN
    RAISE EXCEPTION 'verify: draft:exception 应随 0063 旧入口退役（改由 delegation:manage 承载）';
  END IF;
END $$;

-- 17b) 0063 事件委托（原事件委托页：send_auth 越归属发件授权 / deal_confirm 成交确认受托）----
DO $$
BEGIN
  IF to_regclass('public.event_delegation') IS NULL THEN
    RAISE EXCEPTION 'verify: event_delegation 表缺失';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_ed_matter') THEN
    RAISE EXCEPTION 'verify: event_delegation 缺 chk_ed_matter 事项值域';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_ed_not_self') THEN
    RAISE EXCEPTION 'verify: event_delegation 缺 chk_ed_not_self（自委托一律拒绝）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_ed_ref') THEN
    RAISE EXCEPTION 'verify: event_delegation 缺 chk_ed_ref（发件授权必须锚定客户）';
  END IF;
  -- 生效中的同事项/同人/同范围只能一条；已撤销行不设唯一以便重登留历史
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_ed') THEN
    RAISE EXCEPTION 'verify: 缺 uq_ed 部分唯一索引';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_ed_deal') THEN
    RAISE EXCEPTION 'verify: 缺 uq_ed_deal 部分唯一索引（成交确认受托 1:1 对应派生快照列）';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='event_delegation') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: event_delegation 未启用 RLS';
  END IF;
  -- 能力双表同步：两部门经理 + 治理层 + 系统管理员可读可登记
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_manager' AND capability='delegation:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_manager 应有 delegation:manage';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='marketing_manager' AND capability='delegation:view' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: marketing_manager 应有 delegation:view';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='delegation:view' AND effect='allow')
    OR NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='delegation:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应同时有 delegation:view 与 delegation:manage';
  END IF;
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM icap_role_permission_default WHERE capability IN ('delegation:view','delegation:manage') AND effect='allow'
  ) THEN
    RAISE EXCEPTION 'verify: delegation 能力未同步进 icap_role_permission_default（恢复默认会抹掉授权）';
  END IF;
  -- 一线岗不得登记委托；旧受托确认人入口能力点已退役
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability LIKE 'delegation:%' AND effect='allow' AND role_code IN ('sales_rep','sales_supervisor','ops_specialist')) THEN
    RAISE EXCEPTION 'verify: delegation 能力不应对销售专员/主管/运营开放';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='identity:delegate:manage') THEN
    RAISE EXCEPTION 'verify: identity:delegate:manage 应随 0063 旧入口退役';
  END IF;
END $$;

-- 18) WP-13 报价/审批/成本链/会签（quotation/approval_node）------------------
DO $$
BEGIN
  IF to_regclass('public.quotation') IS NULL OR to_regclass('public.approval_node') IS NULL THEN
    RAISE EXCEPTION 'verify: quotation/approval_node 表缺失';
  END IF;
  -- 已批准须有批准人（版本链不覆盖的 DB 硬门）
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_quot_approved') THEN
    RAISE EXCEPTION 'verify: quotation 缺 chk_quot_approved（批准须有 approved_by）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_quot_status') THEN
    RAISE EXCEPTION 'verify: quotation 缺 chk_quot_status';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_quot_tier') THEN
    RAISE EXCEPTION 'verify: quotation 缺 chk_quot_tier（审批档位枚举）';
  END IF;
  -- 会签节点类型/状态/职能约束（supervisor 无 signer_function、countersign 须合法 finance/product）
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_node_kind') THEN
    RAISE EXCEPTION 'verify: approval_node 缺 chk_node_kind';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_node_signer') THEN
    RAISE EXCEPTION 'verify: approval_node 缺 chk_node_signer（会签职能约束）';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_node_duty') THEN
    RAISE EXCEPTION 'verify: approval_node.chk_node_duty 应已移除（改 chk_node_signer）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='approval_node' AND column_name='signer_function') THEN
    RAISE EXCEPTION 'verify: approval_node 缺 signer_function 列';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='approval_node' AND column_name='duty_tag') THEN
    RAISE EXCEPTION 'verify: approval_node.duty_tag 应已移除';
  END IF;
  -- quotation.product_type 列 + CHECK（standard/non_standard）
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='quotation' AND column_name='product_type') THEN
    RAISE EXCEPTION 'verify: quotation 缺 product_type 列';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_quot_product_type') THEN
    RAISE EXCEPTION 'verify: quotation 缺 chk_quot_product_type';
  END IF;
  -- 版本链链内唯一 + 节点序同单唯一
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_quot_version') THEN
    RAISE EXCEPTION 'verify: 缺 uq_quot_version 版本链唯一索引';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_node_seq') THEN
    RAISE EXCEPTION 'verify: 缺 uq_node_seq 节点序唯一索引';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='quotation') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: quotation 未启用 RLS';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='approval_node') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: approval_node 未启用 RLS';
  END IF;
  -- 审批授权边界：仅销售主管/经理/gm/owner 可批；销售专员不得批（自决留痕不等于越权）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_supervisor' AND capability='quotation:approve' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_supervisor 应有 quotation:approve';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='gm' AND capability='quotation:approve' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: gm 应有 quotation:approve（终审）';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='quotation:approve' AND effect='allow' AND role_code='sales_rep') THEN
    RAISE EXCEPTION 'verify: quotation:approve 不应对销售专员开放';
  END IF;
  -- 职能会签决定能力存在（quotation_signer 指派入口）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='countersign:decide' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: 缺 countersign:decide 会签决定能力种子';
  END IF;
  -- quotation_signer 表就绪（M5-04）：函数 CHECK + 唯一索引 + RLS
  IF to_regclass('public.quotation_signer') IS NULL THEN
    RAISE EXCEPTION 'verify: quotation_signer 表缺失';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_qsig_function') THEN
    RAISE EXCEPTION 'verify: quotation_signer 缺 chk_qsig_function';
  END IF;
  -- 唯一索引按 0076 拆分后的两个并存索引名校验（旧 `uq_qsig` 已被 0076 DROP）
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_qsig_legacy_target') THEN
    RAISE EXCEPTION 'verify: quotation_signer 缺 uq_qsig_legacy_target 唯一索引（系统内 user_id / 系统外飞书账号）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_qsig_person_item') THEN
    RAISE EXCEPTION 'verify: quotation_signer 缺 uq_qsig_person_item 唯一索引（M5-04 人员台账）';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='quotation_signer') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: quotation_signer 未启用 RLS';
  END IF;
END $$;

-- 19) WP-14 风控闸门 + 安全护栏（agent_policy/risk_gate_config/data_snapshot）----
DO $$
BEGIN
  IF to_regclass('public.agent_policy') IS NULL OR to_regclass('public.risk_gate_config') IS NULL OR to_regclass('public.data_snapshot') IS NULL THEN
    RAISE EXCEPTION 'verify: agent_policy/risk_gate_config/data_snapshot 表缺失';
  END IF;
  -- 三态授权决策枚举 / 快照状态机 / 行为主体 / 计数非负
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_policy_decision') THEN
    RAISE EXCEPTION 'verify: agent_policy 缺 chk_policy_decision（allow/ask/deny）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_snapshot_status') THEN
    RAISE EXCEPTION 'verify: data_snapshot 缺 chk_snapshot_status（快照状态机枚举）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_snapshot_actor') THEN
    RAISE EXCEPTION 'verify: data_snapshot 缺 chk_snapshot_actor';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_snapshot_count') THEN
    RAISE EXCEPTION 'verify: data_snapshot 缺 chk_snapshot_count';
  END IF;
  -- 组织内唯一：策略代码 / 闸门集代码
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='uq_policy_code') THEN
    RAISE EXCEPTION 'verify: 缺 uq_policy_code 唯一约束';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='uq_risk_gate_code') THEN
    RAISE EXCEPTION 'verify: 缺 uq_risk_gate_code 唯一约束';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='agent_policy') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: agent_policy 未启用 RLS';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='risk_gate_config') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: risk_gate_config 未启用 RLS';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='data_snapshot') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: data_snapshot 未启用 RLS';
  END IF;
  -- 护栏/闸门/熔断/回滚配置仅 system_admin；审计导出限治理层
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='guardrail:edit' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 guardrail:edit';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='risk_gate:edit' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 risk_gate:edit';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='circuit_breaker:engage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 circuit_breaker:engage';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='snapshot:rollback' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 snapshot:rollback';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='audit:export' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 audit:export';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='guardrail:edit' AND effect='allow' AND role_code='sales_rep') THEN
    RAISE EXCEPTION 'verify: guardrail:edit 不应对销售专员开放';
  END IF;
  -- 销售链显式 deny 护栏/闸门（deny 优先，不可被高角色 allow 覆盖）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_rep' AND capability='guardrail:edit' AND effect='deny') THEN
    RAISE EXCEPTION 'verify: sales_rep 应显式 deny guardrail:edit';
  END IF;
  -- 默认硬规则种子：承诺类强制人工审定 / 对外发送执行前确认（is_hard_rule 不可降级）
  IF NOT EXISTS (SELECT 1 FROM agent_policy WHERE code='commit_requires_review' AND is_hard_rule=true) THEN
    RAISE EXCEPTION 'verify: 缺默认硬规则 commit_requires_review';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM agent_policy WHERE code='outbound_send_confirm' AND is_hard_rule=true) THEN
    RAISE EXCEPTION 'verify: 缺默认硬规则 outbound_send_confirm';
  END IF;
END $$;

-- 20) WP-15 基础 BI 看板（M4-02/02/03、PRD 9.1）：派生聚合物化视图 + 看板能力
DO $$
BEGIN
  -- 物化视图存在（派生聚合，非第二套事实表）
  IF NOT EXISTS (SELECT 1 FROM pg_matviews WHERE matviewname='mv_funnel_stage') THEN
    RAISE EXCEPTION 'verify: 缺物化视图 mv_funnel_stage';
  END IF;
  -- CONCURRENTLY 刷新所需唯一索引
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_mv_funnel_stage') THEN
    RAISE EXCEPTION 'verify: mv_funnel_stage 缺唯一索引 uq_mv_funnel_stage（CONCURRENTLY 刷新需要）';
  END IF;
  -- icap_app 对物化视图仅只读（看板读）
  IF has_table_privilege('icap_app','mv_funnel_stage','SELECT') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: icap_app 应有 mv_funnel_stage SELECT 权限';
  END IF;
  IF has_table_privilege('icap_app','mv_funnel_stage','INSERT') OR has_table_privilege('icap_app','mv_funnel_stage','UPDATE') THEN
    RAISE EXCEPTION 'verify: icap_app 不应对 mv_funnel_stage 有写权限';
  END IF;
  -- analytics:view 授销售管理层 + 治理层；sales_rep 显式 deny（deny 优先）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_manager' AND capability='analytics:view' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_manager 应有 analytics:view';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='gm' AND capability='analytics:view' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: gm 应有 analytics:view';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='owner' AND capability='analytics:view' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: owner 应有 analytics:view';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_rep' AND capability='analytics:view' AND effect='deny') THEN
    RAISE EXCEPTION 'verify: sales_rep 应显式 deny analytics:view（不读全局看板）';
  END IF;
  -- analytics:refresh 仅 system_admin（技术维护，不含业务内容读权）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='analytics:refresh' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 analytics:refresh';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='analytics:refresh' AND effect='allow' AND role_code <> 'system_admin') THEN
    RAISE EXCEPTION 'verify: analytics:refresh 不应授 system_admin 以外角色';
  END IF;
END $$;

-- 21) WP-16 飞书集成 + 出站 + 临时密码直发 + 二次因子（M11-01/02/03、M9-09）
DO $$
BEGIN
  -- 飞书事件表存在（出站/入站留痕 + 幂等），仅摘要+回链、不落明文
  IF to_regclass('public.feishu_event') IS NULL THEN
    RAISE EXCEPTION 'verify: 缺表 feishu_event';
  END IF;
  -- 幂等：同组织同 dedupe_key 部分唯一（入站重复事件不二次入库）
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_feishu_dedupe') THEN
    RAISE EXCEPTION 'verify: feishu_event 缺幂等唯一索引 uq_feishu_dedupe';
  END IF;
  -- 枚举 CHECK：direction/channel/kind/status
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_fe_direction') THEN
    RAISE EXCEPTION 'verify: feishu_event 缺 chk_fe_direction';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_fe_channel') THEN
    RAISE EXCEPTION 'verify: feishu_event 缺 chk_fe_channel';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_fe_kind') THEN
    RAISE EXCEPTION 'verify: feishu_event 缺 chk_fe_kind';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_fe_status') THEN
    RAISE EXCEPTION 'verify: feishu_event 缺 chk_fe_status';
  END IF;
  -- 二次因子挑战表：仅存哈希、限尝试、单次消费
  IF to_regclass('public.icap_verify_challenge') IS NULL THEN
    RAISE EXCEPTION 'verify: 缺表 icap_verify_challenge';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_vc_attempts') THEN
    RAISE EXCEPTION 'verify: icap_verify_challenge 缺 chk_vc_attempts';
  END IF;
  -- 两表启用 RLS（org 隔离）
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='feishu_event') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: feishu_event 未启用 RLS';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='icap_verify_challenge') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: icap_verify_challenge 未启用 RLS';
  END IF;
  -- 能力种子：notify:send / password:reset 授治理层，feishu:bind 仅 system_admin
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='notify:send' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 notify:send';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='gm' AND capability='password:reset' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: gm 应有 password:reset';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='feishu:bind' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 feishu:bind';
  END IF;
  -- feishu:bind 仅 system_admin（open_id 绑定维护）
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='feishu:bind' AND effect='allow' AND role_code <> 'system_admin') THEN
    RAISE EXCEPTION 'verify: feishu:bind 不应授 system_admin 以外角色';
  END IF;
  -- sales_rep 显式 deny password:reset（仅管理员发起，deny 优先不可覆盖）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_rep' AND capability='password:reset' AND effect='deny') THEN
    RAISE EXCEPTION 'verify: sales_rep 应显式 deny password:reset';
  END IF;
END $$;

-- 22) WP-17 规则补齐 + 跨境合规门禁（M6-01/03、PRD 第七章、PIPL/GDPR/PDPA）
DO $$
BEGIN
  -- 门禁表：单组织一行存三要素（PIA/出境路径/法定路径）
  IF to_regclass('public.compliance_gate') IS NULL THEN
    RAISE EXCEPTION 'verify: 缺表 compliance_gate';
  END IF;
  -- 法定路径枚举 CHECK（三选一：security_assessment/standard_contract/certification）
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_cgb_basis') THEN
    RAISE EXCEPTION 'verify: compliance_gate 缺 chk_cgb_basis';
  END IF;
  -- 单组织唯一（global gate 行）
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='uq_compliance_gate_org') THEN
    RAISE EXCEPTION 'verify: compliance_gate 缺唯一索引 uq_compliance_gate_org';
  END IF;
  -- 默认门禁关闭（未联签）→ 真实数据禁用跨境
  IF NOT EXISTS (SELECT 1 FROM compliance_gate WHERE org_id=1 AND pia_approved=false AND export_path_confirmed=false AND lawful_basis IS NULL) THEN
    RAISE EXCEPTION 'verify: compliance_gate 默认应存在关闭行（未联签）';
  END IF;
  -- 规则表：M6-01 采集过滤 + M6-04 分渠道背调（jsonb + active + 版本）
  IF to_regclass('public.compliance_rule') IS NULL THEN
    RAISE EXCEPTION 'verify: 缺表 compliance_rule';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_cr_code') THEN
    RAISE EXCEPTION 'verify: compliance_rule 缺 chk_cr_code';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='uq_compliance_rule') THEN
    RAISE EXCEPTION 'verify: compliance_rule 缺 uq_compliance_rule';
  END IF;
  -- 两枚规则种子即上线（active=true）
  IF NOT EXISTS (SELECT 1 FROM compliance_rule WHERE org_id=1 AND code='collection_filter' AND active=true) THEN
    RAISE EXCEPTION 'verify: collection_filter 种子应已上线（active=true）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM compliance_rule WHERE org_id=1 AND code='diligence_channel' AND active=true) THEN
    RAISE EXCEPTION 'verify: diligence_channel 种子应已上线（active=true）';
  END IF;
  -- 合规强制项：采集过滤 authorized_accounts_only 不可关
  IF NOT EXISTS (SELECT 1 FROM compliance_rule WHERE org_id=1 AND code='collection_filter'
      AND (config->>'authorizedAccountsOnly')::boolean = true) THEN
    RAISE EXCEPTION 'verify: collection_filter 合规强制项 authorizedAccountsOnly 应为 true';
  END IF;
  -- 两表启用 RLS（org 隔离）
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='compliance_gate') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: compliance_gate 未启用 RLS';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE relname='compliance_rule') IS NOT TRUE THEN
    RAISE EXCEPTION 'verify: compliance_rule 未启用 RLS';
  END IF;
  -- 能力种子：compliance:manage 授治理层（system_admin/gm/owner allow）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='system_admin' AND capability='compliance:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 compliance:manage';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='gm' AND capability='compliance:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: gm 应有 compliance:manage';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='owner' AND capability='compliance:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: owner 应有 compliance:manage';
  END IF;
  -- 销售链显式 deny compliance:manage（不得自开跨境门禁/上线规则，deny 优先不可覆盖）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_rep' AND capability='compliance:manage' AND effect='deny') THEN
    RAISE EXCEPTION 'verify: sales_rep 应显式 deny compliance:manage';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE role_code='sales_manager' AND capability='compliance:manage' AND effect='deny') THEN
    RAISE EXCEPTION 'verify: sales_manager 应显式 deny compliance:manage';
  END IF;
 END $$;

-- 23) WP-18 外贸工具箱首批 5 项（M8-01-01…05）—— 只读复用，零新增表/角色/能力
--   纪律：工具箱不落地任何业务表/角色/能力点，仅沿用所属单据既有 capability 做只读计算；
--   唯一写入为 agent_audit_event（仅追加，intent='toolbox'）。本段断言"无新增"这一治理事实。
DO $$
BEGIN
  -- 零新增表：不存在任何 toolbox* 关系
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'toolbox%' AND relkind='r') THEN
    RAISE EXCEPTION 'verify: WP-18 不应新增任何表（发现 toolbox* 表）';
  END IF;
  -- 零新增能力：不存在任何 toolbox* capability（工具箱沿用既有能力）
  IF EXISTS (SELECT 1 FROM icap_role_permission WHERE capability LIKE 'toolbox%') THEN
    RAISE EXCEPTION 'verify: WP-18 不应新增任何 capability（发现 toolbox* 能力）';
  END IF;
  -- 零新增角色：WP-18 沿用既有角色集（0080 开通独立 `signer` 后基线为 10 个内置角色）
  IF (SELECT count(*) FROM icap_role) <> 10 THEN
    RAISE EXCEPTION 'verify: WP-18 不应新增角色（icap_role 应为 0080 后的 10 个内置角色）';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role WHERE code NOT IN
      ('owner','gm','system_admin','marketing_manager','sales_manager','sales_supervisor','sales_rep','ops_supervisor','ops_specialist','signer')) THEN
    RAISE EXCEPTION 'verify: icap_role 存在内置十角色之外的角色';
  END IF;
  -- 沿用既有能力（各授 ≥1 角色 allow）：won:confirm / workbench:view / quotation:view
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='won:confirm' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: 工具箱依赖的 won:confirm 能力应已存在且授权';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='workbench:view' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: 工具箱依赖的 workbench:view 能力应已存在且授权';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission WHERE capability='quotation:view' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: 工具箱依赖的 quotation:view 能力应已存在且授权';
  END IF;
  -- 只读数据源表齐备（倒计时/Checklist/Diff 分别派生自这些既有表，无新表）
  IF to_regclass('public.inquiry') IS NULL OR to_regclass('public.quotation') IS NULL OR to_regclass('public.background_report') IS NULL THEN
    RAISE EXCEPTION 'verify: 工具箱只读源表 inquiry/quotation/background_report 应齐备';
  END IF;
  -- 唯一写入落点：审计事件表存在（工具箱调用与结果入此表 intent='toolbox'，仅追加）
  IF to_regclass('public.agent_audit_event') IS NULL THEN
    RAISE EXCEPTION 'verify: 工具箱审计落点 agent_audit_event 应存在';
  END IF;
END $$;

-- 24) 全表字段含义注释覆盖（迁移 0021–0028）
--   纪律：注释仅写 pg_description，不改结构不改数据；本段断言每张自建表（含 mv_funnel_stage）
--   均有表级注释且列注释覆盖不低于九成，防止后续新增列/新表遗漏文档。
DO $$
DECLARE
  t         text;
  rel       oid;
  cols      int;
  commented int;
  total     int := 0;
  gaps      text := '';
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'icap_user','icap_role','icap_user_role','icap_role_permission','icap_session',
    'icap_password_reset','icap_password_history','icap_setting','icap_user_closure','icap_verify_challenge',
    'icap_schema_migrations',
    'inquiry','funnel_event','review_queue','inquiry_raw','collection_source',
    'customer','contact','ownership','assign_profile','assign_rule',
    'inquiry_draft','consent_record','send_exception','event_delegation',
    'quotation','approval_node','background_report',
    'knowledge_entry','knowledge_verification','knowledge_reference',
    'work_calendar','outbox_event','ferry_task','agent_audit_event','feishu_event',
    'agent_policy','risk_gate_config','data_snapshot','compliance_gate','compliance_rule',
    'mv_funnel_stage'
  ] LOOP
    rel := to_regclass('public.' || t);
    IF rel IS NULL THEN
      CONTINUE; -- 历史环境未建该对象则跳过
    END IF;
    IF obj_description(rel, 'pg_class') IS NULL THEN
      RAISE EXCEPTION 'verify: % 缺少表级注释（0021–0028 应全覆盖）', t;
    END IF;
    SELECT count(*) INTO cols FROM pg_attribute a
     WHERE a.attrelid = rel AND a.attnum > 0 AND NOT a.attisdropped;
    SELECT count(*) INTO commented FROM pg_description d
     WHERE d.objoid = rel AND d.classoid = 'pg_class'::regclass AND d.objsubid > 0;
    total := total + commented;
    IF commented < cols * 0.9 THEN
      gaps := gaps || format('%s(%s/%s) ', t, commented, cols);
    END IF;
  END LOOP;
  IF gaps <> '' THEN
    RAISE EXCEPTION 'verify: 以下对象列注释覆盖不足九成: %', gaps;
  END IF;
  IF total < 550 THEN
    RAISE EXCEPTION 'verify: 列注释合计应不少于 550 条，实测 %', total;
  END IF;
  RAISE NOTICE 'verify: 字段注释覆盖通过，列注释合计 % 条', total;
END $$;

-- 25) WP-08R 三视角工作台升级链（M1-01-06 / M1-02-06 / M1-03）：队列类型 + 提交人 + 能力边界
--   口径：提交上级=一线→主管、主管→部门经理（assigned_role 落上级角色）；提交系统管理员=固定 system_admin。
DO $$
DECLARE r record;
BEGIN
  -- queue_type CHECK 含两类升级队列
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_rq_type'
                   AND pg_get_constraintdef(oid) LIKE '%escalate_leader%'
                   AND pg_get_constraintdef(oid) LIKE '%escalate_admin%') THEN
    RAISE EXCEPTION 'verify: review_queue.chk_rq_type 应含 escalate_leader/escalate_admin';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='review_queue'::regclass
                   AND attname='submitted_by_user_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'verify: review_queue.submitted_by_user_id 缺失';
  END IF;
  -- ref_type CHECK 含两类运维异常对象（0040：采集 / 出站异常可提交系统管理员）
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_rq_ref'
                   AND pg_get_constraintdef(oid) LIKE '%collection_source%'
                   AND pg_get_constraintdef(oid) LIKE '%outbox_event%') THEN
    RAISE EXCEPTION 'verify: review_queue.chk_rq_ref 应含 collection_source/outbox_event';
  END IF;
  -- escalation:create 九角色齐备，且默认基线快照同步（否则「恢复默认」会抹掉授予）
  FOR r IN SELECT rc FROM unnest(ARRAY[
    'owner','gm','system_admin','marketing_manager','sales_manager',
    'ops_supervisor','sales_supervisor','ops_specialist','sales_rep']) AS rc LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='escalation:create' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 escalation:create', r.rc;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission_default
                    WHERE role_code=r.rc AND capability='escalation:create') THEN
      RAISE EXCEPTION 'verify: escalation:create 未入默认基线快照（%）', r.rc;
    END IF;
  END LOOP;
  -- 三工作台可见性：市场/销售两条线全部岗位 + owner/gm 均需 workbench:view
  FOR r IN SELECT rc FROM unnest(ARRAY[
    'owner','gm','system_admin','marketing_manager','sales_manager',
    'ops_supervisor','sales_supervisor','ops_specialist','sales_rep']) AS rc LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='workbench:view' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 workbench:view', r.rc;
    END IF;
  END LOOP;
  -- 运营主管进市场工作台不得 403：读/采集/复核处理三项必备
  FOR r IN SELECT c FROM unnest(ARRAY['inquiry:view','inquiry:ingest','review:handle']) AS c LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code='ops_supervisor' AND capability=r.c AND effect='allow') THEN
      RAISE EXCEPTION 'verify: ops_supervisor 应有 %（市场工作台操作面）', r.c;
    END IF;
  END LOOP;
  -- 运营专员可读询盘（三道关详情 / 今日新增列表）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                  WHERE role_code='ops_specialist' AND capability='inquiry:view' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: ops_specialist 应有 inquiry:view';
  END IF;
END $$;

-- 26) M6 业务口 / M9 运维口区隔（迁移 0045）：新能力授予、扩授、收回与默认基线快照
DO $$
DECLARE r record;
BEGIN
  -- 业务规则查看 / 维护：两部门经理 + 治理层
  FOR r IN SELECT rc FROM unnest(ARRAY['marketing_manager','sales_manager','system_admin','gm','owner']) AS rc LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='rule:view' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 rule:view（0045）', r.rc;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='rule:edit' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 rule:edit（0045）', r.rc;
    END IF;
  END LOOP;
  -- 业务规则变更审核 / 会签：仅治理层（保障禁自审与三方分离）
  FOR r IN SELECT rc FROM unnest(ARRAY['system_admin','gm','owner']) AS rc LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='rule:approve' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 rule:approve（0045）', r.rc;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM icap_role_permission
              WHERE role_code IN ('sales_rep','sales_supervisor','ops_supervisor','ops_specialist')
                AND capability IN ('rule:view','rule:edit','rule:approve')) THEN
    RAISE EXCEPTION 'verify: 一线岗 / 运营岗不应持有业务规则能力（0045）';
  END IF;
  -- 风控闸门阈值：两部门经理只读；写权限归销售部经理 + 治理层
  FOR r IN SELECT rc FROM unnest(ARRAY['marketing_manager','sales_manager','system_admin','gm','owner']) AS rc LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='risk_gate:view' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 risk_gate:view（0045）', r.rc;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                  WHERE role_code='sales_manager' AND capability='risk_gate:edit' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sales_manager 应有 risk_gate:edit（0045 扩授）';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission
              WHERE role_code='marketing_manager' AND capability='risk_gate:edit') THEN
    RAISE EXCEPTION 'verify: marketing_manager 不应持有 risk_gate:edit（只读）';
  END IF;
  -- 数据源采集计划归业务口；渠道接入（凭据 / 区域 / 限流 / 健康度）收回系统管理员
  FOR r IN SELECT rc FROM unnest(ARRAY['marketing_manager','ops_supervisor','system_admin','gm','owner']) AS rc LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='channel:plan' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 channel:plan（0045）', r.rc;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM icap_role_permission
              WHERE role_code IN ('marketing_manager','ops_specialist') AND capability='channel:edit') THEN
    RAISE EXCEPTION 'verify: channel:edit 应已从 marketing_manager / ops_specialist 收回（0045）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                  WHERE role_code='system_admin' AND capability='channel:edit' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应保留 channel:edit';
  END IF;
  -- 默认基线快照同步（否则 M9-03「恢复默认设置」会把本次授予 / 收回抹掉）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission_default
                  WHERE role_code='marketing_manager' AND capability='rule:edit' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: rule:edit 未入默认基线快照（0045）';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission_default
              WHERE role_code IN ('marketing_manager','ops_specialist') AND capability='channel:edit') THEN
    RAISE EXCEPTION 'verify: 默认基线快照中 channel:edit 应已从 marketing_manager / ops_specialist 收回';
  END IF;
END $$;

-- 27) 通知留痕查看独立能力（迁移 0046）：读与发解耦，授予范围不扩大
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT rc FROM unnest(ARRAY['system_admin','gm','owner']) AS rc LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='notify:log:view' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 notify:log:view（0046）', r.rc;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='notify:send' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应保留 notify:send（0046 不收回发送能力）', r.rc;
    END IF;
  END LOOP;
  -- 授予范围不扩大：一线岗 / 运营岗 / 部门经理均不得持有留痕查看
  IF EXISTS (SELECT 1 FROM icap_role_permission
              WHERE role_code IN ('sales_rep','sales_supervisor','ops_supervisor','ops_specialist','marketing_manager','sales_manager')
                AND capability='notify:log:view') THEN
    RAISE EXCEPTION 'verify: notify:log:view 不应授予一线岗 / 运营岗 / 部门经理（0046 维持原范围）';
  END IF;
  -- 默认基线快照同步（否则「恢复默认设置」会把本次授予抹掉）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission_default
                  WHERE role_code='system_admin' AND capability='notify:log:view' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: notify:log:view 未入默认基线快照（0046）';
  END IF;
END $$;

-- 28) 寄样登记（迁移 0051）：表 / RLS / 能力种子双表同步
DO $$
DECLARE r record;
BEGIN
  IF to_regclass('public.sample_record') IS NULL THEN
    RAISE EXCEPTION 'verify: sample_record 表缺失（0051）';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE relname='sample_record') THEN
    RAISE EXCEPTION 'verify: sample_record 未启用 RLS';
  END IF;
  IF NOT has_table_privilege('icap_app','sample_record','INSERT') THEN
    RAISE EXCEPTION 'verify: icap_app 应对 sample_record 有写权限';
  END IF;
  FOR r IN SELECT rc FROM unnest(ARRAY['sales_rep','sales_supervisor','sales_manager']) AS rc LOOP
    IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                    WHERE role_code=r.rc AND capability='sample:manage' AND effect='allow') THEN
      RAISE EXCEPTION 'verify: 角色 % 应有 sample:manage（0051）', r.rc;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                  WHERE role_code='system_admin' AND capability='sample:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: system_admin 应有 sample:manage（0051）';
  END IF;
  -- 市场 / 运营线不持有寄样能力（寄样属销售转化 M3）
  IF EXISTS (SELECT 1 FROM icap_role_permission
              WHERE role_code IN ('ops_specialist','ops_supervisor','marketing_manager')
                AND capability IN ('sample:view','sample:manage') AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sample:view / sample:manage 不应授予市场 / 运营岗（0051）';
  END IF;
  -- 默认基线快照同步（否则「恢复默认设置」会把本次授予抹掉）
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission_default
                  WHERE role_code='sales_rep' AND capability='sample:manage' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: sample:manage 未入默认基线快照（0051）';
  END IF;
END $$;

-- 29) 采集过滤国别判定落队列（迁移 0064）：region_review 枚举 + 规则具备销售地区两键
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_rq_type'
                   AND pg_get_constraintdef(oid) LIKE '%region_review%') THEN
    RAISE EXCEPTION 'verify: review_queue.chk_rq_type 应含 region_review（0064）';
  END IF;
  -- ①过滤关的国别判定直接读这两个 jsonb 键，缺键即不参与（不默认拦全国），故种子必须带键
  IF NOT EXISTS (SELECT 1 FROM compliance_rule WHERE org_id=1 AND code='collection_filter'
                   AND config ? 'excludedCountries' AND config ? 'targetCountries') THEN
    RAISE EXCEPTION 'verify: collection_filter 应带 targetCountries / excludedCountries 两键（0020 起，①过滤关据此判定）';
  END IF;
END $$;

-- 30) 客户黑名单（迁移 0065）：列族 + 枚举/配对 CHECK + 部分索引 + customer:blacklist 能力（经理+主管）
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name='customer' AND column_name='blacklist_state') THEN
    RAISE EXCEPTION 'verify: customer.blacklist_state 列不存在（0065）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_cust_blacklist'
                   AND pg_get_constraintdef(oid) LIKE '%blacklisted%') THEN
    RAISE EXCEPTION 'verify: customer.chk_cust_blacklist 应限 blacklisted/released 枚举（0065）';
  END IF;
  -- 拉黑与解除都必须留原因（①过滤关拦截理由与台账同源，缺因无法申诉）
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_cust_blacklist_pair') THEN
    RAISE EXCEPTION 'verify: customer.chk_cust_blacklist_pair（拉黑/解除必带原因）不存在（0065）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='idx_customer_blacklisted') THEN
    RAISE EXCEPTION 'verify: idx_customer_blacklisted 部分索引不存在（0065）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                  WHERE role_code IN ('sales_manager','sales_supervisor')
                    AND capability='customer:blacklist' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: customer:blacklist 未授销售部经理/主管（0065）';
  END IF;
  IF EXISTS (SELECT 1 FROM icap_role_permission
              WHERE role_code IN ('sales_rep','marketing_manager','ops_specialist','ops_supervisor')
                AND capability='customer:blacklist' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: customer:blacklist 不应授予一线岗与市场/运营岗（0065）';
  END IF;
  -- 新增能力点必须同时补授 system_admin，否则 admin 403
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission
                  WHERE role_code='system_admin' AND capability='customer:blacklist' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: customer:blacklist 未授 system_admin（0065）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM icap_role_permission_default
                  WHERE role_code='sales_supervisor' AND capability='customer:blacklist' AND effect='allow') THEN
    RAISE EXCEPTION 'verify: customer:blacklist 未入默认基线快照（0065）';
  END IF;
END $$;

-- ── 31) 采集频率上限退役（0066）──────────────────────────────────────────────
-- M6-01 的 collection_filter 不再声明全局 maxRateRps；采集节奏唯一口径在数据源侧
-- collection_source.config.pullIntervalMin（每渠道独立，由调度器消费）。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM compliance_rule WHERE org_id=1 AND code='collection_filter' AND config ? 'maxRateRps') THEN
    RAISE EXCEPTION 'verify: collection_filter 仍含 maxRateRps（0066 应已移除，采集节奏见 collection_source.config.pullIntervalMin）';
  END IF;
END $$;

-- ── 32) 客户画像（0067）──────────────────────────────────────────────────
-- 三道关放行自动建档要写国别/官网/生命周期，M5-03 需完整画像列；枚举 CHECK 与后端
-- apps/icap-api/src/customer/customer.service.ts 的值域同源。
DO $$
DECLARE c text;
BEGIN
  FOREACH c IN ARRAY ARRAY[
    'industry','employee_scale','founded_year','annual_revenue','address','city','main_products',
    'target_markets','social_links','purchase_cycle','payment_terms','incoterm_pref',
    'lifecycle_stage','source_detail','tags','remark','profile_filled_at','profile_updated_by'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_name='customer' AND column_name=c) THEN
      RAISE EXCEPTION 'verify: customer.% 列不存在（0067）', c;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_cust_trade_role') THEN
    RAISE EXCEPTION 'verify: customer.chk_cust_trade_role（贸易角色枚举，复用 type 列）不存在（0067）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_cust_lifecycle') THEN
    RAISE EXCEPTION 'verify: customer.chk_cust_lifecycle（生命周期枚举）不存在（0067）';
  END IF;
  -- 历史行不得违反新枚举（库内旧值 brand/retail/trader 均应在值域内）
  IF EXISTS (SELECT 1 FROM customer WHERE type IS NOT NULL AND type NOT IN
               ('manufacturer','brand','trader','retail','wholesale','distributor','ecommerce','contractor','agent','end_user','other')) THEN
    RAISE EXCEPTION 'verify: customer.type 存在不在贸易角色值域内的历史值（0067）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='idx_customer_lifecycle') THEN
    RAISE EXCEPTION 'verify: idx_customer_lifecycle 部分索引不存在（0067）';
  END IF;
  -- JSONB 列必须有默认值：自动建档不写这些列，无默认会 NOT NULL 违约
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name='customer' AND data_type='jsonb' AND column_name IN ('target_markets','social_links','tags')
                AND column_default IS NULL) THEN
    RAISE EXCEPTION 'verify: customer 画像 JSONB 列应带默认值（0067）';
  END IF;
END $$;

-- ── 33) 客户入册闸门（0068）──────────────────────────────────────────────
-- M5-03 只列「背调通过」的客户：三道关建的是查重锚点（admitted_at 为空），
-- 入册由 apps/icap-api/src/diligence/diligence.service.ts 的 #admitCustomer 写入（approved/overridden）。
DO $$
DECLARE c text;
BEGIN
  FOREACH c IN ARRAY ARRAY['admitted_at','admitted_by','admitted_source'] LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_name='customer' AND column_name=c) THEN
      RAISE EXCEPTION 'verify: customer.% 列不存在（0068）', c;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_cust_admitted_source') THEN
    RAISE EXCEPTION 'verify: customer.chk_cust_admitted_source（入册方式枚举）不存在（0068）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_cust_admitted_pair') THEN
    RAISE EXCEPTION 'verify: customer.chk_cust_admitted_pair（入册三列成组）不存在（0068）';
  END IF;
  -- 入册方式值域与后端写入、apps/web/src/pages/ops/labels.ts 的中文映射同源
  IF EXISTS (SELECT 1 FROM customer WHERE admitted_source IS NOT NULL
               AND admitted_source NOT IN ('diligence','manual','import')) THEN
    RAISE EXCEPTION 'verify: customer.admitted_source 存在枚举外历史值（0068）';
  END IF;
  -- 不得出现「有入册人/来源却无入册时刻」或反过来的脏留痕（与 CHECK 同口径再校存量行）
  IF EXISTS (SELECT 1 FROM customer
              WHERE (admitted_at IS NULL AND (admitted_source IS NOT NULL OR admitted_by IS NOT NULL))
                 OR (admitted_at IS NOT NULL AND admitted_source IS NULL)) THEN
    RAISE EXCEPTION 'verify: customer 入册列不成组（0068）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='idx_customer_pending_admit') THEN
    RAISE EXCEPTION 'verify: idx_customer_pending_admit 部分索引不存在（0068）';
  END IF;
END $$;

-- ── 34) 工作日历并入超时规则（0087）──────────────────────────────────────
-- 取消「工作日历」独立页（原 M6-07）后，计时基准与计时阈值同页维护：
-- 编号快照（64 页 / 228 功能点）、库内注释、已灌数据里的旧页号文案必须同批次对齐。
DO $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM icap_setting WHERE key = 'module.numbering' AND org_id = 1;
  IF v IS NULL THEN
    RAISE EXCEPTION 'verify: icap_setting(module.numbering) 快照缺失（0087）';
  END IF;
  IF v->>'version' <> 'V2.2' THEN
    RAISE EXCEPTION 'verify: module.numbering.version=% 应为 V2.2（0087）', v->>'version';
  END IF;
  IF v->>'l2_pages' <> '64' OR v->>'l3_features' <> '228' THEN
    RAISE EXCEPTION 'verify: module.numbering 规模口径 %/% 应为 64/228（0087）', v->>'l2_pages', v->>'l3_features';
  END IF;
  IF v->'pages'->>'M6' LIKE '%工作日历%' THEN
    RAISE EXCEPTION 'verify: module.numbering.pages.M6 仍含已退役的「工作日历」独立页（0087）';
  END IF;
  IF v->>'m6_calendar_merged' IS NULL THEN
    RAISE EXCEPTION 'verify: module.numbering 缺 m6_calendar_merged 说明（0087）';
  END IF;
  -- 表注释：工作日历改由 M6-06 页内维护，不得再指向已退役页号
  IF obj_description('work_calendar'::regclass, 'pg_class') NOT LIKE '%M6-06%'
     OR obj_description('work_calendar'::regclass, 'pg_class') LIKE '%M6-07%' THEN
    RAISE EXCEPTION 'verify: work_calendar 表注释未随 0087 换算（仍引用退役页号）';
  END IF;
  IF obj_description('agent_policy'::regclass, 'pg_class') NOT LIKE '%M6-07 风控设置%' THEN
    RAISE EXCEPTION 'verify: agent_policy 表注释未随 0087 换算（风控设置应为 M6-07）';
  END IF;
  -- 已灌数据里的旧页号文案应已改写（留痕表不在此列，属审计证据）；旧页号需原样写出才能比对
  IF EXISTS (SELECT 1 FROM approval_item WHERE exec_note LIKE '%M6-10%' OR chain_desc LIKE '%M6-10%') THEN -- code-refs:allow-legacy
    RAISE EXCEPTION 'verify: approval_item 仍残留 0087 前的旧审批会签页号文案（0087）';
  END IF;
  IF EXISTS (SELECT 1 FROM advisory WHERE detail::text LIKE '%工作日历（M6-07）%') THEN
    RAISE EXCEPTION 'verify: advisory 仍残留「工作日历（M6-07）」旧页号文案（0087）';
  END IF;
END $$;

SELECT 'verify.sql: WP-01 + WP-02 + WP-02A + WP-03 + WP-04 + WP-05 + WP-06 + WP-07 + WP-08 + WP-09 + WP-10 + WP-11 + WP-12A + WP-12 + WP-13 + WP-14 + WP-15 + WP-16 + WP-17 + WP-18 + WP-08R + 字段注释覆盖 + M6/M9 区隔（0045） + 通知留痕独立能力（0046） + 寄样登记（0051） + 分派与公海收口（0052） + 采集过滤国别判定（0064） + 客户黑名单（0065） + 采集频率上限退役（0066） + 客户画像（0067） + 客户入册闸门（0068） + 工作日历并入超时规则（0087）断言通过' AS result;

ROLLBACK;

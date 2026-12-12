-- ============================================================================
-- Migration 0027 — 字段含义注释（日历 / 一致性 / 跨境摆渡 / 审计 / 飞书）
-- 覆盖：work_calendar / outbox_event / ferry_task / agent_audit_event / feishu_event
-- 纪律：只写 COMMENT ON，不改结构、不改数据；col 为空串表示表级注释；
--       列存在性经 pg_attribute 校验，缺失列跳过并 NOTICE，不会中断迁移。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等。
-- ============================================================================

DO $$
DECLARE
  r        record;
  n_table  int := 0;
  n_column int := 0;
  n_skip   int := 0;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      --------------------------------------------------------------- work_calendar
      ('work_calendar', '', '工作日历（M6-08）：SLA 计时的唯一数据侧；缺日期由应用层回落周一至周五 09:00–18:00 并告警 source=fallback（不入库）'),
      ('work_calendar', 'id', '日历行主键'),
      ('work_calendar', 'org_id', '组织隔离键，恒为 1'),
      ('work_calendar', 'day', '日期；(org_id, day, team_scope) 唯一'),
      ('work_calendar', 'day_type', '日期性质：work 工作日 / rest 休息日 / holiday 法定假日 / makeup 调休上班（DB CHECK）；只有 work 与 makeup 计入 SLA 工时'),
      ('work_calendar', 'tz', '时区，默认 Asia/Shanghai；跨国团队按团队范围分别维护'),
      ('work_calendar', 'team_scope', '适用范围：all 全司，或具体团队键（团队级日历优先于 all）'),
      ('work_calendar', 'work_start', '当日起工时 HH:mm（day_type 为 work 或 makeup 时生效，DB CHECK 正则校验格式）'),
      ('work_calendar', 'work_end', '当日止工时 HH:mm'),
      ('work_calendar', 'note', '备注（如节假日名称、调休依据）'),
      ('work_calendar', 'source', '维护来源：manual 手工录入 / import 批量导入'),
      ('work_calendar', 'created_at', '创建时间'),
      ('work_calendar', 'updated_at', '最近更新时间（触发器自动维护）'),
      ('work_calendar', 'deleted_at', '软删时间；NULL 表示在用（范围查询索引带此条件）'),

      ---------------------------------------------------------------- outbox_event
      ('outbox_event', '', 'Outbox 事务性事件表（横切一致性）：与业务变更同事务写入，禁止先写后发；由 relay 投递 BullMQ，指数退避重试并支持 DLQ'),
      ('outbox_event', 'id', '事件主键'),
      ('outbox_event', 'org_id', '组织隔离键，恒为 1'),
      ('outbox_event', 'topic', '事件主题：ownership.changed 归属变更、funnel.projected 漏斗投影等，决定消费端处理逻辑'),
      ('outbox_event', 'payload', '事件载荷 jsonb（变更前后关键值与目标对象）'),
      ('outbox_event', 'dedup_key', '幂等键（形如 ownership:<id>:<ts>）；非空时全库唯一，重复登记不产生第二条'),
      ('outbox_event', 'status', '投递状态：pending 待投 / dispatched 已投 / failed 待重试 / dead 死信（DB CHECK）'),
      ('outbox_event', 'attempts', '已投递尝试次数（超限转 dead）'),
      ('outbox_event', 'last_error', '最近一次失败原因，排障用'),
      ('outbox_event', 'created_at', '登记时间（同事务），也是重试排序依据'),
      ('outbox_event', 'dispatched_at', '投递成功时间'),

      ------------------------------------------------------------------ ferry_task
      ('ferry_task', '', '跨境摆渡任务（M8-03）：task_id + attempt 幂等、方向与前缀防环、租约心跳领取、DLQ 归因、出境清单引用'),
      ('ferry_task', 'id', '任务行主键'),
      ('ferry_task', 'org_id', '组织隔离键，恒为 1'),
      ('ferry_task', 'task_id', '摆渡任务业务 ID；(org_id, task_id, attempt) 唯一，重试以 attempt 递增生成新行'),
      ('ferry_task', 'attempt', '重试序号（默认 0），与 task_id 共同构成幂等键'),
      ('ferry_task', 'direction', '方向：outbound 出境 / inbound 入境（DB CHECK）'),
      ('ferry_task', 'prefix', '对象存储前缀（tasks/ 或 results、meta、shots/），前缀规则用于防止往返成环'),
      ('ferry_task', 'source_region', '起始地域：cn / sg'),
      ('ferry_task', 'dest_region', '目标地域：sg / cn'),
      ('ferry_task', 'status', '状态机：pending 待领 / running 执行中 / success 成功 / failed 待重试 / dead 死信（DB CHECK）'),
      ('ferry_task', 'lease_owner', '当前领取该任务的 worker 实例标识'),
      ('ferry_task', 'lease_until', '租约到期时刻；过期未心跳则可被其他 worker 抢占，避免任务卡死'),
      ('ferry_task', 'heartbeat_at', '最近一次心跳时间'),
      ('ferry_task', 'attempts', '已执行次数（与 attempt 区分：本列统计实际尝试）'),
      ('ferry_task', 'max_attempts', '最大重试次数，默认 3；超过即转 dead 进 DLQ'),
      ('ferry_task', 'manifest', '出境字段清单 jsonb 数组（仅非个人检索键）；100% 同步写入 agent_audit_event 留痕'),
      ('ferry_task', 'dlq_reason', '进入死信队列的原因归因（供人工处置）'),
      ('ferry_task', 'trace_id', 'uuid 追踪 ID，串联审计与对象存储产物'),
      ('ferry_task', 'created_at', '任务登记时间'),
      ('ferry_task', 'updated_at', '最近更新时间（触发器 trg_ferry_task_updated 自动维护）'),
      ('ferry_task', 'completed_at', '完成（成功或终态）时间'),

      ----------------------------------------------------------- agent_audit_event
      ('agent_audit_event', '', '全链路审计底座（仅追加，保留不少于 2 年）：意图 → 规划 → 授权 → 工具 → 产出；UPDATE/DELETE 被触发器拒绝，业务账号仅 SELECT + INSERT'),
      ('agent_audit_event', 'id', '审计事件主键'),
      ('agent_audit_event', 'org_id', '组织隔离键，恒为 1'),
      ('agent_audit_event', 'trace_id', 'uuid 追踪主键：一次请求/任务的全部事件按此串联回放'),
      ('agent_audit_event', 'actor_type', '操作主体类型：user 人 / system 系统作业 / agent 智能体（DB CHECK）'),
      ('agent_audit_event', 'actor_id', '操作主体 ID（通常为 icap_user.id）；系统或自动触发可为 NULL'),
      ('agent_audit_event', 'intent', '动作意图，如 tripgate_adjudicate、funnel.submit、audit.export'),
      ('agent_audit_event', 'plan', 'Agent 规划描述（思考链摘要），人工作业可为 NULL'),
      ('agent_audit_event', 'tool_id', '被调用的工具/接口标识，如 tripgate.raw、funnel.event'),
      ('agent_audit_event', 'authz', '授权判定结果：allow 放行 / ask 需人工确认 / deny 拒绝（DB CHECK）'),
      ('agent_audit_event', 'output_ref', '产出引用（对象主键、OSS 路径或回链文本）'),
      ('agent_audit_event', 'dlp_result', '数据防泄漏检查结果：clean 无敏感 / masked 已脱敏 / blocked 已拦截'),
      ('agent_audit_event', 'payload', '详情 jsonb：前后值、参数摘要、出境清单、裁定内容等'),
      ('agent_audit_event', 'created_at', '事件发生时间（审计时序基准）'),

      ------------------------------------------------------------------ feishu_event
      ('feishu_event', '', '飞书消息事件留痕（M10）：出站/入站均记账，只存脱敏摘要与回链，不含客户 PII 全文与明文口令；dedupe_key 保证幂等'),
      ('feishu_event', 'id', '事件主键'),
      ('feishu_event', 'org_id', '组织隔离键，恒为 1'),
      ('feishu_event', 'direction', '方向：inbound 入站 / outbound 出站（DB CHECK）'),
      ('feishu_event', 'channel', '通道：group_webhook 群机器人 / bot_p2p 应用私聊（DB CHECK）'),
      ('feishu_event', 'kind', '消息类型：notify 业务通知 / temp_password 临时密码直发 / verify_code 二次因子 / inbound 入站消息（DB CHECK）'),
      ('feishu_event', 'open_id', '飞书侧身份 open_id，与 ICAP 用户一一对应'),
      ('feishu_event', 'user_id', '对应的 icap_user(id)（逻辑引用，便于按人查询触达记录）'),
      ('feishu_event', 'message_id', '飞书消息 ID：出站为投递回执标识，入站参与幂等'),
      ('feishu_event', 'event_id', '飞书事件 ID（入站幂等键）'),
      ('feishu_event', 'dedupe_key', '幂等键（入站取 event_id 或 message_id，出站取 trace 加 kind）；未删除集合内 (org_id, dedupe_key) 唯一，重复事件不二次入库'),
      ('feishu_event', 'status', '投递状态：pending 待发 / sent 已发 / failed 失败 / degraded 已降级 / received 入站已收（DB CHECK）'),
      ('feishu_event', 'content_digest', '内容摘要（PII 已脱敏，非全文），用于列表展示与排查'),
      ('feishu_event', 'link', '回链：点开回到 ICAP 经鉴权后查看全文原文'),
      ('feishu_event', 'error', '失败原因（触发降级与重试策略）'),
      ('feishu_event', 'trace_id', 'uuid 追踪 ID，与 agent_audit_event 串联'),
      ('feishu_event', 'created_at', '记录创建时间'),
      ('feishu_event', 'updated_at', '最近更新时间（触发器 trg_feishu_event_updated 自动维护）'),
      ('feishu_event', 'delivered_at', '实际送达或接收时间'),
      ('feishu_event', 'deleted_at', '软删时间；NULL 表示在册（幂等唯一索引带此条件）')
    ) AS t(tbl, col, txt)
  LOOP
    IF r.col = '' THEN
      IF to_regclass('public.' || r.tbl) IS NOT NULL THEN
        EXECUTE format('COMMENT ON TABLE %I IS %L', r.tbl, r.txt);
        n_table := n_table + 1;
      ELSE
        RAISE NOTICE '注释跳过（表不存在）: %', r.tbl;
        n_skip := n_skip + 1;
      END IF;
    ELSIF EXISTS (
      SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
       WHERE n.nspname = 'public' AND c.relname = r.tbl
         AND a.attname = r.col AND a.attnum > 0 AND NOT a.attisdropped
    ) THEN
      EXECUTE format('COMMENT ON COLUMN %I.%I.%I IS %L', 'public', r.tbl, r.col, r.txt);
      n_column := n_column + 1;
    ELSE
      RAISE NOTICE '注释跳过（列不存在）: %.%', r.tbl, r.col;
      n_skip := n_skip + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '0027 平台运维域注释完成：表 % 条、列 % 条、跳过 % 条', n_table, n_column, n_skip;
END $$;

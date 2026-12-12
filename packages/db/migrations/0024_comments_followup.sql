-- ============================================================================
-- Migration 0024 — 字段含义注释（首响跟进与发送合规域）
-- 覆盖：inquiry_draft / consent_record / send_exception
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
      ------------------------------------------------------------ inquiry_draft
      ('inquiry_draft', '', 'AI 首响/跟进草稿（M3-02）：100% 人工审定后方可发送；承诺类（tier=commit）强制主管及以上审定且只能引用已验证知识'),
      ('inquiry_draft', 'id', '草稿主键'),
      ('inquiry_draft', 'org_id', '组织隔离键，恒为 1，配合 RLS 策略 org_isolation'),
      ('inquiry_draft', 'inquiry_id', '所属询盘 inquiry(id)（NOT NULL）：草稿始终挂在一条询盘上'),
      ('inquiry_draft', 'customer_id', '冗余的客户引用 customer(id)，便于按客户聚合查看触达'),
      ('inquiry_draft', 'channel', '拟发送渠道：email / whatsapp / facebook / instagram / linkedin / alibaba 等（DB CHECK 枚举，含 manual 与 feishu_forward）'),
      ('inquiry_draft', 'kind', '草稿类型：first_response 首响 / followup_2 二次跟进 / followup_3 三次跟进 / receipt 回执（DB CHECK）'),
      ('inquiry_draft', 'tier', '内容性质：info 信息类 / commit 承诺类（含价格、交期、认证承诺，审定与知识引用门控更严）'),
      ('inquiry_draft', 'status', '审核状态机：pending_review 待审 / approved 已批准 / rejected 驳回 / voided 作废（DB CHECK；approved 必须有 reviewed_by，自动回执豁免）'),
      ('inquiry_draft', 'lang', '草稿正文语种，默认 en，取客户偏好语言'),
      ('inquiry_draft', 'subject', '草稿主题行'),
      ('inquiry_draft', 'body', '草稿正文（审定与发送的实际内容；承诺类片段须可回溯到 knowledge_refs）'),
      ('inquiry_draft', 'knowledge_refs', '引用溯源数组 jsonb：[{id, version, tier, commitment}]，记录生成时用到的知识条目及其版本与证据等级'),
      ('inquiry_draft', 'last_touch_ref', '二/三次跟进锚定的最近一次已发送触达标识，保证跟进上下文连续'),
      ('inquiry_draft', 'auto_receipt', 'true 表示渠道自动回执：即时生成、不计入首响、不得含承诺内容（DB CHECK 强制 tier=info）'),
      ('inquiry_draft', 'sendable', '是否可发送：审定后由状态、承诺门控、归属校验、通道许可综合计算，false 时发送接口拒绝'),
      ('inquiry_draft', 'owner_person_id', '生成时刻的收件归属快照，发件权限（M6-07）校验基准；归属变更后旧草稿仍按快照判定'),
      ('inquiry_draft', 'created_by', '创建人 icap_user(id)；Agent 自动生成时为触发用户或 NULL'),
      ('inquiry_draft', 'created_agent', '生成该草稿的 Agent 标识（本阶段为 mock 首响 Agent）'),
      ('inquiry_draft', 'reviewed_by', '人工审定人 icap_user(id)；status=approved 时必填（自动回执豁免）'),
      ('inquiry_draft', 'reviewed_at', '审定时间'),
      ('inquiry_draft', 'review_reason', '审定意见或驳回理由'),
      ('inquiry_draft', 'void_reason', '作废原因（询盘转派、客户已回复等导致草稿不再发送）'),
      ('inquiry_draft', 'sent_at', '实际发送时间：首响达标判定的完成时刻'),
      ('inquiry_draft', 'sent_message_id', '发送成功回执消息 ID（首响事实源自 message，不另立触达表）'),
      ('inquiry_draft', 'first_response_work_hours', '有效询盘入库到发送所消耗的工作小时（按工作日历计算，扣除红线挂起时段）'),
      ('inquiry_draft', 'first_response_sla_hours', '该询盘适用的首响 SLA 工作小时（A 级 4、其余 24）'),
      ('inquiry_draft', 'first_response_met', '首响是否达标：work_hours 不超过 sla_hours 即为 true，BI 与工作台直接取用'),
      ('inquiry_draft', 'trace_id', '全链路追踪 ID（varchar(64)，串联审计事件与渠道回执）'),
      ('inquiry_draft', 'created_at', '草稿生成时间'),
      ('inquiry_draft', 'updated_at', '最近更新时间（触发器 trg_draft_updated 自动维护）'),
      ('inquiry_draft', 'deleted_at', '软删时间；NULL 表示有效（待审队列索引带此条件）'),

      ------------------------------------------------------------ consent_record
      ('consent_record', '', '通道许可记录（GDPR / CAN-SPAM）：承诺类内容与群发的前置校验依据，撤回后即刻停止相应触达'),
      ('consent_record', 'id', '许可记录主键'),
      ('consent_record', 'org_id', '组织隔离键，恒为 1'),
      ('consent_record', 'customer_id', '许可归属客户 customer(id)'),
      ('consent_record', 'contact_id', '逻辑引用 contact（有意不加外键）：允许保留已删除联系人的历史许可证据'),
      ('consent_record', 'channel', '许可适用渠道（email / whatsapp / facebook / instagram / linkedin 等，逐渠道独立授权）'),
      ('consent_record', 'state', '许可状态：granted 已授权 / withdrawn 已撤回 / unknown 未知（DB CHECK）；unknown 按保守策略禁止承诺类与群发'),
      ('consent_record', 'source', '许可来源：signup 注册 / email_reply 回复推定 / manual 人工录入 / platform 平台同步'),
      ('consent_record', 'evidence', '许可证据文本（时间、出处、原文摘录），用于合规举证'),
      ('consent_record', 'granted_at', '授权生效时间'),
      ('consent_record', 'withdrawn_at', '撤回时间；非 NULL 表示许可已失效'),
      ('consent_record', 'created_at', '记录创建时间'),
      ('consent_record', 'updated_at', '最近更新时间（触发器自动维护）'),

      ------------------------------------------------------------ send_exception
      ('send_exception', '', '发件白名单例外（M6-07）：允许非归属人越归属发送，须主管审批且未过期，否则发送拦截'),
      ('send_exception', 'id', '例外记录主键'),
      ('send_exception', 'org_id', '组织隔离键，恒为 1'),
      ('send_exception', 'customer_id', '涉及客户 customer(id)（NOT NULL）'),
      ('send_exception', 'person_id', '被授权可越归属发送的人；(org_id, customer_id, person_id) 在未删除集合内唯一'),
      ('send_exception', 'approved_by', '主管审批人；NULL 视为未批，发送时直接拦截'),
      ('send_exception', 'approved_at', '审批通过时间'),
      ('send_exception', 'until_at', '例外到期时间；NULL 表示长期有效（慎用）'),
      ('send_exception', 'reason', '申请理由（协作代跟、原归属人休假等留痕）'),
      ('send_exception', 'created_at', '创建时间'),
      ('send_exception', 'updated_at', '最近更新时间（触发器自动维护）'),
      ('send_exception', 'deleted_at', '软删时间；NULL 表示例外仍登记在册')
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
  RAISE NOTICE '0024 跟进与发送合规域注释完成：表 % 条、列 % 条、跳过 % 条', n_table, n_column, n_skip;
END $$;

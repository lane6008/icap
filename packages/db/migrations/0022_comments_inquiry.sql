-- ============================================================================
-- Migration 0022 — 字段含义注释（询盘与采集域）
-- 覆盖：inquiry / funnel_event / review_queue / inquiry_raw / collection_source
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
      -- ------------------------------------------------------------------ inquiry
      ('inquiry', '', '有效询盘主对象（结构化）：三道关结论、评分分级、SLA 与漏斗投影的唯一业务落点；删除为软删（deleted_at）'),
      ('inquiry', 'id', '询盘主键（自增 IDENTITY）；funnel_event、inquiry_draft、quotation、review_queue 等以 inquiry_id 引用'),
      ('inquiry', 'org_id', '组织隔离键，恒为 1，配合 RLS 策略 org_isolation'),
      ('inquiry', 'customer_id', '指向 customer(id)：第③道查重关归一后的客户，新客户由建档流程先行创建'),
      ('inquiry', 'raw_id', '指向 inquiry_raw(id)：本询盘对应的采集台账原始件；台账页反查三关状态即按此列 LATERAL 关联'),
      ('inquiry', 'channel', '来源渠道：alibaba / mic / globalsources / email / website / whatsapp / facebook / instagram / linkedin / card / manual / feishu_forward（DB CHECK 限枚举）'),
      ('inquiry', 'external_ref', '渠道侧原始 ID；(org_id, channel, external_ref) 在未删除集合内部分唯一——软删不占位、同键走复活，重复抓取不产生第二条'),
      ('inquiry', 'elements', '询盘要素快照 jsonb：产品、型号、数量、规格、目的港、认证、交期、付款、预算等；第②道识别关抽取结果，缺失项不填'),
      ('inquiry', 'purchase_stage', '客户采购阶段（询价 / 比价 / 打样 / 寻源等），影响分级与话术选择'),
      ('inquiry', 'score', '询盘评分 0–100（两位小数），五维加权：诚意、匹配度、规格明确度、真实性、紧迫度'),
      ('inquiry', 'level', '询盘级 A / B / C / D（A 最高，由 score 与关键要素完整度派生，可被人工修正并留痕）'),
      ('inquiry', 'triage', '三道关结论 jsonb，是修正后的权威版本：filter（pass/category/confidence/reason）、identify（elements/purchaseStage/confidence/graded/missingCritical/reason）、dedup（decision/confidence/reason/mergedCustomerId），人工裁定时追加 adjudication 附注'),
      ('inquiry', 'confidence', '综合置信度 0–1（DB CHECK 限区间）；低于阈值进 low_confidence_triage 人工队列'),
      ('inquiry', 'funnel_stage', '漏斗阶段只读投影：S1…S8 / lost。唯一写来源是 funnel_event 事件重放（icap_projection 角色），业务账号无该列 UPDATE 权限且受 trg_inquiry_projection_guard 守卫；人工改阶段须走漏斗事件接口'),
      ('inquiry', 'stage_entered_at', '进入当前阶段的时间（投影列，随最后一条漏斗事件的 created_at 重放写入）'),
      ('inquiry', 'owner_person_id', '归属人只读投影，指向 person(id)；唯一权威源是 ownership 表，由 icap_ownership_sync 同步，NULL 表示公海'),
      ('inquiry', 'sla_due_at', '首响 SLA 截止时刻（工作日历推算：A 级 4 工作小时、其余 24 工作小时；红线挂起时顺延）'),
      ('inquiry', 'source', '入库方式：auto 采集链路 / manual 人工录入'),
      ('inquiry', 'status', '处置状态：active 有效 / review 待人工复核 / rejected 废单（可申诉）；与三道关 disposition（accepted/review/rejected）一一对应'),
      ('inquiry', 'embedding', '询盘文本向量 vector(1536)，用于相似询盘检索与查重辅助'),
      ('inquiry', 'created_at', '入库时刻，即首响 SLA 的计时锚点（不是客户发出时间）'),
      ('inquiry', 'updated_at', '最近更新时间（触发器 trg_inquiry_updated 自动维护）'),
      ('inquiry', 'deleted_at', '软删时间；NULL 表示有效在册，业务查询一律带 deleted_at IS NULL'),

      ------------------------------------------------------------- funnel_event
      ('funnel_event', '', '漏斗阶段事件流：阶段状态的唯一事实源（事件溯源），仅追加——UPDATE/DELETE 被 deny_audit_mutation 触发器拒绝，纠正只能追加补偿事件；授权仅 SELECT + INSERT'),
      ('funnel_event', 'id', '事件主键'),
      ('funnel_event', 'org_id', '组织隔离键，恒为 1'),
      ('funnel_event', 'inquiry_id', '所属询盘 inquiry(id)'),
      ('funnel_event', 'from_stage', '变更前阶段；该询盘首条事件可为 NULL'),
      ('funnel_event', 'to_stage', '变更后阶段 S1…S8 / lost（DB CHECK）；投影值取按 created_at 排序的最后一条事件的 to_stage'),
      ('funnel_event', 'event_type', '事件类型：auto 自动推进 / manual 人工推进 / revive 复活 / revert 回退 / skip 跳级 等'),
      ('funnel_event', 'actor_user_id', '操作人 icap_user(id)；系统自动触发为 NULL'),
      ('funnel_event', 'actor_agent', '触发变更的 Agent 标识（系统侧动作留痕）'),
      ('funnel_event', 'reason', '变更理由：回退、跳级、置 lost 等必填，供审计与复核追溯'),
      ('funnel_event', 'trace_id', '全链路追踪 ID（varchar，与 agent_audit_event.trace_id 同值串联一次操作）'),
      ('funnel_event', 'created_at', '事件发生时间；同时是投影 stage_entered_at 的取值来源'),

      ------------------------------------------------------------- review_queue
      ('review_queue', '', '统一人工处理队列（M1 三视角与 M4 预警共用）；closed_at + outcome 表达处理结论并回流为优化样本'),
      ('review_queue', 'id', '队列项主键'),
      ('review_queue', 'org_id', '组织隔离键，恒为 1'),
      ('review_queue', 'queue_type', '队列类型：low_confidence_triage 低置信分级 / dedup_review 查重仲裁 / missing_elements 要素缺失 / reject_appeal 废单申诉 / level_fix 等级修正 / diligence_review 背调确认可开发 / draft_review 草稿审定 / countersign 职能会签 / pia_task 合规任务 / recycle_confirm 回收确认（DB CHECK 限枚举）'),
      ('review_queue', 'ref_type', '关联对象类型：inquiry / customer / raw / draft / deal（DB CHECK）'),
      ('review_queue', 'ref_id', '关联对象主键，配合 ref_type 定位具体记录'),
      ('review_queue', 'priority', '优先级，1 为最高，默认 5；同队列排序时先处理数值小者'),
      ('review_queue', 'assigned_role', '应处理的角色代码（如 sales_supervisor）；NULL 表示不限角色'),
      ('review_queue', 'assigned_user_id', '指定处理人 icap_user(id)；NULL 表示由角色竞争领取'),
      ('review_queue', 'reason', '入队原因（如三道关复核理由、人工裁定理由）'),
      ('review_queue', 'due_at', '处理截止时刻（由工作日历推算，如复核不超过 4 工作小时）'),
      ('review_queue', 'closed_at', '关闭时间；NULL 表示待处理（部分索引 idx_rq_open 只覆盖未关闭项）'),
      ('review_queue', 'outcome', '处理结论 jsonb，关闭时必填（如 adjudicated / reason / actorUserId），用于回流优化与追溯'),
      ('review_queue', 'sla_paused', 'true 表示该项 SLA 计时挂起（背调红线等）'),
      ('review_queue', 'pause_reason', '挂起原因'),
      ('review_queue', 'created_at', '入队时间'),
      ('review_queue', 'updated_at', '最近更新时间（触发器自动维护）'),

      ------------------------------------------------------------- inquiry_raw
      ('inquiry_raw', '', '采集台账（原始件留痕，M2-03）：仅追加——icap_app 只有 SELECT / INSERT 权限，且 trg_inquiry_raw_append_only 拒绝 UPDATE 与 DELETE；三道关后的可改结论落在 inquiry，不在本表'),
      ('inquiry_raw', 'id', '台账主键；inquiry.raw_id 与人工裁定接口均以 rawId 引用此值'),
      ('inquiry_raw', 'org_id', '组织隔离键，恒为 1'),
      ('inquiry_raw', 'source_id', '指向 collection_source(id)：入库时使用的数据源配置'),
      ('inquiry_raw', 'channel', '渠道（枚举同 inquiry.channel）'),
      ('inquiry_raw', 'external_ref', '渠道原始 ID；(org_id, channel, external_ref) 部分唯一实现抓取幂等，为空时允许多条（如手动新增）'),
      ('inquiry_raw', 'raw_subject', '原始主题（未清洗，含渠道前后缀）'),
      ('inquiry_raw', 'raw_body', '原始正文全文（邮件/站内信原样留痕）：三道关的输入，也是页面「原文与三关详情」的展示内容'),
      ('inquiry_raw', 'attachments', '附件引用数组 jsonb（OSS key、文件名、类型），不存二进制'),
      ('inquiry_raw', 'lang', '原文语种代码（如 en / de / zh）'),
      ('inquiry_raw', 'received_at', '客户发出或服务端收到时间（业务时间，页面列为「客户发出」）'),
      ('inquiry_raw', 'fetched_at', '系统抓取时间（技术时间，与 received_at 分离，SLA 不用它计时）'),
      ('inquiry_raw', 'triage_filter', '第①道过滤关结论快照（预留列）：因本表禁 UPDATE，实际结论以 inquiry.triage 的 filter 为准'),
      ('inquiry_raw', 'triage_extract', '第②道识别关结论快照（预留列，口径同 triage_filter）'),
      ('inquiry_raw', 'triage_dedup', '第③道查重关结论快照（预留列，口径同 triage_filter）'),
      ('inquiry_raw', 'confidence', '识别综合置信度 0–1（预留列，权威值见 inquiry.confidence）'),
      ('inquiry_raw', 'merged_into_inquiry_id', '指向 inquiry(id)：本原始件归一后生成的询盘；NULL 表示尚未过三道关（部分索引 idx_raw_pending 用于待处理扫描）'),
      ('inquiry_raw', 'trace_id', '采集链路追踪 ID（NOT NULL），串联审计事件与后续处理'),
      ('inquiry_raw', 'ingested_at', '入库时间，台账列表默认排序基准（倒序）'),

      -------------------------------------------------------- collection_source
      ('collection_source', '', '采集数据源配置（M2-04 / M8-01）：凭据只存 KMS 引用，明文口令绝不落库'),
      ('collection_source', 'id', '数据源主键；inquiry_raw.source_id 引用'),
      ('collection_source', 'org_id', '组织隔离键，恒为 1'),
      ('collection_source', 'channel_type', '渠道类型：alibaba / mic / globalsources / email / website / whatsapp / facebook / instagram / linkedin / card / feishu_forward（DB CHECK）'),
      ('collection_source', 'label', '数据源显示名，同渠道多账号或多站点靠它区分；(org_id, channel_type, label) 唯一'),
      ('collection_source', 'region', '接入地域节点：cn / sg，决定是否需要跨境摆渡'),
      ('collection_source', 'access_mode', '接入方式：api / imap / webhook / playwright（DB CHECK）'),
      ('collection_source', 'credential_ref', '凭据引用（KMS 密文或密钥名占位符），不含明文'),
      ('collection_source', 'quota_rps', '限流配额：每秒最大请求数，保护平台条款与账号安全'),
      ('collection_source', 'health', '健康状态：ok / degraded / down（DB CHECK）；非 ok 触发告警与重试策略'),
      ('collection_source', 'last_pull_at', '最近一次抓取完成时间，用于判断是否停摆'),
      ('collection_source', 'terms_note', '平台条款摘要备忘（合规采集边界）'),
      ('collection_source', 'owner_user_id', '数据源责任人 icap_user(id)'),
      ('collection_source', 'enabled', 'false 表示停用：不参与自动轮询与手动拉取'),
      ('collection_source', 'created_at', '创建时间'),
      ('collection_source', 'updated_at', '最近更新时间（触发器自动维护）'),
      ('collection_source', 'deleted_at', '软删时间；NULL 表示在用')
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
  RAISE NOTICE '0022 询盘采集域注释完成：表 % 条、列 % 条、跳过 % 条', n_table, n_column, n_skip;
END $$;

-- ============================================================================
-- Migration 0025 — 字段含义注释（报价审批与背调域）
-- 覆盖：quotation / approval_node / background_report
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
      ----------------------------------------------------------------- quotation
      ('quotation', '', '报价单（M3-03）：对外要素 + 内部成本链快照 + 版本链（取代不覆盖已批准）+ 审批档位；批准后且校验通过方可对外'),
      ('quotation', 'id', '报价单主键（自增 IDENTITY）；approval_node.quotation_id 引用'),
      ('quotation', 'org_id', '组织隔离键，恒为 1，配合 RLS 策略 org_isolation'),
      ('quotation', 'inquiry_id', '来源询盘 inquiry(id)：报价由询盘要素预填'),
      ('quotation', 'customer_id', '报价客户 customer(id)'),
      ('quotation', 'version', '版本号（递增，DB CHECK 大于等于 1）：修订生成新行，不覆盖已批准版本'),
      ('quotation', 'supersedes_id', '指向被本版本取代的上一版本 quotation(id)；NULL 表示独立报价。同一取代链内 (org_id, supersedes_id, version) 唯一'),
      ('quotation', 'status', '状态机：draft 草稿 / pending_review 审批中 / approved 已批准 / rejected 驳回 / voided 作废（DB CHECK；approved 必须有 approved_by）'),
      ('quotation', 'approval_tier', '审批档位：self 自决 / supervisor 主管 / manager_gm 经理或总经理；多档命中取最严，自决也生成已批记录（approver 为本人）'),
      ('quotation', 'elements', '对外报价要素 jsonb：品名、型号、HS、规格、数量、单价、币种、Incoterms 加地点、付款、交期、有效期、MOQ、箱规、认证'),
      ('quotation', 'currency', '报价币种，默认 USD'),
      ('quotation', 'amount_usd', '折算美元总额（两位小数），用于审批档位阈值判定（大额升级）'),
      ('quotation', 'discount_rate', '折扣率 0–1；超过阈值触发主管或更高层审批'),
      ('quotation', 'payment_risk', '付款条款风险：low / low_medium / medium / high / extreme（口径与背调一致，DB CHECK）'),
      ('quotation', 'incoterm', '贸易术语：EXW / FCA / FAS / FOB / CFR / CIF / CPT / CIP / DPU / DAP / DDP（DB CHECK 限枚举）'),
      ('quotation', 'tax_inclusive', 'true 表示报价含目的国税费（DDP / DAP / DPU），需税则校验支撑'),
      ('quotation', 'dest_country', '目的国，ISO-3166 两字母码，税则与反倾销校验输入'),
      ('quotation', 'hs_code', '海关编码，用于关税/反倾销税率查证'),
      ('quotation', 'cost_snapshot', '内部成本链快照 jsonb（材料、工艺、包装、运费、退税等）；缺成本项只存 pending 标记而不出数字，按数据范围脱敏，仅财务会签方可见全链'),
      ('quotation', 'pending_pricing', 'true 表示待核价（存在缺失成本项）：此时对外文件禁止出现数字'),
      ('quotation', 'tariff_check', '税则校验结论 jsonb：verdict 判定、reason 依据、countersign 是否需职能会签、disclaimer 免责口径'),
      ('quotation', 'knowledge_refs', '引用的知识库条目数组 jsonb [{id, version, tier}]：税率、退税率必须来自已验证知识'),
      ('quotation', 'validity_days', '报价有效期天数（与汇率、海运费波动挂钩）'),
      ('quotation', 'expires_at', '报价失效时刻（按批准或创建时间加 validity_days 推算），过期须重新提审'),
      ('quotation', 'sendable', 'true 表示已批准且校验通过，可对外发送；发送前还会复核通道许可与归属'),
      ('quotation', 'created_by', '创建（提报）人 icap_user(id)'),
      ('quotation', 'created_agent', '生成报价草稿的 Agent 标识'),
      ('quotation', 'submitter_id', '提审人 icap_user(id)（可与创建人不同）'),
      ('quotation', 'approved_by', '批准人 icap_user(id)；自决场景为本人，status=approved 时必填'),
      ('quotation', 'approved_at', '批准时间'),
      ('quotation', 'reject_reason', '驳回理由（留痕，供改进与审计）'),
      ('quotation', 'void_reason', '作废原因（客户取消、版本被取代等）'),
      ('quotation', 'trace_id', 'uuid 全链路追踪 ID，串联审批与审计事件'),
      ('quotation', 'created_at', '创建时间'),
      ('quotation', 'updated_at', '最近更新时间（触发器 trg_quot_updated 自动维护）'),
      ('quotation', 'deleted_at', '软删时间；NULL 表示有效（版本唯一索引与待审索引均带此条件）'),

      ------------------------------------------------------------ approval_node
      ('approval_node', '', '报价审批流节点：业务上级 supervisor 与职能会签 countersign 两类，duty_tag 派单，审批 SLA 按工作日历推算'),
      ('approval_node', 'id', '节点主键'),
      ('approval_node', 'org_id', '组织隔离键，恒为 1'),
      ('approval_node', 'quotation_id', '所属报价 quotation(id)（NOT NULL）'),
      ('approval_node', 'node_kind', '节点类型：supervisor 业务上级审批 / countersign 职能会签（DB CHECK）'),
      ('approval_node', 'seq', '节点顺序（同一报价内唯一，部分唯一索引 uq_node_seq）；按序推进，任一节点驳回即终止'),
      ('approval_node', 'duty_tag', '会签职能 finance / legal / tech；countersign 节点必填、supervisor 节点必须为 NULL（DB CHECK 强制）'),
      ('approval_node', 'assignee_person_id', '实际指派处理人（按 duty_tag 命中的职能人员，或缺人升级后的目标）'),
      ('approval_node', 'required_role', 'supervisor 节点要求的上级角色代码：sales_supervisor / sales_manager / gm / owner'),
      ('approval_node', 'status', '节点状态：pending 待处理 / approved 通过 / rejected 驳回（DB CHECK）'),
      ('approval_node', 'decided_by', '决定人 icap_user(id)'),
      ('approval_node', 'decided_at', '决定时间'),
      ('approval_node', 'reason', '审批意见、驳回理由或改判留痕'),
      ('approval_node', 'escalated', 'true 表示缺少该职能会签人，已自动升级处理'),
      ('approval_node', 'escalate_to', '升级目标角色：sales_manager / gm / owner'),
      ('approval_node', 'sla_deadline', '审批截止时刻（工作日历计算）；超时进入预警队列'),
      ('approval_node', 'created_at', '节点创建时间（提审时批量生成）'),
      ('approval_node', 'updated_at', '最近更新时间（触发器 trg_node_updated 自动维护）'),

      -------------------------------------------------------- background_report
      ('background_report', '', '客户背调报告（M3-01）：8 层证据链 + 绿黄红判定 + 合规筛查 + 人工审核状态；命中红线可挂起首响计时'),
      ('background_report', 'id', '报告主键'),
      ('background_report', 'org_id', '组织隔离键，恒为 1'),
      ('background_report', 'customer_id', '被背调客户 customer(id)（与客户维度的长期档案挂钩）'),
      ('background_report', 'inquiry_id', '触发本次背调的询盘 inquiry(id)（询盘维度快调）'),
      ('background_report', 'channel', '分渠道快调方案的来源渠道，决定数据源组合与红线清单'),
      ('background_report', 'scheme', '方案：quick 快调（验收目标 60 秒内）/ deep 深调（DB CHECK）'),
      ('background_report', 'light', '总体灯色：green 可信 / yellow 存疑需补充 / red 高风险（DB CHECK）'),
      ('background_report', 'redline', 'true 表示命中红线（制裁名单、冒名、主体不符、诈骗、欺诈史）：须上级复核解冻，默认挂起首响'),
      ('background_report', 'review_status', '审核状态：pending 待审 / approved 确认可开发 / overridden 人工改判放行（DB CHECK）'),
      ('background_report', 'evidence', '8 层证据链数组 jsonb：[{layer, conclusion, source, observedAt, verified, notFound}]，逐层可溯源到出处与观察时间'),
      ('background_report', 'screening', '合规筛查结果 jsonb：hits 命中项、redline、coverage 覆盖度、coverageNote 局限说明'),
      ('background_report', 'pending_verify', '待核实清单 jsonb（未查到或未验证的项，不得当作已确认）'),
      ('background_report', 'reasons', '定级理由数组 jsonb（灯色与红线的判定依据，供人工复核）'),
      ('background_report', 'payment_type', '付款条款类型（TT / LC / OA / DP 等）'),
      ('background_report', 'payment_risk', '付款风险：low / low_medium / medium / high / extreme（与报价口径一致）'),
      ('background_report', 'deep_diligence', 'true 表示已触发深度尽调（转人工或第三方）'),
      ('background_report', 'coverage', '证据覆盖度：full 完整 / partial 部分 / manual 人工（DB CHECK，本阶段默认 manual）'),
      ('background_report', 'coverage_note', '覆盖局限说明：必须明示未能核查的范围，不静默放行'),
      ('background_report', 'sla_paused', 'true 表示因红线挂起该询盘的首响计时'),
      ('background_report', 'pause_reason', '挂起原因（如命中制裁名单待人工核实）'),
      ('background_report', 'pdf_ref', '报告 PDF 的 OSS 引用（导出件，不入正文）'),
      ('background_report', 'duration_ms', '快调实测耗时（毫秒），用于验证 60 秒验收口径'),
      ('background_report', 'trace_id', 'uuid 追踪 ID，串联采集、筛查与审计事件'),
      ('background_report', 'created_by', '发起背调的用户 icap_user(id)'),
      ('background_report', 'created_agent', '执行背调的 Agent 标识'),
      ('background_report', 'reviewed_by', '人工审核（确认可开发）人 icap_user(id)，需具备 diligence:review'),
      ('background_report', 'reviewed_at', '审核时间'),
      ('background_report', 'review_reason', '改判或确认理由（留痕，尤指 overridden 场景）'),
      ('background_report', 'created_at', '报告生成时间'),
      ('background_report', 'updated_at', '最近更新时间（触发器自动维护）')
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
  RAISE NOTICE '0025 报价与背调域注释完成：表 % 条、列 % 条、跳过 % 条', n_table, n_column, n_skip;
END $$;

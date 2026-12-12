-- ============================================================================
-- Migration 0028 — 字段含义注释（护栏 / 合规 / BI 物化视图）
-- 覆盖：agent_policy / risk_gate_config / data_snapshot / compliance_gate /
--       compliance_rule / mv_funnel_stage（物化视图列注释）
-- 纪律：只写 COMMENT ON，不改结构、不改数据；col 为空串表示表级注释；
--       对象存在性经 pg_class + pg_attribute 校验（含物化视图），缺失即跳过并 NOTICE。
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
      ----------------------------------------------------------------- agent_policy
      ('agent_policy', '', 'Agent 动作授权策略（M8-05 安全护栏）：allow / ask / deny 三态，硬规则不可被降级，支持通配工具与版本化'),
      ('agent_policy', 'id', '策略主键'),
      ('agent_policy', 'org_id', '组织隔离键，恒为 1'),
      ('agent_policy', 'code', '策略代码，(org_id, code) 唯一，如 commit_requires_review、outbound_send_confirm、bulk_delete_approval'),
      ('agent_policy', 'tool', '工具/动作标识，如 commit_action、external_send、bulk_delete；星号表示全局（用于一键熔断）'),
      ('agent_policy', 'decision', '授权三态：allow 自动放行 / ask 执行前强制人工确认 / deny 直接拒绝（DB CHECK）'),
      ('agent_policy', 'is_hard_rule', 'true 表示硬规则：不可被其他 allow 策略覆盖或降级（如承诺类强制人工审定、对外发送强制确认）'),
      ('agent_policy', 'priority', '仅用于展示排序；多条策略命中时的合并逻辑取最严结果，不按优先级覆盖'),
      ('agent_policy', 'note', '策略说明（业务口径与来源）'),
      ('agent_policy', 'conditions', '触发条件 jsonb（如 tier=commit、指定 scope），由服务层解释'),
      ('agent_policy', 'active', 'false 表示停用（保留版本历史，不参与判定）'),
      ('agent_policy', 'version', '策略版本号，每次修改递增'),
      ('agent_policy', 'updated_by', '最近变更人 icap_user(id)，需 guardrail:edit 能力'),
      ('agent_policy', 'created_at', '创建时间'),
      ('agent_policy', 'updated_at', '最近更新时间（触发器 trg_policy_updated 自动维护）'),
      ('agent_policy', 'deleted_at', '软删时间；NULL 表示在册（工具命中索引带 active 且未删除条件）'),

      ------------------------------------------------------------- risk_gate_config
      ('risk_gate_config', '', '风控闸门阈值配置集：付款矩阵、折扣、大额、红线、高风险条款、批量阈值；仅测试集全通过的版本方可生效'),
      ('risk_gate_config', 'id', '配置版本主键'),
      ('risk_gate_config', 'org_id', '组织隔离键，恒为 1'),
      ('risk_gate_config', 'code', '配置集代码（如 default），(org_id, code) 唯一'),
      ('risk_gate_config', 'config', 'RiskGateConfig jsonb：各类阈值与红线开关，由 domain 层校验解析'),
      ('risk_gate_config', 'suite_result', '测试集执行结论 jsonb {passed, total, allPassed, failures}；保存前必须跑通方可置为生效版本'),
      ('risk_gate_config', 'active', 'true 表示当前生效版本（未通过测试集时强制 false）'),
      ('risk_gate_config', 'version', '配置版本号，便于回滚与审计对照'),
      ('risk_gate_config', 'updated_by', '最近变更人 icap_user(id)，需 risk_gate:edit 能力'),
      ('risk_gate_config', 'created_at', '创建时间'),
      ('risk_gate_config', 'updated_at', '最近更新时间（触发器 trg_risk_gate_updated 自动维护）'),
      ('risk_gate_config', 'deleted_at', '软删时间；NULL 表示在册'),

      ---------------------------------------------------------------- data_snapshot
      ('data_snapshot', '', '破坏性批量操作快照（M8-06 事后恢复）：软删除留前镜像、超阈值须审批、支持整轮回滚'),
      ('data_snapshot', 'id', '快照主键'),
      ('data_snapshot', 'org_id', '组织隔离键，恒为 1'),
      ('data_snapshot', 'scope', '操作范围/动作标识，如 customer:bulk_delete，用于定位影响面'),
      ('data_snapshot', 'actor_type', '执行主体类型：user / system / agent（DB CHECK）'),
      ('data_snapshot', 'actor_id', '执行主体 ID（通常为 icap_user.id）'),
      ('data_snapshot', 'affected_count', '受影响行数（DB CHECK 非负）'),
      ('data_snapshot', 'destructive', 'true 表示删除或覆盖类操作（必须留快照）'),
      ('data_snapshot', 'requires_approval', 'true 表示超过批量阈值，须先审批再执行'),
      ('data_snapshot', 'status', '状态机：pending_approval 待批 / committed 已执行 / rolling_back 回滚中 / rolled_back 已整轮回滚 / expired 已过期 / rejected 审批驳回（DB CHECK）'),
      ('data_snapshot', 'refs', '受影响行主键数组 jsonb，整轮回滚的依据清单'),
      ('data_snapshot', 'payload', '快照内容或前镜像引用（OSS 路径），用于恢复'),
      ('data_snapshot', 'trace_id', 'uuid 追踪 ID，与审计事件对齐'),
      ('data_snapshot', 'approved_by', '审批人 icap_user(id)'),
      ('data_snapshot', 'approved_at', '审批通过时间'),
      ('data_snapshot', 'rolled_back_at', '完成回滚时间'),
      ('data_snapshot', 'expires_at', '快照保留到期时间（过期后不可回滚）'),
      ('data_snapshot', 'created_at', '快照生成时间'),
      ('data_snapshot', 'updated_at', '最近更新时间（触发器 trg_snapshot_updated 自动维护）'),

      ------------------------------------------------------------- compliance_gate
      ('compliance_gate', '', '跨境合规上线门禁（单组织一行，org_id 唯一）：PIA 已出具 + 出境路径已确认 + 法定路径三选一，未联签则真实数据禁用跨境链路'),
      ('compliance_gate', 'id', '门禁行主键'),
      ('compliance_gate', 'org_id', '组织隔离键，恒为 1；每组织仅一行（唯一索引 uq_compliance_gate_org）'),
      ('compliance_gate', 'pia_approved', 'true 表示 PIA 个人信息保护影响评估报告已出具并签署'),
      ('compliance_gate', 'export_path_confirmed', 'true 表示数据出境法定路径已确认；与 pia_approved 同时为真方可启用真实客户数据的跨境链路'),
      ('compliance_gate', 'lawful_basis', '法定路径三选一：security_assessment 安全评估 / standard_contract 标准合同 / certification 认证（DB CHECK）'),
      ('compliance_gate', 'review_doc_ref', '指向版本化合规文档（如 docs/compliance 下的文件），举证入口'),
      ('compliance_gate', 'note', '联签说明与备忘'),
      ('compliance_gate', 'updated_by', '最近变更人，逻辑引用 icap_user(id)，需 compliance:manage 能力'),
      ('compliance_gate', 'created_at', '创建时间'),
      ('compliance_gate', 'updated_at', '最近更新时间（触发器 trg_compliance_gate_updated 自动维护）'),

      -------------------------------------------------------------- compliance_rule
      ('compliance_rule', '', '可维护规则集：M6-01 采集过滤规则与 M6-03 渠道背调方案，jsonb 配置 + active 上线标志 + 版本；合规强制项由 domain 校验把关，不可被关闭'),
      ('compliance_rule', 'id', '规则主键'),
      ('compliance_rule', 'org_id', '组织隔离键，恒为 1'),
      ('compliance_rule', 'code', '规则代码：collection_filter 采集过滤 / diligence_channel 渠道背调方案（DB CHECK 限两值，(org_id, code) 唯一）'),
      ('compliance_rule', 'config', '规则内容 jsonb：噪声/套价/货代/钓鱼阈值、maxRateRps 限流、targetCountries 目标国家、excludedCountries 剔除国家，或渠道到快调/深调方案与数据源组合的映射'),
      ('compliance_rule', 'active', 'true 表示已上线生效；种子规则默认 active（合规强制项恒真，不可通过界面关闭）'),
      ('compliance_rule', 'version', '规则版本号，每次保存递增，便于回溯判定依据'),
      ('compliance_rule', 'updated_by', '最近变更人 icap_user(id)'),
      ('compliance_rule', 'created_at', '创建时间'),
      ('compliance_rule', 'updated_at', '最近更新时间（触发器 trg_compliance_rule_updated 自动维护）'),

      ------------------------------------------------------------- mv_funnel_stage
      ('mv_funnel_stage', '', '漏斗阶段存量物化视图（派生聚合，不是第二套事实源）：仅由 inquiry 按 org_id 与 funnel_stage 聚合，看板刷新延迟不超过 5 分钟'),
      ('mv_funnel_stage', 'org_id', '组织隔离键，恒为 1（唯一索引支撑 REFRESH CONCURRENTLY）'),
      ('mv_funnel_stage', 'stage', '漏斗阶段 S1…S8 / lost（取自 inquiry.funnel_stage 投影列）'),
      ('mv_funnel_stage', 'stock', '该阶段当前存量询盘数（仅统计未软删记录）'),
      ('mv_funnel_stage', 'first_at', '该阶段最早一条询盘的入库时间（created_at 取最小值）'),
      ('mv_funnel_stage', 'last_entered_at', '最近一次进入该阶段的时间（stage_entered_at 取最大值）')
    ) AS t(tbl, col, txt)
  LOOP
    IF r.col = '' THEN
      IF to_regclass('public.' || r.tbl) IS NOT NULL THEN
        -- 本文件涵盖物化视图 mv_funnel_stage：COMMENT ON TABLE 对非表对象会报 42809，
        -- 故按 pg_class.relkind 分派对象类型（'m' 物化视图 / 'v' 视图 / 'f' 外部表 / 其余表）。
        EXECUTE format('COMMENT ON %s %I.%I IS %L',
          (SELECT CASE c.relkind
                    WHEN 'm' THEN 'MATERIALIZED VIEW'
                    WHEN 'v' THEN 'VIEW'
                    WHEN 'f' THEN 'FOREIGN TABLE'
                    ELSE 'TABLE'
                  END
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relname = r.tbl),
          'public', r.tbl, r.txt);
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
  RAISE NOTICE '0028 护栏合规域注释完成：表 % 条、列 % 条、跳过 % 条', n_table, n_column, n_skip;
END $$;

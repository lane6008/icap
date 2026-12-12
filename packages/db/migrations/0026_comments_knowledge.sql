-- ============================================================================
-- Migration 0026 — 字段含义注释（知识库域）
-- 覆盖：knowledge_entry / knowledge_verification / knowledge_reference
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
      ----------------------------------------------------------- knowledge_entry
      ('knowledge_entry', '', '知识主数据（M7）：多语言 + 结构化字段 + 字段级来源时间戳 + 附件 + 版本链（修订不覆盖已批准）；DB CHECK 保证无验证人不得 verified'),
      ('knowledge_entry', 'id', '知识条目主键（自增 IDENTITY）；knowledge_reference.entry_id、草稿与报价的 knowledge_refs 引用'),
      ('knowledge_entry', 'org_id', '组织隔离键，恒为 1，配合 RLS 策略 org_isolation'),
      ('knowledge_entry', 'type', '知识类型：product 产品 / cert 认证 / faq 常见问题 / talking_point 话术 / value_point 价值点 / clause_template 条款模板 / tariff 税则 / rebate 退税（DB CHECK）'),
      ('knowledge_entry', 'title', '条目标题（参与全文检索向量生成）'),
      ('knowledge_entry', 'lang', '条目语种，默认 zh；同一事实按语种分条维护，检索时按客户语言优先命中'),
      ('knowledge_entry', 'content', '条目正文（可对外引用的标准表述）'),
      ('knowledge_entry', 'fields', '结构化字段 jsonb：HS 编码、规格、MOQ、税率、认证号等，供草稿与报价模板直接取值'),
      ('knowledge_entry', 'field_sources', '字段级来源与时间戳 jsonb：每个字段单独记录出处与抽取/录入时间，支持逐字段核验与老化提醒'),
      ('knowledge_entry', 'attachments', '附件引用数组 jsonb（证书扫描件、规格表的 OSS 引用），不存二进制'),
      ('knowledge_entry', 'evidence_tier', '证据等级：verified 已验证 / pending 待验证 / unverified 未验证（DB CHECK：verified 必须填 verified_by）；未验证知识不得用于承诺类内容'),
      ('knowledge_entry', 'source', '来源渠道：manual 人工录入 / excel 批量导入 / wiki / feishu 等；外部来源默认置为未验证'),
      ('knowledge_entry', 'confidence', '置信度 0–1（DB CHECK 限区间）；低于配置阈值时视同未验证处理'),
      ('knowledge_entry', 'verified_by', '验证人 icap_user(id)，需 knowledge:verify 能力；evidence_tier 提升为 verified 时必填'),
      ('knowledge_entry', 'verified_at', '验证通过时间'),
      ('knowledge_entry', 'valid_from', '生效开始时间（如新税率执行日）'),
      ('knowledge_entry', 'valid_until', '失效时间：到期自动失效、不可引用（M7-04），索引 idx_ke_expiry 支撑到期扫描'),
      ('knowledge_entry', 'version', '版本号（默认 1）：修订生成新行并递增，配合 supersedes_id 构成版本链，不覆盖已批准版本'),
      ('knowledge_entry', 'supersedes_id', '指向被本条取代的前版本 knowledge_entry(id)；NULL 表示首版'),
      ('knowledge_entry', 'status', '条目状态：active 在用 / archived 归档（DB CHECK）'),
      ('knowledge_entry', 'embedding', '语义向量 vector(1536)，HNSW 索引（余弦距离），支撑相似问法检索'),
      ('knowledge_entry', 'tsv', '由 title 与 content 生成的全文检索向量（触发器 ke_search_vector() 自动维护，GIN 索引，simple 配置以兼容多语言）'),
      ('knowledge_entry', 'created_by', '录入人 icap_user(id)'),
      ('knowledge_entry', 'created_at', '创建时间'),
      ('knowledge_entry', 'updated_at', '最近更新时间（触发器 trg_ke_updated 自动维护）'),
      ('knowledge_entry', 'deleted_at', '软删时间；NULL 表示在册（列表与待验证索引均带此条件）'),

      ----------------------------------------------------- knowledge_verification
      ('knowledge_verification', '', '知识验证工作流留痕：提交 → 待验证 → 已验证或驳回，驳回必须附理由'),
      ('knowledge_verification', 'id', '留痕记录主键'),
      ('knowledge_verification', 'org_id', '组织隔离键，恒为 1'),
      ('knowledge_verification', 'entry_id', '被操作的知识条目 knowledge_entry(id)'),
      ('knowledge_verification', 'from_tier', '变更前证据等级（verified / pending / unverified，DB CHECK）'),
      ('knowledge_verification', 'to_tier', '变更后证据等级（同上）'),
      ('knowledge_verification', 'action', '动作：submit 提交验证 / approve 验证通过 / reject 驳回（DB CHECK）'),
      ('knowledge_verification', 'actor_user_id', '操作人 icap_user(id)；approve 需 knowledge:verify 能力'),
      ('knowledge_verification', 'reason', '理由：驳回时必填（DB CHECK chk_kv_reject_reason），用于反馈录入人改进'),
      ('knowledge_verification', 'created_at', '发生时间（按 entry_id + created_at 回溯完整验证轨迹）'),

      -------------------------------------------------------- knowledge_reference
      ('knowledge_reference', '', '知识引用溯源：每次被检索或写进草稿、报价都留痕，可回溯到条目版本与当时的证据等级'),
      ('knowledge_reference', 'id', '引用记录主键'),
      ('knowledge_reference', 'org_id', '组织隔离键，恒为 1'),
      ('knowledge_reference', 'entry_id', '被引用的知识条目 knowledge_entry(id)'),
      ('knowledge_reference', 'entry_version', '引用时的知识版本号：知识后续修订不影响历史引用的可追溯性'),
      ('knowledge_reference', 'evidence_tier', '引用时的证据等级（承诺类内容必须为 verified）'),
      ('knowledge_reference', 'commitment', 'true 表示该次引用用于对外承诺类内容（价格、交期、认证等），审计重点'),
      ('knowledge_reference', 'request_id', '一次检索或生成请求的 traceId，同批引用共享'),
      ('knowledge_reference', 'context_type', '使用场景：inquiry / draft / quotation'),
      ('knowledge_reference', 'context_id', '场景对象主键（配合 context_type 定位到具体询盘、草稿或报价）'),
      ('knowledge_reference', 'requested_by', '发起引用的用户 icap_user(id)'),
      ('knowledge_reference', 'created_at', '引用发生时间')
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
  RAISE NOTICE '0026 知识库域注释完成：表 % 条、列 % 条、跳过 % 条', n_table, n_column, n_skip;
END $$;

-- ============================================================================
-- Migration 0023 — 字段含义注释（客户与归属域）
-- 覆盖：customer / contact / ownership / assign_profile / assign_rule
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
      -- ------------------------------------------------------------------ customer
      ('customer', '', '客户主数据：查重归一后的唯一经营主体；归属权威源在 ownership 表，本表 owner_ref 只是投影；合并用指针不物理删除'),
      ('customer', 'id', '客户主键（自增 IDENTITY）；inquiry.customer_id、contact.customer_id、quotation.customer_id 等引用'),
      ('customer', 'org_id', '组织隔离键，恒为 1，配合 RLS 策略 org_isolation'),
      ('customer', 'company_name', '公司注册名或常用名（展示主字段，检索用小写索引 idx_customer_name）'),
      ('customer', 'country', '国家，ISO-3166 两字母码（如 DE、VN）；跨境合规与目标国家过滤依据'),
      ('customer', 'region', '销售地区/大区，与分派规则的 territory 及地区过滤联动'),
      ('customer', 'type', '客户类型：制造商 / 贸易商 / 终端品牌 / 代理等'),
      ('customer', 'level', '客户级 A / B / C / D（DB CHECK 限四值），由询盘等级与成交价值派生'),
      ('customer', 'value_tier', '价值分层：strategic 战略 / key 重点 / normal 普通 / watch 观察（DB CHECK）'),
      ('customer', 'credit_score', '信用分（0–100，两位小数），来自背调与历史履约'),
      ('customer', 'source_channel', '首次发现渠道（对齐渠道枚举）'),
      ('customer', 'owner_ref', '归属人投影，指向 person(id)；只读语义，唯一权威源为 ownership.owner_person_id'),
      ('customer', 'rfm', 'RFM 指标 jsonb：最近联系时间、询盘频次、金额价值，用于分层与唤醒'),
      ('customer', 'aliases', '公司名别名集合 jsonb（缩写、拼写变体、原语言名），供查重与检索命中'),
      ('customer', 'website', '官网域名或 URL，背调主体核验的主要入口'),
      ('customer', 'tax_no', '税号 / VAT / EIN，用于注册主体核验与合规留痕'),
      ('customer', 'dedup_key', '归一强键文本（邮箱域名+公司名，或仅公司名），查重合并的判定依据'),
      ('customer', 'dedup_key_hash', 'sha256(dedup_key) 十六进制串；未删除集合内 (org_id, dedup_key_hash) 部分唯一——软删不占位、同键可复活'),
      ('customer', 'merged_into_id', '指向存活客户 customer(id) 的合并指针；本条被判为重复后置废，可回滚，不做物理删除'),
      ('customer', 'embedding', '客户画像向量 vector(1536)，用于近似主体发现与别名补全'),
      ('customer', 'created_at', '建档时间'),
      ('customer', 'updated_at', '最近更新时间（触发器 trg_customer_updated 自动维护）'),
      ('customer', 'deleted_at', '软删时间；NULL 表示在册（唯一索引与业务查询均带此条件）'),

      -- ------------------------------------------------------------------- contact
      ('contact', '', '客户联系人：对外发送的收件对象，联系方式带字段级验证状态与通道许可'),
      ('contact', 'id', '联系人主键'),
      ('contact', 'org_id', '组织隔离键，恒为 1'),
      ('contact', 'customer_id', '所属客户 customer(id)，客户删除时级联清理'),
      ('contact', 'name', '联系人姓名'),
      ('contact', 'title', '职务/头衔'),
      ('contact', 'decision_role', '决策角色：决策者 / 技术评估 / 采购 / 影响者等，影响话术与跟进策略'),
      ('contact', 'email', '邮箱；(org_id, customer_id, lower(email)) 在未删除集合内部分唯一'),
      ('contact', 'phone', '固定电话或手机'),
      ('contact', 'whatsapp', 'WhatsApp 号码（外贸主要即时通道）'),
      ('contact', 'lang', '偏好沟通语言，决定首响与草稿语种'),
      ('contact', 'tz', '联系人时区，用于选择发送时机与工作日历换算'),
      ('contact', 'verify_state', '字段级验证状态 jsonb：email / phone / wa 各自的 status、source、time，未验证联系方式不得用于承诺类发送'),
      ('contact', 'consent_state', '许可状态：unknown 未知 / granted 已授权 / revoked 已撤回（DB CHECK）；承诺类与群发的前置判定'),
      ('contact', 'source_channel', '该联系人的来源渠道'),
      ('contact', 'created_at', '创建时间'),
      ('contact', 'updated_at', '最近更新时间（触发器自动维护）'),
      ('contact', 'deleted_at', '软删时间；NULL 表示有效'),

      -- ------------------------------------------------------------------ ownership
      ('ownership', '', '归属关系唯一权威源（公私海模型）：inquiry.owner_person_id 与 customer.owner_ref 均为其只读投影，变更须经本表并触发 outbox 同步'),
      ('ownership', 'id', '归属记录主键'),
      ('ownership', 'org_id', '组织隔离键，恒为 1'),
      ('ownership', 'entity_type', '被归属对象类型：customer / inquiry（DB CHECK）'),
      ('ownership', 'entity_id', '被归属对象主键，配合 entity_type；未删除集合内 (org_id, entity_type, entity_id) 唯一，一物一归属'),
      ('ownership', 'owner_person_id', '归属人，指向 person(id) 的逻辑引用；NULL 表示公海无人归属'),
      ('ownership', 'sea', '私海 private / 公海 public（DB CHECK）；与 owner_person_id 是否为空保持一致'),
      ('ownership', 'owner_source', '归属来源：assign 系统分派 / claim 主动认领 / recycle 回收后退公海 / manual 手工指定 / inherited 离职继承（DB CHECK）'),
      ('ownership', 'protection_start', '保护期开始时间（期内不参与自动回收）'),
      ('ownership', 'protection_end', '保护期结束时间；到期且无跟进活动即进入回收候选'),
      ('ownership', 'recycled_at', '最近一次被回收（退回公海）时间'),
      ('ownership', 'note', '归属变更备注（改派原因、审批来源等留痕）'),
      ('ownership', 'created_at', '建立归属时间'),
      ('ownership', 'updated_at', '最近更新时间（触发器自动维护）'),
      ('ownership', 'deleted_at', '软删时间；历史归属换人时旧记录置软删而非物理删除，保留可追溯链'),

      -------------------------------------------------------------- assign_profile
      ('assign_profile', '', '销售分派画像（M6-04 匹配输入）：区域/产品线/语言/资深级/负载上限，一人一条（未删除集合内唯一）'),
      ('assign_profile', 'id', '画像主键'),
      ('assign_profile', 'org_id', '组织隔离键，恒为 1'),
      ('assign_profile', 'person_id', '被分派人，逻辑引用 icap_user.id；(org_id, person_id) 在未删除集合内唯一'),
      ('assign_profile', 'region', '负责区域或国家清单（与 assign_rule 的 territory 命中比对）'),
      ('assign_profile', 'product_lines', '可承接产品线 jsonb 数组（如玻璃瓶、塑料瓶），产品线定向时匹配'),
      ('assign_profile', 'languages', '可用沟通语言 jsonb 数组，小语种询盘优先匹配'),
      ('assign_profile', 'seniority', '资深级 1 初级 … 5 资深（DB CHECK 限 1–5）；同等负载下高级优先接高价值询盘'),
      ('assign_profile', 'load_cap', '私海活跃询盘上限，默认 50（M6-05）；达到上限即从候选中剔除'),
      ('assign_profile', 'group_tags', '候选组标签 jsonb 数组，供 assign_rule.group_tag 圈定候选人'),
      ('assign_profile', 'enabled', 'false 表示不参与分派（休假、转岗、离职）'),
      ('assign_profile', 'created_at', '创建时间'),
      ('assign_profile', 'updated_at', '最近更新时间（触发器自动维护）'),
      ('assign_profile', 'deleted_at', '软删时间；NULL 表示在用'),

      ----------------------------------------------------------------- assign_rule
      ('assign_rule', '', '定向分派规则：命中信号（区域/产品线/语言/渠道）直接锁定目标人或候选组，优先于通用负载匹配'),
      ('assign_rule', 'id', '规则主键'),
      ('assign_rule', 'org_id', '组织隔离键，恒为 1'),
      ('assign_rule', 'rule_type', '规则维度：territory 区域 / product 产品线 / language 语言 / channel 渠道（DB CHECK）'),
      ('assign_rule', 'match_key', '命中信号值（国家码、产品线名、语言码、渠道名）'),
      ('assign_rule', 'target_person_id', '固定目标人 icap_user(id)；与 group_tag 二选一，指定后跳过负载择优'),
      ('assign_rule', 'group_tag', '限定候选组标签；命中后在组内按负载与资深级择优'),
      ('assign_rule', 'priority', '越小越优先，默认 100；多条规则同时命中时取最小值'),
      ('assign_rule', 'enabled', 'false 表示规则下线（保留历史可回滚）'),
      ('assign_rule', 'created_at', '创建时间'),
      ('assign_rule', 'updated_at', '最近更新时间（触发器自动维护）'),
      ('assign_rule', 'deleted_at', '软删时间；NULL 表示在用')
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
  RAISE NOTICE '0023 客户归属域注释完成：表 % 条、列 % 条、跳过 % 条', n_table, n_column, n_skip;
END $$;

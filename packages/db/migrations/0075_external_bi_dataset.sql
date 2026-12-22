-- ============================================================================
-- Migration 0075 — M4-07 资料导入（导入的外部资料独立存储，仅供 BI 模块调用，不纳入知识库）
-- 口径（用户 2026-12-22 定）：
--   · M4 新增二级菜单「资料导入」：导入本系统之外的外部资料（海关贸易、行业研究、竞品价格、渠道投放、展会数据等）；
--   · .xlsx / .csv 表格自动解析行列存 headers / rows（供 BI 模块读取聚合），.pdf / .doc / .docx / 图片按原件归档；
--   · 原件 base64 落 file_data（原始 ≤5MB，与 won_pi_record 同口径，不落对象存储）；
--   · 独立表 external_bi_dataset，绝不写入 knowledge_entry / knowledge_verification / knowledge_reference，
--     不触发知识检索索引或引用门控；
--   · 能力点：external_data:view（查看/下载/BI 汇总读取）与 external_data:import（导入/删除），
--     仅授 marketing_manager、sales_manager、gm、owner、system_admin（scope=company），同步入默认基线快照。
-- 运行身份：属主。幂等（IF NOT EXISTS / ON CONFLICT DO NOTHING）。
-- ============================================================================

-- 1) 外部资料表 ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS external_bi_dataset (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  name          varchar(200) NOT NULL,
  category      varchar(32)  NOT NULL,
  data_kind     varchar(16)  NOT NULL,
  period_start  date,
  period_end    date,
  source_desc   varchar(255),
  remark        text,
  file_name     varchar(255) NOT NULL,
  file_mime     varchar(120) NOT NULL,
  file_size     integer      NOT NULL,
  file_data     text         NOT NULL,
  headers       jsonb        NOT NULL DEFAULT '[]'::jsonb,
  rows          jsonb        NOT NULL DEFAULT '[]'::jsonb,
  row_count     integer      NOT NULL DEFAULT 0,
  uploaded_by   bigint,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT chk_external_bi_category CHECK (category IN ('trade_customs','industry_market','competitor','channel_cost','exhibition','other')),
  CONSTRAINT chk_external_bi_data_kind CHECK (data_kind IN ('table','document')),
  CONSTRAINT chk_external_bi_file_size CHECK (file_size > 0 AND file_size <= 5242880),
  CONSTRAINT chk_external_bi_b64_len CHECK (length(file_data) <= 8000000),
  CONSTRAINT chk_external_bi_period CHECK (period_start IS NULL OR period_end IS NULL OR period_start <= period_end)
);

CREATE INDEX IF NOT EXISTS idx_external_bi_list ON external_bi_dataset (org_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_external_bi_category ON external_bi_dataset (org_id, category) WHERE deleted_at IS NULL;
DROP TRIGGER IF EXISTS trg_external_bi_updated ON external_bi_dataset;
CREATE TRIGGER trg_external_bi_updated BEFORE UPDATE ON external_bi_dataset
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE external_bi_dataset IS 'M4-07 导入的外部资料库：存放本系统之外的外部表格数据与文档原件，仅供 BI 看板模块调用，不纳入知识库';
COMMENT ON COLUMN external_bi_dataset.id IS '主键（自增编号）';
COMMENT ON COLUMN external_bi_dataset.org_id IS '组织编号（多租户隔离，默认 1）';
COMMENT ON COLUMN external_bi_dataset.name IS '资料名称（导入人填写的业务名称）';
COMMENT ON COLUMN external_bi_dataset.category IS '资料分类代码：trade_customs 海关与贸易数据 / industry_market 行业与市场研究 / competitor 竞品与市场价格 / channel_cost 渠道投放与费用 / exhibition 展会与活动数据 / other 其他外部资料';
COMMENT ON COLUMN external_bi_dataset.data_kind IS '数据形态：table 表格数据（已解析行列） / document 文档资料（原件归档）';
COMMENT ON COLUMN external_bi_dataset.period_start IS '数据统计起始日期（可空，YYYY-MM-DD）';
COMMENT ON COLUMN external_bi_dataset.period_end IS '数据统计截止日期（可空，YYYY-MM-DD，不早于起始日期）';
COMMENT ON COLUMN external_bi_dataset.source_desc IS '外部来源说明（如海关总署、第三方研究机构、展会主办方）';
COMMENT ON COLUMN external_bi_dataset.remark IS '备注说明（选填）';
COMMENT ON COLUMN external_bi_dataset.file_name IS '原始上传文件名';
COMMENT ON COLUMN external_bi_dataset.file_mime IS '原始文件 MIME 类型';
COMMENT ON COLUMN external_bi_dataset.file_size IS '原始文件字节数（上限 5MB）';
COMMENT ON COLUMN external_bi_dataset.file_data IS '原始文件内容（base64 编码，不含 data: 前缀）';
COMMENT ON COLUMN external_bi_dataset.headers IS '表格列名数组（JSONB，data_kind=table 时为首行表头；document 为空数组）';
COMMENT ON COLUMN external_bi_dataset.rows IS '表格结构化数据行数组（JSONB 对象数组，键为表头列名；仅供 BI 模块读取，document 为空数组）';
COMMENT ON COLUMN external_bi_dataset.row_count IS '解析出的有效数据行数（document 为 0）';
COMMENT ON COLUMN external_bi_dataset.uploaded_by IS '导入人 icap_user.id';
COMMENT ON COLUMN external_bi_dataset.created_at IS '导入时间';
COMMENT ON COLUMN external_bi_dataset.updated_at IS '最近更新时间';
COMMENT ON COLUMN external_bi_dataset.deleted_at IS '软删除时间（非空表示已删除，BI 查询忽略）';

-- ============================================================================
-- 授权 + RLS（与 won_pi_record 同口径）
-- ============================================================================
DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON external_bi_dataset TO icap_app';
  EXECUTE 'ALTER TABLE external_bi_dataset ENABLE ROW LEVEL SECURITY';
  DROP POLICY IF EXISTS org_isolation ON external_bi_dataset;
  EXECUTE 'CREATE POLICY org_isolation ON external_bi_dataset USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())';
END $$;

-- ============================================================================
-- 能力种子（同步默认基线快照，防「恢复默认」丢权）
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager', 'external_data:view',   'allow', 'company'),
  (1, 'marketing_manager', 'external_data:import', 'allow', 'company'),
  (1, 'sales_manager',     'external_data:view',   'allow', 'company'),
  (1, 'sales_manager',     'external_data:import', 'allow', 'company'),
  (1, 'gm',                'external_data:view',   'allow', 'company'),
  (1, 'gm',                'external_data:import', 'allow', 'company'),
  (1, 'owner',             'external_data:view',   'allow', 'company'),
  (1, 'owner',             'external_data:import', 'allow', 'company'),
  (1, 'system_admin',      'external_data:view',   'allow', 'company'),
  (1, 'system_admin',      'external_data:import', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
SELECT org_id, role_code, capability, effect, scope FROM icap_role_permission
WHERE org_id = 1 AND capability IN ('external_data:view', 'external_data:import')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ============================================================================
-- Migration 0051 — 寄样登记（寄样说明 + 寄样凭证）（M3-04-01 手动登记部分）
-- sample_record：按询盘登记寄样说明与寄样凭证。
--   * 凭证为手动上传的图片 / PDF，内容以 base64 落 text 列（不落二进制、不出对象存储），
--     单条原始大小由应用层限 5MB；本迁移另加 base64 长度兜底 CHECK（约 8MB 字符）。
--   * 凭证与文件名同在同不在（要么不传凭证，要么名称 + 内容齐全）。
-- 能力：sample:view（只读）/ sample:manage（登记），授销售线三角色 + 治理层只读 + system_admin 全量。
-- 运行身份：属主。幂等（IF NOT EXISTS / ON CONFLICT DO NOTHING）。
-- ============================================================================

-- 1) 寄样登记 ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sample_record (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  inquiry_id    bigint       NOT NULL REFERENCES inquiry(id),
  customer_id   bigint       REFERENCES customer(id),
  note          text         NOT NULL,                     -- 寄样说明（手动填写）
  voucher_name  varchar(255),                              -- 凭证文件名
  voucher_mime  varchar(120),                              -- 凭证类型（image/png、application/pdf …）
  voucher_size  int,                                       -- 凭证原始字节数
  voucher_data  text,                                      -- 凭证内容（base64）
  created_by    bigint,                                    -- 登记人 icap_user.id
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT chk_sample_voucher CHECK (
    (voucher_name IS NULL AND voucher_data IS NULL) OR (voucher_name IS NOT NULL AND voucher_data IS NOT NULL)
  ),
  CONSTRAINT chk_sample_voucher_size CHECK (voucher_data IS NULL OR length(voucher_data) <= 8000000)
);
CREATE INDEX IF NOT EXISTS idx_sample_inquiry ON sample_record (org_id, inquiry_id, created_at DESC) WHERE deleted_at IS NULL;
DROP TRIGGER IF EXISTS trg_sample_updated ON sample_record;
CREATE TRIGGER trg_sample_updated BEFORE UPDATE ON sample_record
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE sample_record IS '寄样登记：按询盘记录手动填写的寄样说明与上传的寄样凭证（base64 落库，不落二进制）';
COMMENT ON COLUMN sample_record.inquiry_id IS '所属询盘编号';
COMMENT ON COLUMN sample_record.customer_id IS '客户编号（可空；由询盘带出）';
COMMENT ON COLUMN sample_record.note IS '寄样说明：寄了什么、寄给谁、寄出时间等，手动填写';
COMMENT ON COLUMN sample_record.voucher_name IS '寄样凭证文件名（如快递面单、签收单、样品照片）';
COMMENT ON COLUMN sample_record.voucher_mime IS '寄样凭证内容类型（image/png、image/jpeg、application/pdf …）';
COMMENT ON COLUMN sample_record.voucher_size IS '寄样凭证原始字节数';
COMMENT ON COLUMN sample_record.voucher_data IS '寄样凭证内容（base64 文本；应用层限原始 5MB）';
COMMENT ON COLUMN sample_record.created_by IS '登记人 icap_user.id';

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON sample_record TO icap_app';
  EXECUTE 'ALTER TABLE sample_record ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS org_isolation ON sample_record';
  EXECUTE 'CREATE POLICY org_isolation ON sample_record USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())';
END $$;

-- ============================================================================
-- 能力种子（双表同步：icap_role_permission + icap_role_permission_default）
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1,'sales_rep',        'sample:view',   'allow','self'),
  (1,'sales_rep',        'sample:manage', 'allow','self'),
  (1,'sales_supervisor', 'sample:view',   'allow','team'),
  (1,'sales_supervisor', 'sample:manage', 'allow','team'),
  (1,'sales_manager',    'sample:view',   'allow','department'),
  (1,'sales_manager',    'sample:manage', 'allow','department'),
  (1,'gm',               'sample:view',   'allow','company'),
  (1,'owner',            'sample:view',   'allow','company'),
  (1,'system_admin',     'sample:view',   'allow','company'),
  (1,'system_admin',     'sample:manage', 'allow','company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 同步默认基线快照：M8-04「恢复默认设置」不得把本次授予抹掉
DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    DELETE FROM icap_role_permission_default WHERE capability IN ('sample:view','sample:manage');
    INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
    SELECT org_id, role_code, capability, effect, scope
      FROM icap_role_permission
     WHERE capability IN ('sample:view','sample:manage')
    ON CONFLICT (org_id, role_code, capability) DO NOTHING;
  END IF;
END $$;

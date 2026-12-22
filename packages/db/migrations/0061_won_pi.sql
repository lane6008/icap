-- ============================================================================
-- Migration 0061 — 赢单 PI / 合同凭证归档（M3-07 赢单门禁校验 + 确认赢单必传）
-- won_pi_record：按询盘归档销售合同 / PI 凭证（赢单门禁「合同/PI 已归档签署」项的权威事实源）。
--   * 凭证为手动上传的图片 / PDF，内容以 base64 落 text 列（不落二进制、不出对象存储），
--     单条原始大小由应用层限 5MB；本迁移另加 base64 长度兜底 CHECK（约 8MB 字符）。
--   * 一条询盘一条当前 PI（部分唯一索引 org_id+inquiry_id where deleted_at IS NULL），重传即覆盖并留更新时间。
--   * toolbox.wonChecklist 的 contractArchived = EXISTS(won_pi_record)，与门禁判定单一事实源同口。
-- 能力：复用既有 won:confirm（销售主管及以上可校验/确认，销售专员 deny），不新增能力点。
-- 运行身份：属主。幂等（IF NOT EXISTS / ON CONFLICT DO NOTHING）。
-- ============================================================================

-- 1) 赢单 PI / 合同凭证归档 --------------------------------------------------
CREATE TABLE IF NOT EXISTS won_pi_record (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  inquiry_id    bigint       NOT NULL REFERENCES inquiry(id),
  file_name     varchar(255) NOT NULL,                     -- PI / 合同文件名
  file_mime     varchar(120),                              -- 类型（image/png、application/pdf …）
  file_size     int,                                       -- 原始字节数
  file_data     text         NOT NULL,                     -- 凭证内容（base64）
  uploaded_by   bigint,                                    -- 上传人 icap_user.id
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT chk_won_pi_size CHECK (file_data IS NULL OR length(file_data) <= 8000000)
);
-- 一条询盘一条当前 PI（覆盖式归档）
CREATE UNIQUE INDEX IF NOT EXISTS uq_won_pi_inquiry ON won_pi_record (org_id, inquiry_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_won_pi_inquiry ON won_pi_record (org_id, inquiry_id) WHERE deleted_at IS NULL;
DROP TRIGGER IF EXISTS trg_won_pi_updated ON won_pi_record;
CREATE TRIGGER trg_won_pi_updated BEFORE UPDATE ON won_pi_record
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE won_pi_record IS '赢单 PI / 合同凭证归档：赢单门禁校验与确认赢单必传的凭证，作为「合同/PI 已归档」门禁项的权威事实源';
COMMENT ON COLUMN won_pi_record.inquiry_id IS '所属询盘编号（一条询盘一条当前 PI）';
COMMENT ON COLUMN won_pi_record.file_name IS 'PI / 合同文件名';
COMMENT ON COLUMN won_pi_record.file_mime IS 'PI 内容类型（image/png、image/jpeg、application/pdf …）';
COMMENT ON COLUMN won_pi_record.file_size IS 'PI 原始字节数';
COMMENT ON COLUMN won_pi_record.file_data IS 'PI 内容（base64 文本；应用层限原始 5MB）';
COMMENT ON COLUMN won_pi_record.uploaded_by IS '上传人 icap_user.id';

-- ============================================================================
-- 授权 + RLS
-- ============================================================================
DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON won_pi_record TO icap_app';
  EXECUTE 'ALTER TABLE won_pi_record ENABLE ROW LEVEL SECURITY';
  DROP POLICY IF EXISTS org_isolation ON won_pi_record;
  EXECUTE 'CREATE POLICY org_isolation ON won_pi_record USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())';
END $$;

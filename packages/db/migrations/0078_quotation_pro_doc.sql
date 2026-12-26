-- ============================================================================
-- Migration 0078 — M3-05 专业外贸报价单（Quotation）单据头与单据资料快照扩展
-- 口径：
--   · 15 项必填报价要素仍唯一存于 quotation.elements（缺项禁提审与三维审批门禁口径不变）；
--   · quote_no / quote_date / doc_profile 承载专业报价单对外单据资料（报价单号、报价日期、
--     买卖双方抬头联系方式、装运港/目的港/运输/保险/银行资料、多行报价明细 items 等）；
--   · 不新建表、不新增能力点，沿用 quotation 原表 RLS（org_isolation）与表级 GRANT。
--   · 已批准版本不可覆盖纪律不变：approved / voided 单据要素锁定，另起新版走既有 revise。
-- 运行身份：属主。幂等（ADD COLUMN IF NOT EXISTS）。
-- ============================================================================

ALTER TABLE quotation ADD COLUMN IF NOT EXISTS quote_no varchar(64);
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS quote_date date;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS doc_profile jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_quot_quote_no
  ON quotation (org_id, quote_no)
  WHERE quote_no IS NOT NULL AND deleted_at IS NULL;

COMMENT ON COLUMN quotation.quote_no IS '报价单编号（Quotation No.，格式 QUO-YYYYMMDD-XXXX，同一版本链可沿用并在单据标注 V 版本）';
COMMENT ON COLUMN quotation.quote_date IS '报价日期（Quotation Date，YYYY-MM-DD，报价有效期起算日）';
COMMENT ON COLUMN quotation.doc_profile IS '专业报价单单据资料快照 JSONB：卖方/买方抬头补充、原产国、装运港/目的港/运输方式/分批转运/保险、运保费、唛头、银行收款资料、对外备注及多行报价明细 items（对外单据不存内部成本/底价）';

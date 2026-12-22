-- ============================================================================
-- Migration 0074 — 专业 PI（形式发票）与大货单（销售确认书 / 大货购销确认单）表单扩展
-- 口径（用户 2026-12-22 定）：
--   · 参考外贸专业 PI 与 10_单据制作与门禁 样板：单一 items 明细行同时驱动 PI 与大货单，零重复录入；
--   · PI 扩展买卖双方抬头联系方式、合同号、报价引用、付款到期日、贸易指定地点、运输/分批/转运/保险、
--     运费与保险费（计入勾稽总额）、英文大写金额、唛头与收款银行五要素；
--   · 新增大货单专属要素（大货单号、客户 PO、生产工厂、生产周期、大货交期、产前样确认、包装贴纸要求、
--     AQL 验货标准与品质/检验索赔/不可抗力/仲裁英文标准条款）；
--   · 沿用 pi_record 原表 RLS（org_isolation）与表级 GRANT（PostgreSQL 表级授权自动覆盖新增列），
--     不新建表、不新增能力点。幂等（ADD COLUMN IF NOT EXISTS）。
-- 运行身份：属主。
-- ============================================================================

ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS contract_no varchar(64);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS quote_ref varchar(64);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS payment_due_date date;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS seller_address text;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS seller_contact varchar(100);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS seller_tel varchar(64);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS seller_email varchar(128);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS buyer_contact varchar(100);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS buyer_tel varchar(64);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS buyer_email varchar(128);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS incoterm_place varchar(128);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS transport_mode varchar(32) DEFAULT 'By Sea';
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS partial_shipment varchar(32) DEFAULT 'Allowed';
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS transshipment varchar(32) DEFAULT 'Allowed';
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS insurance text;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS freight_amount numeric(16,2) DEFAULT 0;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS insurance_amount numeric(16,2) DEFAULT 0;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS amount_in_words varchar(255);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS shipping_mark text;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS bank_beneficiary varchar(255);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS bank_name varchar(255);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS bank_account varchar(128);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS bank_swift varchar(64);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS bank_address text;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS items jsonb;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS bulk_no varchar(64);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS bulk_date date;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS buyer_po_no varchar(64);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS factory_name varchar(255);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS production_days integer;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS delivery_date date;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS sample_confirm_date date;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS label_req text;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS inspection_standard varchar(255);
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS quality_clause text;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS inspection_clause text;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS force_majeure_clause text;
ALTER TABLE pi_record ADD COLUMN IF NOT EXISTS dispute_clause text;

COMMENT ON COLUMN pi_record.contract_no IS '合同号（Contract No.，关联本 PI 的购销合同编号）';
COMMENT ON COLUMN pi_record.quote_ref IS '参考报价单号/引用（Quote Ref.，关联报价版本溯源）';
COMMENT ON COLUMN pi_record.payment_due_date IS '付款到期日（Payment Due Date，YYYY-MM-DD）';
COMMENT ON COLUMN pi_record.seller_address IS '卖方公司地址（PI/大货单抬头用）';
COMMENT ON COLUMN pi_record.seller_contact IS '卖方联系人（Attn）';
COMMENT ON COLUMN pi_record.seller_tel IS '卖方联系电话';
COMMENT ON COLUMN pi_record.seller_email IS '卖方联系邮箱';
COMMENT ON COLUMN pi_record.buyer_contact IS '买方联系人（Attn）';
COMMENT ON COLUMN pi_record.buyer_tel IS '买方联系电话（TEL）';
COMMENT ON COLUMN pi_record.buyer_email IS '买方联系邮箱';
COMMENT ON COLUMN pi_record.incoterm_place IS '贸易术语指定地点/港口（如 FOB Shanghai 中的 Shanghai）';
COMMENT ON COLUMN pi_record.transport_mode IS '运输方式：By Sea 海运 / By Air 空运 / By Rail 铁路 / By Express 快递';
COMMENT ON COLUMN pi_record.partial_shipment IS '是否允许分批装运：Allowed 允许 / Not Allowed 不允许';
COMMENT ON COLUMN pi_record.transshipment IS '是否允许转运：Allowed 允许 / Not Allowed 不允许';
COMMENT ON COLUMN pi_record.insurance IS '保险条款（Insurance，如卖方投保 ICC(A) 或买方自理）';
COMMENT ON COLUMN pi_record.freight_amount IS '运费金额（计入 PI 总金额勾稽，非负数）';
COMMENT ON COLUMN pi_record.insurance_amount IS '保险费金额（计入 PI 总金额勾稽，非负数）';
COMMENT ON COLUMN pi_record.amount_in_words IS '英文大写金额（SAY ... ONLY，按总金额自动生成）';
COMMENT ON COLUMN pi_record.shipping_mark IS '主唛头（Shipping Marks，默认 N/M）';
COMMENT ON COLUMN pi_record.bank_beneficiary IS '收款人名称（Beneficiary Name）';
COMMENT ON COLUMN pi_record.bank_name IS '收款开户银行名称（Beneficiary Bank）';
COMMENT ON COLUMN pi_record.bank_account IS '收款银行账号（Account No.）';
COMMENT ON COLUMN pi_record.bank_swift IS '收款银行 SWIFT 代码';
COMMENT ON COLUMN pi_record.bank_address IS '收款银行地址（Bank Address）';
COMMENT ON COLUMN pi_record.items IS '产品与装箱明细行数组 JSONB（单一明细源，同时驱动 PI 与大货单；行含品名/型号/HS/颜色/包装量/唛头/数量/单位/单价/箱数/毛净重/体积）';
COMMENT ON COLUMN pi_record.bulk_no IS '大货单编号（销售确认书编号 Sales Confirmation No.）';
COMMENT ON COLUMN pi_record.bulk_date IS '大货单签发日期';
COMMENT ON COLUMN pi_record.buyer_po_no IS '客户采购订单号（Buyer PO No.）';
COMMENT ON COLUMN pi_record.factory_name IS '大货生产工厂/制造商名称（Manufacturer）';
COMMENT ON COLUMN pi_record.production_days IS '大货生产周期（自然日天数）';
COMMENT ON COLUMN pi_record.delivery_date IS '大货交货日期（YYYY-MM-DD）';
COMMENT ON COLUMN pi_record.sample_confirm_date IS '产前样确认日期（PPS Confirm Date）';
COMMENT ON COLUMN pi_record.label_req IS '唛头/贴纸/条码/说明书与包装印刷要求';
COMMENT ON COLUMN pi_record.inspection_standard IS '大货验货标准（如 AQL 2.5/4.0 出货前终检）';
COMMENT ON COLUMN pi_record.quality_clause IS '大货合同品质条款（英文标准条款可编辑）';
COMMENT ON COLUMN pi_record.inspection_clause IS '大货合同检验与索赔条款（英文标准条款可编辑）';
COMMENT ON COLUMN pi_record.force_majeure_clause IS '大货合同不可抗力条款（英文标准条款可编辑）';
COMMENT ON COLUMN pi_record.dispute_clause IS '大货合同争议解决与仲裁条款（英文标准条款可编辑）';

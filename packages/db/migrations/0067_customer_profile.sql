-- ============================================================================
-- Migration 0067 — 客户画像（M5-03 客户主数据 / 询盘三道关放行自动建档回填）
-- 口径（用户 2026-12-21 确认）：
--   * 询盘过三道关被识别为新客户时，除既有 company_name/source_channel/dedup_key 外，
--     还要把已识别出的国别、官网、生命周期一并落入 M5-03 客户档案（能确定的才写，不编造）；
--   * 客户信息按主流外贸 CRM（行业/贸易角色/规模/年营业额/地址/主营产品/目标市场/
--     采购周期/付款方式/贸易条款/生命周期/社媒/标签）补齐画像字段。
-- 复用不新建（功能去重）：贸易角色沿用既有 customer.type（原注释「制造商/贸易商/终端」即此义），
--   国家/区域/官网/税号/等级/价值档/信用分/来源渠道/RFM/别名 均已存在，本迁移只增列，不改写既有列与数据。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) customer 画像列族 -------------------------------------------------------
ALTER TABLE customer ADD COLUMN IF NOT EXISTS industry        varchar(64);   -- 行业（如 显示器材/零售终端/建材）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS employee_scale  varchar(32);   -- 员工规模区间
ALTER TABLE customer ADD COLUMN IF NOT EXISTS founded_year    smallint;      -- 成立年份
ALTER TABLE customer ADD COLUMN IF NOT EXISTS annual_revenue  varchar(32);   -- 年营业额/年采购规模区间（美元）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS address         text;          -- 公司详细地址
ALTER TABLE customer ADD COLUMN IF NOT EXISTS city            varchar(64);   -- 所在城市
ALTER TABLE customer ADD COLUMN IF NOT EXISTS main_products   text;          -- 主营产品/品类
ALTER TABLE customer ADD COLUMN IF NOT EXISTS target_markets  jsonb NOT NULL DEFAULT '[]';  -- 目标市场（ISO alpha-2 数组）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS social_links    jsonb NOT NULL DEFAULT '{}';  -- 社媒主页 {linkedin,facebook,instagram,x,youtube}
ALTER TABLE customer ADD COLUMN IF NOT EXISTS purchase_cycle  varchar(32);   -- 采购周期（现货/月度/季度/半年/年度/项目制）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS payment_terms   varchar(32);   -- 付款方式偏好（T/T、L/C、D/P…）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS incoterm_pref   varchar(16);   -- 贸易条款偏好（EXW/FOB/CIF…）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS lifecycle_stage varchar(32);   -- 客户生命周期阶段（外贸 CRM 主口径）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS source_detail   varchar(255);  -- 来源明细（展会名称/平台店铺/转介绍人）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS tags            jsonb NOT NULL DEFAULT '[]';  -- 自定义标签
ALTER TABLE customer ADD COLUMN IF NOT EXISTS remark          text;          -- 备注（自由文本）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS profile_filled_at   timestamptz; -- 画像最近一次补全时刻（自动回填或人工保存均写）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS profile_updated_by  bigint;      -- 画像最后维护人（icap_user.id；NULL=系统自动）

-- 2) 枚举 CHECK（历史值先归一，避免加约束时整表迁移失败）---------------------
-- 贸易角色：库内既有值仅 brand/retail/trader，全部落在新枚举集内，故直接加约束即可。
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_trade_role;
ALTER TABLE customer ADD CONSTRAINT chk_cust_trade_role CHECK (
  type IS NULL OR type IN
  ('manufacturer','brand','trader','retail','wholesale','distributor','ecommerce','contractor','agent','end_user','other')
);
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_employee_scale;
ALTER TABLE customer ADD CONSTRAINT chk_cust_employee_scale CHECK (
  employee_scale IS NULL OR employee_scale IN ('1-10','11-50','51-200','201-500','501-1000','1000+')
);
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_annual_revenue;
ALTER TABLE customer ADD CONSTRAINT chk_cust_annual_revenue CHECK (
  annual_revenue IS NULL OR annual_revenue IN ('lt100k','100k-500k','500k-1m','1m-10m','10m-50m','gt50m')
);
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_purchase_cycle;
ALTER TABLE customer ADD CONSTRAINT chk_cust_purchase_cycle CHECK (
  purchase_cycle IS NULL OR purchase_cycle IN ('spot','monthly','quarterly','semiannual','annual','project')
);
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_payment_terms;
ALTER TABLE customer ADD CONSTRAINT chk_cust_payment_terms CHECK (
  payment_terms IS NULL OR payment_terms IN ('tt','lc','dp','da','oa','wu','paypal')
);
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_incoterm;
ALTER TABLE customer ADD CONSTRAINT chk_cust_incoterm CHECK (
  incoterm_pref IS NULL OR incoterm_pref IN ('exw','fca','fob','cfr','cif','dap','ddp')
);
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_lifecycle;
ALTER TABLE customer ADD CONSTRAINT chk_cust_lifecycle CHECK (
  lifecycle_stage IS NULL OR lifecycle_stage IN
  ('lead','contacted','quoted','sampled','first_order','repeat','dormant','lost')
);
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_founded_year;
ALTER TABLE customer ADD CONSTRAINT chk_cust_founded_year CHECK (founded_year IS NULL OR (founded_year BETWEEN 1900 AND 2100));

-- 3) 索引（列表按生命周期筛选是外贸业务主用法；目标市场/标签走 JSONB 包含查）----
CREATE INDEX IF NOT EXISTS idx_customer_lifecycle ON customer (org_id, lifecycle_stage)
  WHERE deleted_at IS NULL AND lifecycle_stage IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customer_trade_role ON customer (org_id, type)
  WHERE deleted_at IS NULL AND type IS NOT NULL;

-- 4) 列注释（业务口径留档，页面中文映射见 apps/web/src/pages/ops/labels.ts）
COMMENT ON COLUMN customer.type IS
  '贸易角色（外贸 CRM 口径）：manufacturer 制造商 / brand 品牌商 / trader 贸易商 / retail 零售商 / wholesale 批发商 / distributor 分销代理 / ecommerce 电商 / contractor 工程商 / agent 代理 / end_user 终端用户 / other 其他；三道关自动建档时不写（识别不出）';
COMMENT ON COLUMN customer.industry IS '客户所属行业（自由文本，如 显示器材/商超终端/建材五金）；背调取证可回填';
COMMENT ON COLUMN customer.employee_scale IS '员工规模区间：1-10/11-50/51-200/201-500/501-1000/1000+，用于判断客户体量与承接能力';
COMMENT ON COLUMN customer.founded_year IS '成立年份（1900-2100），背调可据工商登记回填；与信用评估联动';
COMMENT ON COLUMN customer.annual_revenue IS '年营业额/年采购规模区间（美元）：lt100k/100k-500k/500k-1m/1m-10m/10m-50m/gt50m';
COMMENT ON COLUMN customer.address IS '公司详细地址（街道门牌）';
COMMENT ON COLUMN customer.city IS '公司所在城市';
COMMENT ON COLUMN customer.main_products IS '主营产品/品类（自由文本），与询盘产品匹配用于分派与报价';
COMMENT ON COLUMN customer.target_markets IS '目标销售市场（ISO 3166-1 alpha-2 大写码数组），与 M6-01 采集过滤国别同码值';
COMMENT ON COLUMN customer.social_links IS '社媒/官网主页链接对象 {linkedin,facebook,instagram,x,youtube}，背调取证来源';
COMMENT ON COLUMN customer.purchase_cycle IS '采购周期：spot 现货即时/monthly 月度/quarterly 季度/semiannual 半年/annual 年度/project 项目制';
COMMENT ON COLUMN customer.payment_terms IS '付款方式偏好：tt 电汇/lc 信用证/dp 付款交单/da 承兑交单/oa 赊销/wu 西联/paypal 第三方支付';
COMMENT ON COLUMN customer.incoterm_pref IS '贸易条款偏好：exw/fca/fob/cfr/cif/dap/ddp（Incoterms 2020）';
COMMENT ON COLUMN customer.lifecycle_stage IS
  '客户生命周期：lead 线索（三道关放行自动建档即此态）/contacted 已联系/quoted 已报价/sampled 已寄样/first_order 首单/repeat 返单/dormant 沉睡/lost 流失；与漏斗阶段并行，按客户维度汇总';
COMMENT ON COLUMN customer.source_detail IS '来源明细（如 广交会 2026 春季 / 阿里国际站 XX 店铺 / 老客户转介绍），source_channel 只到渠道粒度';
COMMENT ON COLUMN customer.tags IS '自定义标签数组（自由文本），用于人工分层与检索';
COMMENT ON COLUMN customer.remark IS '备注（自由文本，人工维护）';
COMMENT ON COLUMN customer.profile_filled_at IS '画像最近一次补全时刻（自动回填或人工保存均更新），用于画像完整度统计';
COMMENT ON COLUMN customer.profile_updated_by IS '画像最后维护人（icap_user.id）；NULL 表示尚未人工维护，由系统自动回填';

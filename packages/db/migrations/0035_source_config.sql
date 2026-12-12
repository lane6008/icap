-- ============================================================================
-- Migration 0035 — collection_source 增加渠道专属参数 config(jsonb)
-- M8-01 数据源配置：为「按渠道配置弹框」提供结构化参数存储。
-- 运行身份：属主。幂等。
-- 口径：
--   * 非敏感参数（App Key / 卖家账号 / scope / 网关 / 接口方法 / 签名算法 /
--     询盘类型 / 增量游标 / 站点 / 语言 / 拉取周期 / 条数 等）明文存本列，弹框可直接回显编辑。
--   * 敏感凭据（appSecret / accessToken / refreshToken）同库存放，但接口在列表/详情
--     一律掩码不回显；提交留空表示「不修改」，仅在填入新值时覆盖。
--     （若接真实 KMS，则此处只存密文引用；demo 阶段以「写后掩码」近似托管语义。）
-- ============================================================================

ALTER TABLE collection_source ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN collection_source.config IS
  '渠道专属参数(JSON)：不同渠道键不同（阿里国际站含 appKey/appSecret/accessToken/refreshToken/sellerAccount/scope/apiEndpoint/apiMethod/signMethod/inquiryTypes/sinceCursor/site/language/pullIntervalMin/pageSize）。非敏感明文可回显；appSecret/accessToken/refreshToken 为敏感项，接口侧掩码不回显、提交留空即不改。';

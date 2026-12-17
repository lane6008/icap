-- ============================================================================
-- Migration 0054 — 跟单草稿记录实际发件账号（M3-02 / M6 跟单）
-- 口径（2026-12-16 用户裁定）：
--   * 一个渠道数据源行内可配多个发送身份（企业邮箱 config.mailboxes[]、WhatsApp config.numbers[]、
--     Facebook config.pages[]、Instagram config.accounts[]、阿里顶层 config.sellerAccount），
--     跟单发件必须由人工选定用哪个身份发出，否则事后无法追溯这封邮件/这条消息从哪个账号触达客户。
--   * 本迁移只加一列留痕（expand-only，不动历史行、不加 CHECK）：值域是运维侧动态配置，
--     写死 CHECK 会让「删一个邮箱」直接卡住历史数据。合法性校验在 @icap/domain
--     collection/accounts.ts 的 resolveSenderAccount（对照当前已启用账号清单，不在清单内即拒绝落库）。
--   * 无账号概念的渠道（website / card / manual / feishu_forward / gemini_search 等）该列留 NULL。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等（ADD COLUMN IF NOT EXISTS，可重复执行）。
-- ============================================================================

-- 1) 新增发件账号留痕列 ---------------------------------------------------------------
ALTER TABLE inquiry_draft ADD COLUMN IF NOT EXISTS sender_account varchar(320);

CREATE INDEX IF NOT EXISTS idx_draft_sender ON inquiry_draft (org_id, channel, sender_account)
  WHERE sender_account IS NOT NULL;

-- 2) 注释（口径写在库内，避免只看 DB 的人以为它是渠道枚举或可空随意）--------------------
COMMENT ON COLUMN inquiry_draft.sender_account IS
  '本次实际使用的发件账号标识：邮箱渠道存邮箱地址，WhatsApp/Facebook/Instagram 存渠道侧稳定 ID（Phone number ID / Page ID / IG 账号 ID），阿里等平台直连存顶层卖家账号；无账号概念的渠道为 NULL。'
  '取值来自 collection_source.config 的账号数组（敏感项不参与），落库前由 @icap/domain resolveSenderAccount 对照当前已启用清单校验，不在清单内即拒绝；'
  '人工未选时服务端按清单顺序取第一个（弹窗内回显默认值，发送前仍可改选）';

-- =============================================================================
-- ICAP 演示/测试数据种子脚本 (demo_seed.sql)
-- -----------------------------------------------------------------------------
-- 约束遵循：
--   * person / department 为只读 HR 主数据（本脚本绝不修改其列，仅 JOIN 读取）。
--   * person.dept_id 已外键关联 department.id（既有，不动）。
--   * 其余全部为演示业务数据，围绕外贸玻璃/塑料瓶类包材出口场景构造（化妆品瓶/精油瓶/无气瓶/血清-乳液瓶/洗发水瓶/泡沫瓶/香水瓶/其他瓶）。
-- 统一登录口令：Demo@2026（Argon2id，首登不强制改密）。
-- 可重复执行：先清空演示业务表与演示用户，再重建。
-- 执行：psql 以 postgres（owner）身份运行本文件；末尾刷新物化视图 + 重建闭包。
-- =============================================================================

BEGIN;

-- 0. 幂等清理 --------------------------------------------------------------
-- 0.0 运行期留痕外键摘除：下面两张表不属于演示数据重置范围，但它们的 created/updated_by
--     指向即将重建的演示账号（无 ON DELETE CASCADE），不摘除会直接卡住 0.1 的用户删除
--     （例：摆渡通道配置 / Gemini 配置页保存后 icap_setting.updated_by 落到了演示账号 id）。
UPDATE icap_setting SET updated_by = NULL WHERE updated_by IS NOT NULL;
UPDATE icap_user_role SET granted_by = NULL WHERE granted_by IS NOT NULL;

-- 0.1 演示用户（person 派生）与其角色授予
DELETE FROM icap_user_role
 WHERE user_id IN (SELECT id FROM icap_user WHERE person_id IS NOT NULL);
DELETE FROM icap_user WHERE person_id IS NOT NULL;
-- 0.1.1 自检残留账号清理：自检脚本经注册接口创建的临时账号（crud_* / wp16-* / m909-* 等）person_id 为空，
--       不会被 0.1 覆盖；留在库里会让「按角色取一个账号」的取样语句（无 ORDER BY）抓到口令非 Demo@2026
--       的临时号而复跑 401。仅保留 bootstrap 超管 admin01 与演示 gm 账号 demo（无 person，手写演示号）。
--       icap_user_role / icap_session / icap_password_reset / icap_password_history / icap_user_closure
--       对 user_id 均为 ON DELETE CASCADE，一次删除即回收（非级联的 granted_by/updated_by 已在 0.0 摘除，
--       manager_user_id / delegated_confirmer_id 经核实在残留号上全为 NULL）。
DELETE FROM icap_user
 WHERE person_id IS NULL AND username NOT IN ('demo', 'admin01');
-- 0.2 历史遗留孤儿角色授予（对应用户已不存在）
DELETE FROM icap_user_role
 WHERE user_id NOT IN (SELECT id FROM icap_user);

-- 0.3 业务表清空（顺序满足外键反向依赖）
-- inquiry_raw / funnel_event 为仅追加表（语句级 trigger 禁 UPDATE/DELETE），必须用 TRUNCATE；
-- inquiry_raw 被 inquiry.raw_id 引用，与之同条 TRUNCATE，CASCADE 连带清空 inquiry 及其子表。
TRUNCATE TABLE inquiry_raw, funnel_event CASCADE;
DELETE FROM advisory;
DELETE FROM review_queue;
DELETE FROM approval_node;
DELETE FROM knowledge_reference;
DELETE FROM knowledge_verification;
DELETE FROM inquiry_draft;
DELETE FROM quotation;
DELETE FROM sample_record;
DELETE FROM background_report;
DELETE FROM consent_record;
DELETE FROM send_exception;   -- 0063 起退役归档只读，不再灌数据
DELETE FROM event_delegation; -- 0071 起退役（已并入 M6-09 台账），归档只读，不再灌数据
-- 台账非内置行引用 icap_user，重建账号前先清全部委托行（内置审批/会签行由迁移维护，不动）
DELETE FROM approval_item WHERE kind = 'delegation';
DELETE FROM ownership;
DELETE FROM contact;
DELETE FROM customer;
DELETE FROM knowledge_entry;
DELETE FROM work_calendar;
DELETE FROM assign_profile;
DELETE FROM assign_rule;
DELETE FROM collection_source;
DELETE FROM feishu_event;
DELETE FROM ferry_task;
DELETE FROM data_snapshot;
DELETE FROM risk_gate_config;
DELETE FROM outbox_event;
DELETE FROM inquiry;   -- 已被上面 CASCADE 截空，保留以兼容无 CASCADE 权限的环境

-- 共享口令哈希（明文 Demo@2026）
\set demo_hash '$argon2id$v=19$m=65536,t=3,p=4$qDPh6nyTX84Q97wekoe09Q$cCgDc2LdGpVwFtQKdlMQKwOa9mED0WIoYJO5uIGvUUY'

-- =============================================================================
-- 1. 身份：由只读 person 生成可登录 icap_user（关联 person_id）
-- =============================================================================
INSERT INTO icap_user (person_id, username, display_name, email, password_hash, hash_algo, must_change_password, status)
SELECT p.id, p.username, p.real_name, lower(p.username) || '@icap.demo', :'demo_hash', 'argon2id', false, 'active'
  FROM person p
 ORDER BY p.id;

-- 1.1 会签人指定（M5-04 会签人管理，migration 0080 已纳入系统内）：本脚本重建 icap_user 会换新 id，
--     故先清空 quotation_signer 旧行再按新 id 重种，避免会签节点 assignee 指向已失效旧 id）：
--     finance 对所有报价必签、product 仅非标加签；缺指定账号运行时升级 sales_manager→ gm→ owner 并告警。
--     被指定的账号同步授予 signer 角色（与 M5-04 登记时 #ensureSignerAccount 同口径），
--     使其登录后可在 M1-04 会签工作台直接处理本人待会签节点。
--     冲突仲裁谓词须与唯一索引 uq_qsig_legacy_target 的 WHERE 完全一致（0076_signer_registry 拆索引后
--     多了 `person_id IS NULL`），否则 ON CONFLICT 推断不到索引直接报错。
DELETE FROM quotation_signer WHERE org_id = 1;
INSERT INTO quotation_signer (org_id, "function", user_id, note)
SELECT 1, 'finance', u.id, '演示：财务会签人'
  FROM icap_user u WHERE u.org_id = 1 AND u.username = 'wangwu' AND u.deleted_at IS NULL
ON CONFLICT (org_id, "function", COALESCE(user_id::text, 'ext:' || lower(feishu_account))) WHERE deleted_at IS NULL AND person_id IS NULL DO NOTHING;
INSERT INTO quotation_signer (org_id, "function", user_id, note)
SELECT 1, 'product', u.id, '演示：产品会签人（非标加签）'
  FROM icap_user u WHERE u.org_id = 1 AND u.username = 'hushisan' AND u.deleted_at IS NULL
ON CONFLICT (org_id, "function", COALESCE(user_id::text, 'ext:' || lower(feishu_account))) WHERE deleted_at IS NULL AND person_id IS NULL DO NOTHING;
-- 1.1.1 signer 角色授予（仅当前已被指为启用会签人的账号；主角色保留，与 M5-04 开通行为一致）
INSERT INTO icap_user_role (org_id, user_id, role_code)
SELECT DISTINCT s.org_id, s.user_id, 'signer'
  FROM quotation_signer s
 WHERE s.org_id = 1 AND s.deleted_at IS NULL AND s.enabled AND s.user_id IS NOT NULL
ON CONFLICT (org_id, user_id, role_code) DO NOTHING;

-- 1.2 上级闭包：manager_user_id = super_id 对应 person 的 icap_user.id
UPDATE icap_user u
   SET manager_user_id = s.id
  FROM person p
  JOIN person sp ON sp.id = p.super_id
  JOIN icap_user s ON s.person_id = sp.id
 WHERE u.person_id = p.id;

-- 1.3 主角色授予（严格依 person.job 岗位名称推导；兼任角色另见 1.6）
INSERT INTO icap_user_role (user_id, role_code, org_id)
SELECT u.id,
       CASE
         WHEN p.job LIKE '%老板%'       THEN 'owner'
         WHEN p.job LIKE '%系统管理员%' THEN 'system_admin'
         WHEN p.job LIKE '%市场部经理%' THEN 'marketing_manager'
         WHEN p.job LIKE '%销售部经理%' THEN 'sales_manager'
         WHEN p.job LIKE '%销售主管%'   THEN 'sales_supervisor'
         WHEN p.job LIKE '%销售业务%'   THEN 'sales_rep'
         WHEN p.job LIKE '%运营主管%'   THEN 'ops_supervisor'
         WHEN p.job LIKE '%设计部经理%' THEN 'ops_supervisor'
         WHEN p.job LIKE '%运营专员%'   THEN 'ops_specialist'
         WHEN p.job LIKE '%设计师%'     THEN 'ops_specialist'
         ELSE 'ops_specialist'
       END,
       1
  FROM icap_user u
  JOIN person p ON p.id = u.person_id;

-- 1.4 通用演示账号 demo：gm 单角色（gm 属 FULL_ACCESS，旁路可见全部模块；角色兼任已全面取消）
DELETE FROM icap_user_role WHERE user_id = (SELECT id FROM icap_user WHERE username = 'demo');
UPDATE icap_user
   SET password_hash = :'demo_hash', hash_algo = 'argon2id', must_change_password = false, status = 'active'
 WHERE username = 'demo';
INSERT INTO icap_user_role (user_id, role_code, org_id)
SELECT id, 'gm', 1 FROM icap_user WHERE username = 'demo';

-- 1.5 admin：回到严格 9 角色，唯一角色取 system_admin（删除此前新增的通配 superadmin）
--     system_admin 的 customer:view 已由 deny 改为 allow（见 migrations/0002），admin 可访问客户模块。
--     （数据范围维度由 person.class=0 → rankScope=company 保障，见 authorize.ts / scopeFromClass。）
DELETE FROM icap_user_role
 WHERE user_id = (SELECT id FROM icap_user WHERE username = 'admin');
DELETE FROM icap_role_permission WHERE role_code = 'superadmin';
DELETE FROM icap_role WHERE code = 'superadmin';
INSERT INTO icap_user_role (user_id, role_code, org_id)
SELECT id, 'system_admin', 1 FROM icap_user WHERE username = 'admin';

-- 1.6 角色兼任已全面取消：一人一角色（主角色已在 1.3 按 person.job 授予）。
--     此前 ailing 的 ops_supervisor / ops_specialist 兼任行、demo 的 sales_supervisor 兼任行均已移除。
--     （历史 migrations/0038_role_concurrent.sql 保留不再重放；本脚本 0.1 会清空 person 派生用户角色后按单角色重建。）

-- =============================================================================
-- 2. 采集渠道（M2-03 / M9 sources）
--    scenarios：业务场景关联 —— inquiry_collect 询盘数据采集（可定时自动 + 单次手动）
--      / background_check 背调采集（仅 M3 选源单次手动）。既有已配置源一律双场景，
--      表示「配置不动，额外开放给背调取证」；gemini_search 为背调专用源，不参与询盘采集。
-- =============================================================================
INSERT INTO collection_source (org_id, channel_type, label, region, access_mode, quota_rps, health, owner_user_id, enabled, terms_note, last_pull_at, scenarios)
VALUES
 (1, 'alibaba',     '阿里巴巴国际站',    'cn', 'api',        5,  'ok',       (SELECT id FROM icap_user WHERE username='ailing'), true, 'B2B 平台询盘直连', now() - interval '2 hours', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'mic',         '中国制造网主账号', 'cn', 'playwright', 2,  'degraded', (SELECT id FROM icap_user WHERE username='ailing'), true, '反爬限流，降级轮询', now() - interval '1 days', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'globalsources', '环球资源主账号', 'cn', 'api',        3,  'ok',       (SELECT id FROM icap_user WHERE username='zhangsan'), true, '展会目录源', now() - interval '6 hours', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'email',       '企业邮箱收件',      'cn', 'imap',       10, 'ok',       (SELECT id FROM icap_user WHERE username='admin'), true, '多个企业邮箱统一采集（IMAP+密码）', now() - interval '30 minutes', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'website',     '官网表单询盘',       'cn', 'webhook',    20, 'ok',       (SELECT id FROM icap_user WHERE username='ailing'), true, 'www.icap-demo.com/contact', now() - interval '1 hours', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'whatsapp',    'WhatsApp 商务号', 'sg', 'webhook',    5,  'degraded', (SELECT id FROM icap_user WHERE username='zhangsan'), true, 'Cloud API 无读取收件箱接口：客户来信由 Meta Webhook 推送入站；号码池轮换', now() - interval '3 days', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'facebook',    'Facebook 主页私信', 'sg', 'webhook',    2,  'ok',       (SELECT id FROM icap_user WHERE username='ailing'), true, 'Webhook 实时接收为主，Graph API 补拉', now() - interval '5 hours', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'instagram',   'Instagram 商务私信','sg', 'webhook',    2,  'ok',       (SELECT id FROM icap_user WHERE username='ailing'), true, 'Webhook 实时接收为主，Graph API 补拉', now() - interval '8 hours', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'linkedin',    'LinkedIn 站内沟通', 'sg', 'imap',       3,  'ok',       (SELECT id FROM icap_user WHERE username='ailing'), true, '采集方式=消息通知邮件转发：只登记通知邮箱与识别条件，实际由企业邮箱源拉取归类', now() - interval '3 hours', ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 (1, 'card',        '展会名片录入',       'cn', 'webhook',    NULL,'ok',       (SELECT id FROM icap_user WHERE username='lisi'),     true, '人工拍照 OCR 上传回调', NULL, ARRAY['inquiry_collect','background_check']::varchar(32)[]),
 -- 背调新增数据源（0037）：Gemini 联网搜索，境外前置区 API 接入，仅背调场景，无自动采集间隔。
 -- apiKey 为敏感项不落明文（demo 亦留空，由 M9 配置弹窗录入，留空即不改）。
 (1, 'gemini_search', 'Gemini 联网搜索',  'sg', 'api',        2,  'ok',       (SELECT id FROM icap_user WHERE username='admin'),  true, 'Google Gemini generateContent + Google Search grounding 联网检索；背调按需单次调用，不参与定时自动采集', NULL, ARRAY['background_check']::varchar(32)[]),
 -- 背调新增数据源（0088）：海关数据，默认境内本地直连 API，仅背调场景，无自动采集间隔。
 (1, 'customs_data', '海关数据',          'cn', 'api',        NULL,'ok',       (SELECT id FROM icap_user WHERE username='admin'),  true, '海关提单/关单数据 API（参考 ImportYeti Data API / 腾道海关数据 API 接入规范）；专用于背调取证，仅 M3 选源单次手动发起，不参与询盘采集与定时调度', NULL, ARRAY['background_check']::varchar(32)[]);

-- Gemini 联网搜索渠道专属参数（config jsonb）：非敏感项弹框回显可编辑；apiKey 敏感不回显。
UPDATE collection_source SET config = '{
  "model": "gemini-2.5-pro",
  "apiEndpoint": "https://generativelanguage.googleapis.com/v1beta/models",
  "searchGrounding": true,
  "timeoutSec": 60,
  "maxOutputTokens": 2048,
  "language": "en",
  "pullIntervalMin": null
}'::jsonb WHERE channel_type = 'gemini_search';

-- 海关数据渠道专属参数（config jsonb）：apiKey 敏感不回显，demo 亦不落明文。
UPDATE collection_source SET config = '{
  "provider": "importyeti",
  "apiEndpoint": "https://data.importyeti.com",
  "searchPath": "/v1.0/powerquery/us-import/bols",
  "httpMethod": "GET",
  "authMode": "header_key",
  "apiKeyName": "IYApiKey",
  "catalog": "",
  "tradeDirection": "import",
  "lookbackDays": 365,
  "hsCodes": "",
  "productKeyword": "",
  "excludeForwarders": true,
  "pageSize": 50,
  "minShipments": 1,
  "timeoutSec": 60,
  "pullIntervalMin": null,
  "buyerParam": "importer",
  "sellerParam": "exporter",
  "startParam": "startDate",
  "endParam": "endDate",
  "hsParam": ""
}'::jsonb WHERE channel_type = 'customs_data';

-- 阿里国际站渠道专属参数（config jsonb）：非敏感项弹框回显可编辑；
-- appSecret/accessToken/refreshToken 为敏感项，接口侧掩码不回显、提交留空即不改（demo 以写后掩码近似托管）。
UPDATE collection_source SET config = '{
  "appKey": "5000000000001",
  "appSecret": "demo-app-secret-please-rotate",
  "accessToken": "demo-access-token-2h-valid",
  "refreshToken": "demo-refresh-token",
  "tokenExpireAt": "2026-12-11T12:00:00Z",
  "sellerAccount": "aliId:2200000000001",
  "scope": "en.read,rfq.read",
  "apiEndpoint": "https://api.alibaba.com/router/rest",
  "apiMethod": "alibaba.enquiry.list",
  "signMethod": "hmac-sha256",
  "inquiryTypes": ["inquiry", "rfq"],
  "sinceCursor": "2026-12-01T00:00:00Z",
  "site": "www.alibaba.com",
  "language": "en",
  "pullIntervalMin": 10,
  "pageSize": 50
}'::jsonb WHERE channel_type = 'alibaba';

-- 展会名片（card）：提取字段配置（决定手动拉取解析/可编辑表单的字段集）。
UPDATE collection_source SET config = '{
  "extractFields": ["姓名", "公司", "职位", "电话", "邮箱", "微信", "国家/地区"],
  "maxImages": 10
}'::jsonb WHERE channel_type = 'card';

-- 企业邮箱（email）：统一 IMAP + 密码/授权码；一个数据源行内放多个邮箱（config.mailboxes 数组）。
-- mailboxes[].password 为敏感项，listSources 逐项剥除不回显、逐项记 secretFlags；updateSource 提交时按 account 匹配回填留空密码（留空即不改）。
-- 定时拉取（IngestScheduler）：按 pullIntervalMin 周期拉取，只取未读（SEARCH UNSEEN）；mailboxes[].folder 为收件文件夹（缺省 INBOX）；
--   markRead=true 才在拉取后置 \Seen（imapflow 取原文走 BODY[]，不标记已读时以只读 EXAMINE 开箱，避免误标已读）。
-- 渠道识别规则不再存在本源 config：LinkedIn 等「邮箱代收」渠道在各自数据源行登记（见下方 linkedin），
--   入库前由后端汇总各源 config 派生规则改写 channel（纯逻辑 packages/domain/src/collection/channel-rules.ts 的 buildSourceChannelRules），
--   source_id 仍指向本邮箱源；命中留痕写入 inquiry_raw.attachments（kind=channel_rule）。
UPDATE collection_source SET config = '{
  "pullIntervalMin": 15,
  "pageSize": 100,
  "timeoutSec": 30,
  "markRead": false,
  "mailboxes": [
    {"label": "销售", "account": "sales@icap.demo", "password": "demo-imap-authcode-rotate", "imapHost": "imap.exmail.qq.com", "imapPort": 993, "folder": "INBOX", "smtpHost": "smtp.exmail.qq.com", "smtpPort": 465, "enabled": true},
    {"label": "售后", "account": "support@icap.demo", "password": "demo-ali-imap-authcode-rotate", "imapHost": "imap.mxhichina.com", "imapPort": 993, "folder": "INBOX", "smtpHost": "smtp.mxhichina.com", "smtpPort": 465, "enabled": true},
    {"label": "OEM", "account": "oem@icap.demo", "password": "demo-m365-imap-authcode-rotate", "imapHost": "outlook.office365.com", "imapPort": 993, "folder": "INBOX", "smtpHost": "smtp.office365.com", "smtpPort": 465, "enabled": true}
  ]
}'::jsonb WHERE channel_type = 'email';

-- Facebook 主页私信（facebook）：Webhook 被动实时接收为主 + Graph API 主动拉取（自动采集间隔/手动拉取时生效）双配；
-- 一个数据源行内放多个主页（config.pages 数组）。
-- appSecret / verifyToken / pages[].pageAccessToken 为敏感项，listSources 掩码不回显（顶层记 secretsSet、数组逐项记 secretFlags.pages）；
-- updateSource 提交时按 pages[].id 匹配回填留空令牌（留空即不改）。
UPDATE collection_source SET config = '{
  "appId": "100000000000001",
  "appSecret": "demo-meta-app-secret-please-rotate",
  "graphVersion": "v21.0",
  "graphBaseUrl": "https://graph.facebook.com",
  "webhookEnabled": true,
  "webhookCallbackUrl": "https://icap-demo.example.com/api/ingest/webhook/facebook",
  "verifyToken": "demo-verify-token-please-rotate",
  "subscribeFields": ["messages", "messaging_postbacks"],
  "verifySignature": true,
  "skipEcho": true,
  "pollEnabled": true,
  "pullIntervalMin": 30,
  "pageSize": 50,
  "sinceCursor": "2026-12-01T00:00:00Z",
  "timeoutSec": 30,
  "pages": [
    {"id": "102938475610293", "name": "ICAP 官方主页", "pageAccessToken": "demo-page-token-please-rotate", "enabled": true},
    {"id": "102938475610294", "name": "ICAP 欧美业务主页", "pageAccessToken": "demo-page-token-2-please-rotate", "enabled": true}
  ]
}'::jsonb WHERE channel_type = 'facebook';

-- Instagram 商务私信（instagram）：与 Facebook 同源（同一 Meta App / 同一回调验签机制），差异在账号主体为 Instagram 专业账号。
-- authMode=facebook_login 时账号须关联 Facebook 主页（accounts[].pageId）；切 instagram_login 则用 IG 访问令牌、无需主页。
-- appSecret / verifyToken / accounts[].accessToken 为敏感项，listSources 掩码不回显（顶层记 secretsSet、数组逐项记 secretFlags.accounts）；
-- updateSource 提交时按 accounts[].id 匹配回填留空令牌（留空即不改）。
UPDATE collection_source SET config = '{
  "appId": "100000000000001",
  "appSecret": "demo-meta-app-secret-please-rotate",
  "authMode": "facebook_login",
  "graphVersion": "v21.0",
  "graphBaseUrl": "https://graph.facebook.com",
  "webhookEnabled": true,
  "webhookCallbackUrl": "https://icap-demo.example.com/api/ingest/webhook/instagram",
  "verifyToken": "demo-verify-token-please-rotate",
  "subscribeFields": ["messages", "messaging_seen"],
  "verifySignature": true,
  "skipEcho": true,
  "pollEnabled": true,
  "pullIntervalMin": 30,
  "pageSize": 50,
  "sinceCursor": "2026-12-01T00:00:00Z",
  "timeoutSec": 30,
  "accounts": [
    {"id": "17841400000000001", "pageId": "102938475610293", "name": "ICAP 官方 IG", "accessToken": "demo-ig-token-please-rotate", "enabled": true},
    {"id": "17841400000000002", "pageId": "102938475610294", "name": "ICAP 欧美业务 IG", "accessToken": "demo-ig-token-2-please-rotate", "enabled": true}
  ]
}'::jsonb WHERE channel_type = 'instagram';

-- WhatsApp 商务号（whatsapp）：WhatsApp Business Platform / Cloud API 真实字段。
-- 关键事实：Cloud API 不提供「读取收件箱」接口，客户来信只能由 Meta Webhook 推送到 webhookCallbackUrl，
-- 故本渠道以 Webhook 为唯一入站通道（pollEnabled=false，完全依赖推送；补拉字段仅预留给漏收/状态核对，需额外接口审批）。
-- 凭据四件套：App ID + App Secret（校验 X-Hub-Signature-256）、System User Access Token（顶层 accessToken，长期令牌）、
--   WABA ID（businessAccountId）、Phone number ID（numbers[].id，非手机号）；消息以 wamid 幂等（Meta 会重试推送）。
-- 一个数据源行内放多个号码（config.numbers 数组，对应「号码池轮换」）；号级令牌留空则回落顶层 accessToken。
-- appSecret / accessToken / verifyToken / numbers[].accessToken 为敏感项，listSources 掩码不回显（顶层记 secretsSet、数组逐项记 secretFlags.numbers）；
-- updateSource 提交时按 numbers[].id 匹配回填留空令牌（留空即不改）。
UPDATE collection_source SET config = '{
  "appId": "100000000000001",
  "appSecret": "demo-meta-app-secret-please-rotate",
  "businessAccountId": "102938475610293000",
  "accessToken": "demo-system-user-token-please-rotate",
  "tokenExpireAt": "2027-06-01T00:00:00Z",
  "graphVersion": "v21.0",
  "graphBaseUrl": "https://graph.facebook.com",
  "webhookEnabled": true,
  "webhookCallbackUrl": "https://icap-demo.example.com/api/ingest/webhook/whatsapp",
  "verifyToken": "demo-verify-token-please-rotate",
  "subscribeFields": ["messages", "account_alerts", "message_template_status_update", "phone_number_quality_update"],
  "verifySignature": true,
  "dedupByWamid": true,
  "receiveStatuses": true,
  "onlyCustomerMessage": true,
  "csWindowHours": 24,
  "downloadMedia": true,
  "mediaMaxMb": 5,
  "templateNamespace": "icap_demo",
  "templateLanguage": "en_US",
  "pollEnabled": false,
  "pageSize": 100,
  "sinceCursor": "2026-12-01T00:00:00Z",
  "timeoutSec": 30,
  "numbers": [
    {"id": "10293847561029301", "name": "新加坡主号", "phoneNumber": "+6581234567", "verifiedName": "ICAP Official", "accessToken": "demo-wa-number-token-please-rotate", "enabled": true},
    {"id": "10293847561029302", "name": "多语言备用号", "phoneNumber": "+6581234568", "verifiedName": "ICAP Support", "accessToken": "demo-wa-number-token-2-please-rotate", "enabled": true}
  ]
}'::jsonb WHERE channel_type = 'whatsapp';

-- LinkedIn（linkedin）：与其他渠道一样在数据源列表单列一行，采集方式选「消息通知邮件转发」（config.mode=email_forward）。
-- 官方无通用私信 API（Messages API 仅限已审批合作伙伴），消息以通知邮件形式到达企业邮箱；
-- 本行为「登记型」：只存通知邮箱与识别条件，不自己连 IMAP（同一邮箱被两个源各拉一次会因幂等键含 channel 而重复入库），
-- 也不参与定时调度（IngestScheduler 跳过 mode=email_forward 的源）；实际拉取由企业邮箱源执行，
-- 入库前按本源派生的规则把命中邮件改归 linkedin，source_id 仍指向企业邮箱源。
-- mailboxes[].account 需与「企业邮箱」源已配置账号一致；IMAP 主机与密码无需在此维护（凭据统一在企业邮箱源）。
UPDATE collection_source
   SET enabled = true,
       deleted_at = NULL,
       access_mode = 'imap',
       terms_note = '采集方式=消息通知邮件转发：只登记通知邮箱与识别条件，由企业邮箱源代拉并按条件归为 linkedin',
       config = '{
         "mode": "email_forward",
         "pollEnabled": false,
         "fromContains": "linkedin.com",
         "subjectKeywords": ["sent you a message", "new message"],
         "bodyContains": "",
         "markRead": false,
         "pageSize": 50,
         "timeoutSec": 30,
         "mailboxes": [
           {"label": "销售", "account": "sales@icap.demo", "imapHost": "", "imapPort": 993, "enabled": true}
         ]
       }'::jsonb
 WHERE channel_type = 'linkedin';

-- =============================================================================
-- 3. 分配画像（M6-05 分派规则 / M5 员工产能）
-- =============================================================================
INSERT INTO assign_profile (org_id, person_id, region, product_lines, languages, seniority, load_cap, group_tags, enabled)
VALUES
 (1, 5,  'EMEA',    '["cosmetic_bottle","perfume_bottle"]',        '["zh","en"]',        5, 40, '["sales1","senior"]',   true),
 (1, 13, 'APAC',    '["essential_oil_bottle","serum_lotion_bottle"]', '["zh","en","ja"]',  4, 35, '["sales1"]',            true),
 (1, 14, 'NA',      '["shampoo_bottle","foam_bottle"]',            '["zh","en"]',        3, 30, '["sales1","junior"]',   true),
 (1, 15, 'LATAM',   '["airless_bottle","cosmetic_bottle"]',       '["zh","en","es"]',   2, 25, '["sales1","junior"]',   true),
 (1, 3,  'GLOBAL',  '["market_ops"]',                           '["zh","en"]',        5, 10, '["marketing","lead"]',  true),
 (1, 7,  'CN',      '["data_ops"]',                             '["zh"]',             2, 10, '["ops"]',               true);

-- =============================================================================
-- 4. 客户（M5 customers / customer-360）
-- =============================================================================
INSERT INTO customer (org_id, company_name, country, region, type, level, value_tier, credit_score, source_channel, owner_ref, rfm, aliases, website, dedup_key, dedup_key_hash)
SELECT 1, v.company_name, v.country, v.region, v.type, v.level, v.value_tier, v.credit_score, v.source_channel, v.owner_ref,
       jsonb_build_object('recency_days', v.rec, 'frequency', v.freq, 'monetary_usd', v.mon),
       v.aliases::jsonb, v.website,
       lower(v.company_name || '|' || v.country),
       md5(lower(v.company_name || '|' || v.country)) || md5(v.country)
  FROM (VALUES
    ('Nordic Display AB','Sweden','EMEA','retail','A','strategic',86, 'email',  (SELECT id FROM icap_user WHERE username='ailing'), 12, 9, 240000, '["NordicDisplay"]', 'https://nordicdisplay.se'),
    ('BrightSign Retail LLC','United States','NA','brand','A','key',82,'alibaba',(SELECT id FROM icap_user WHERE username='liushi'), 5, 14, 310000, '["BS Retail"]','https://brightsign.us'),
    ('Emirates Fixtures FZE','United Arab Emirates','EMEA','trader','B','key',75,'alibaba',(SELECT id FROM icap_user WHERE username='zhengshiyi'),22,6,150000,'["Emirates Fix"]','https://emiratesfixtures.ae'),
    ('Pacific Showcase Pty Ltd','Australia','APAC','retail','B','normal',71,'mic',(SELECT id FROM icap_user WHERE username='mashier'),40,4,88000,'[]','https://pacificshowcase.com.au'),
    ('Maple Retail Group Inc','Canada','NA','retail','C','normal',63,'website',(SELECT id FROM icap_user WHERE username='liushi'),60,3,52000,'["Maple RG"]','https://mapleretail.ca'),
    ('Hansa Ladenbau GmbH','Germany','EMEA','brand','A','strategic',88,'globalsources',(SELECT id FROM icap_user WHERE username='ailing'),8,11,420000,'["Hansa Ladenbau"]','https://hansa-ladenbau.de'),
    ('Siam Display Co Ltd','Thailand','APAC','trader','C','watch',55,'whatsapp',(SELECT id FROM icap_user WHERE username='zhengshiyi'),90,2,31000,'[]','https://siamdisplay.co.th'),
    ('Iberia Expositores SL','Spain','EMEA','retail','B','normal',68,'email',(SELECT id FROM icap_user WHERE username='liushi'),30,5,74000,'["Iberia Exp"]','https://iberiaexpositores.es'),
    ('Delta Merchandising SA','Brazil','LATAM','trader','C','normal',58,'alibaba',(SELECT id FROM icap_user WHERE username='zhengshiyi'),50,4,47000,'[]','https://deltamerch.com.br'),
    ('Zenith Retail Solutions','United Kingdom','EMEA','brand','A','key',80,'manual',(SELECT id FROM icap_user WHERE username='mashier'),15,8,196000,'["Zenith RS"]','https://zenithretail.co.uk'),
    ('Sahara Trade Ventures','Egypt','EMEA','trader','D','watch',42,'linkedin',(SELECT id FROM icap_user WHERE username='mashier'),120,1,12000,'[]','https://saharatv.eg'),
    ('Kiwi Store Fixings Ltd','New Zealand','APAC','retail','C','normal',66,'card',(SELECT id FROM icap_user WHERE username='zhengshiyi'),70,3,41000,'[]','https://kiwifix.co.nz'),
    ('Alpine Aussteller AG','Switzerland','EMEA','brand','B','key',77,'website',(SELECT id FROM icap_user WHERE username='ailing'),25,6,132000,'["Alpine Ausst"]','https://alpineaussteller.ch'),
    ('Sakura Display K.K.','Japan','APAC','retail','A','strategic',84,'feishu_forward',(SELECT id FROM icap_user WHERE username='liushi'),10,7,265000,'["Sakura Display"]','https://sakuradisplay.jp')
  ) AS v(company_name,country,region,type,level,value_tier,credit_score,source_channel,owner_ref,rec,freq,mon,aliases,website);

-- 4.1 客户画像（迁移 0067）：M5-03 演示用完整画像 --
-- 枚举列（employee_scale/annual_revenue/purchase_cycle/payment_terms/incoterm_pref/lifecycle_stage）
-- 必须写 DB CHECK 认可的码值，中文显示由 apps/web/src/pages/ops/labels.ts 映射；
-- 行业/主营产品/标签/备注是自由文本，直接写中文。
UPDATE customer c
   SET industry         = v.industry,
       employee_scale   = v.employee_scale,
       founded_year     = v.founded_year::smallint,
       annual_revenue   = v.annual_revenue,
       city             = v.city,
       address          = v.address,
       main_products    = v.main_products,
       target_markets   = v.target_markets::jsonb,
       social_links     = v.social_links::jsonb,
       purchase_cycle   = v.purchase_cycle,
       payment_terms    = v.payment_terms,
       incoterm_pref    = v.incoterm_pref,
       lifecycle_stage  = v.lifecycle_stage,
       source_detail    = v.source_detail,
       tags             = v.tags::jsonb,
       remark           = v.remark,
       profile_filled_at = now() - (v.filled_days || ' days')::interval,
       profile_updated_by = (SELECT id FROM icap_user WHERE username = v.editor)
  FROM (VALUES
    ('Nordic Display AB','商超终端/商店展示器材','51-200',1998,'10m-50m','斯德哥尔摩','Hjälmgatan 12, 116 20 Stockholm, Sweden','商超展示柜、POP 陈列架、亚克力灯箱','["SE","NO","DK","FI"]','{"linkedin":"https://www.linkedin.com/company/nordic-display"}','quarterly','tt','fob','repeat','Global Sources 2024 春季展会 瑞典买家','["战略客户","北欧","连锁商超"]','已下 3 张返单，年度框架价待谈','3','ailing'),
    ('BrightSign Retail LLC','标识/广告器材','11-50',2007,'1m-10m','纽约','128 W 29th St, New York, NY 10001, USA','发光标识、灯箱型材、数码喷绘耗材','["US","CA","MX"]','{"linkedin":"https://www.linkedin.com/company/brightsign-retail","facebook":"https://www.facebook.com/brightsign"}','monthly','tt','fob','first_order','阿里国际站 美国询盘','["高潜","北美"]','首单待确认付款方式，倾向 30% 定金','5','liushi'),
    ('Emirates Fixtures FZE','贸易/建材五金','11-50',2012,'1m-10m','迪拜','JAFZA View 18, Jebel Ali, Dubai, UAE','货架、五金配件、展台结构件','["AE","SA","QA","KW"]','{"linkedin":"https://www.linkedin.com/company/emirates-fixtures"}','project','lc','cfr','contacted','阿里国际站 中东经销商','["中转贸易","中东"]','背调待确认（同名 PEP 待人工核实），确认可开发后再评信用证融资成本','8','zhengshiyi'),
    ('Pacific Showcase Pty Ltd','零售陈列/展示器材','1-10',2015,'500k-1m','悉尼','5 Belgrave Cres, Alexandria NSW 2015, Australia','化妆品陈列架、亚克力展示盒','["AU","NZ"]','{}','semiannual','tt','fob','contacted','MIC 中国制造网 澳洲买家','["小批量","样品单"]','背调待确认，通过后再安排寄样与测试','12','mashier'),
    ('Maple Retail Group Inc','零售/连锁便利店','51-200',2003,'10m-50m','多伦多','300 Argentia Rd, Mississauga, ON L5N, Canada','收银台背柜、冷藏陈列柜','["CA","US"]','{"linkedin":"https://www.linkedin.com/company/maple-retail-group"}','annual','tt','dap','contacted','官网表单 加拿大访客','["大客户","待开发"]','仅在比价阶段，需长期培育','14','liushi'),
    ('Hansa Ladenbau GmbH','商店装修/展陈工程','201-500',1978,'gt50m','汉堡','Beim Schlump 85, 20144 Hamburg, Germany','固定家具、金属货架、模块化展台','["DE","AT","CH","NL","PL"]','{"linkedin":"https://www.linkedin.com/company/hansa-ladenbau"}','project','oa','fob','repeat','Global Sources 德国老客户','["战略客户","工程商","赊销"]','年度项目制采购，账期 60 天需评审','6','ailing'),
    ('Siam Display Co Ltd','贸易/包装耗材','1-10',2018,'100k-500k','曼谷','99 Rama IV Rd, Klongton, Bangkok 10110, Thailand','促销台、纸货架、包装耗材','["TH","VN","MY"]','{}','spot','tt','exw','dormant','WhatsApp 自主询价','["沉睡","待激活"]','90 天未联系，建议节日问候激活','30','zhengshiyi'),
    ('Iberia Expositores SL','展陈器材/代理分销','11-50',2005,'1m-10m','马德里','C. de Alcalá 213, 28028 Madrid, Spain','展台桁架、背景板、便携展具','["ES","PT","FR"]','{"linkedin":"https://www.linkedin.com/company/iberia-expositores"}','quarterly','dp','cfr','contacted','邮件开发信 西班牙回复','["分销","西语市场"]','西语沟通更顺畅，可安排线上验厂','16','liushi'),
    ('Delta Merchandising SA','零售营销/陈列服务','11-50',2010,'1m-10m','圣保罗','R. Fidalga 518, Vila Madalena, São Paulo, Brazil','零售陈列道具、促销物料','["BR","CL","AR","CO"]','{"instagram":"https://www.instagram.com/deltamerch"}','project','tt','fob','contacted','阿里国际站 巴西买家','["拉美","汇率敏感"]','报价时需含海运保险并关注汇率波动（上级背调判定中）','9','zhengshiyi'),
    ('Zenith Retail Solutions','零售咨询/供应链服务','51-200',1996,'10m-50m','伦敦','10 City Rd, London EC3Y 1HU, UK','智能货架、电子价签、门店照明','["GB","IE","AU"]','{"linkedin":"https://www.linkedin.com/company/zenith-retail-solutions"}','semiannual','tt','ddp','sampled','人工录入（老客户转介绍）','["重点跟进","智能陈列"]','关注电子价签兼容性，需技术对接','10','mashier'),
    ('Sahara Trade Ventures','综合贸易','1-10',2020,'lt100k','开罗','45 Tahrir St, Downtown, Cairo, Egypt','五金、灯具、日用杂货','["EG","MA","NG"]','{}','spot','wu','fob','lead','LinkedIn 开发 新注册线索','["线索","小额"]','信用分偏低，建议全款后发货','2','mashier'),
    ('Kiwi Store Fixings Ltd','五金/货架安装服务','1-10',2016,'500k-1m','奥克兰','35 Poseidon Ave, Northcote, Auckland 0628, New Zealand','货架支架、墙面收纳、安装五金','["NZ","AU"]','{}','annual','tt','cif','lost','展会名片（线下卡片录入）','["小额","年度采购"]','本单已丢：每年 3 月集中下单一次，下一轮可重新跟进','20','zhengshiyi'),
    ('Alpine Aussteller AG','展陈器材/租赁服务','11-50',1992,'1m-10m','苏黎世','Thurgauerstrasse 40, 8050 Zürich, Switzerland','模块化展台、展具租赁、桁架系统','["CH","DE","AT","FR","IT"]','{"linkedin":"https://www.linkedin.com/company/alpine-aussteller"}','project','lc','dap','first_order','官网表单 瑞士专业买家','["高要求","认证"]','要求提供 EN 1729 认证文件','7','ailing'),
    ('Sakura Display K.K.','零售设备/门店内装','201-500',1985,'gt50m','东京','3-1-2 Nihonbashi, Chuo-ku, Tokyo 103-0027, Japan','精品店陈列柜、冷藏柜、门店内装道具','["JP","KR","TW"]','{"linkedin":"https://www.linkedin.com/company/sakura-display"}','quarterly','tt','fob','repeat','飞书转发（日本代理介绍）','["战略客户","品质严苛"]','对工艺公差要求高，需专人对接','4','liushi')
  ) AS v(company_name,industry,employee_scale,founded_year,annual_revenue,city,address,main_products,target_markets,social_links,purchase_cycle,payment_terms,incoterm_pref,lifecycle_stage,source_detail,tags,remark,filled_days,editor)
 WHERE c.org_id = 1 AND c.company_name = v.company_name AND c.deleted_at IS NULL;

-- =============================================================================
-- 5. 联系人（customer 子表）
-- =============================================================================
INSERT INTO contact (org_id, customer_id, name, title, decision_role, email, phone, whatsapp, lang, tz, verify_state, consent_state, source_channel)
SELECT 1, c.id, v.name, v.title, v.role, v.email, v.phone, v.wa, v.lang, v.tz,
       jsonb_build_object('email', v.vemail, 'phone', v.vphone), 'granted', v.src
  FROM (VALUES
    ('Nordic Display AB','Anna Lindqvist','Purchasing Manager','economic_buyer','anna.l@nordicdisplay.se','+46 8 123 4567','+46 70 111 2233','en','Europe/Stockholm','verified','verified','email'),
    ('Nordic Display AB','Erik Sandberg','Category Lead','user_buyer','erik.s@nordicdisplay.se','+46 8 765 4321',NULL,'en','Europe/Stockholm','verified','pending','email'),
    ('BrightSign Retail LLC','John Carter','VP Merchandising','economic_buyer','john.carter@brightsign.us','+1 212 555 0142','+1 917 555 0143','en','America/New_York','verified','verified','alibaba'),
    ('Emirates Fixtures FZE','Omar Al-Fahim','General Manager','decision_maker','omar@emiratesfixtures.ae','+971 4 555 0199','+971 50 555 0199','en','Asia/Dubai','pending','granted','alibaba'),
    ('Hansa Ladenbau GmbH','Klaus Weber','Head of Store Design','technical_buyer','k.weber@hansa-ladenbau.de','+49 40 5555 0121',NULL,'de','Europe/Berlin','verified','granted','globalsources'),
    ('Zenith Retail Solutions','Sophie Turner','Buying Director','economic_buyer','soph.tuner@zenithretail.co.uk','+44 20 7946 0958','+44 7700 900123','en','Europe/London','verified','granted','manual'),
    ('Sakura Display K.K.','Tanaka Yuki','Procurement Lead','decision_maker','y.tanaka@sakuradisplay.jp','+81 3 5555 0177',NULL,'ja','Asia/Tokyo','pending','granted','feishu_forward')
  ) AS v(cname,name,title,role,email,phone,wa,lang,tz,vemail,vphone,src)
  JOIN customer c ON c.dedup_key = lower(v.cname || '|' || c.country);

-- =============================================================================
-- 6. 私海/公海归属（ownership）
-- =============================================================================
INSERT INTO ownership (org_id, entity_type, entity_id, owner_person_id, sea, owner_source, protection_start, protection_end, note)
SELECT 1, 'customer', c.id, v.owner, v.sea, v.src,
       CASE WHEN v.sea='private' THEN now() - interval '20 days' ELSE NULL END,
       CASE WHEN v.sea='private' THEN now() + interval '70 days' ELSE NULL END,
       v.note
  FROM (VALUES
    ('Nordic Display AB', 5, 'private','assign','高价值战略客户'),
    ('BrightSign Retail LLC', 13,'private','claim','销售自主领取'),
    ('Emirates Fixtures FZE', 14,'private','assign','按区域分派'),
    ('Sahara Trade Ventures', 15,'public','recycle','超期回收至公海'),
    ('Zenith Retail Solutions', 15,'private','manual','重点跟进'),
    ('Sakura Display K.K.', 13,'private','assign','战略客户')
  ) AS v(cname,owner,sea,src,note)
  JOIN customer c ON c.dedup_key = lower(v.cname || '|' || c.country);

-- =============================================================================
-- 6.5 采集台账原始件（M2-02）
--     与 §7 询盘按 (channel, external_ref) 建链（inquiry.raw_id），使台账「三道关结果」
--     列能出「已入有效询盘 / 待人工复核 / 废单」；另置 3 条未过三关（unprocessed）行。
--     inquiry_raw 为仅追加表（INSERT 后不可 UPDATE），因此③查重归并行单独放在 §7.5 插入。
--     raw_body 为客户原文（中文仅用于系统字段）。
-- =============================================================================
INSERT INTO inquiry_raw (org_id, source_id, channel, external_ref, raw_subject, raw_body, attachments, lang, received_at, fetched_at, triage_filter, triage_extract, triage_dedup, confidence, trace_id, ingested_at)
SELECT 1,
       (SELECT s.id FROM collection_source s WHERE s.channel_type = v.channel ORDER BY s.id LIMIT 1),
       v.channel, v.ext, v.subject, v.body, v.attach::jsonb, v.lang,
       now() - (v.days_ago || ' days')::interval,
       now() - (v.days_ago || ' days')::interval + interval '25 minutes',
       v.f_concl::jsonb, v.x_concl::jsonb, v.d_concl::jsonb, v.conf,
       md5('icap-demo-' || v.ext),
       now() - (v.days_ago || ' days')::interval + interval '31 minutes'
  FROM (VALUES
  ('email','DEMO-4001','RFQ: 30ml glass cosmetic bottles - 5000 pcs',
   'Dear Sales Team, we are sourcing 30ml high-white glass cosmetic bottles with aluminum overcap. Quantity 5000 pcs, target price USD 0.65 per pc FOB Shenzhen, destination Malmo, Sweden. Silk printing in 2 colors on the body. Please advise MOQ, lead time and sample cost. Best regards, Anna Lindqvist, Purchasing Manager, Nordic Display AB.',
   '[]','en',1,0.92,
   '{"valid":true,"category":"valid_inquiry","reason":"要素齐全：品名/数量/目标价/目的国","confidence":0.92}',
   '{"product":"玻璃化妆品瓶 30ml","category":"化妆品瓶","material":"玻璃","qty":5000,"target_price_usd":0.65,"destination":"SE","missingCritical":false}',
   '{"decision":"new","similarity":0.11}'),
  ('alibaba','DEMO-4002','Inquiry from Alibaba: 10ml amber glass essential oil bottle',
   'Hi, we open 12 new retail stores in the US next year and need 10ml amber glass essential oil dropper bottles. Estimated 2000 pcs for the first batch, target USD 0.42. Could you send the spec sheet and FBA-ready packing options? John Carter, BrightSign Retail LLC.',
   '[]','en',3,0.88,
   '{"valid":true,"category":"valid_inquiry","reason":"连锁新店项目，量价清晰","confidence":0.88}',
   '{"product":"玻璃精油瓶 10ml","category":"精油瓶","material":"玻璃","qty":2000,"target_price_usd":0.42,"destination":"US","missingCritical":false}',
   '{"decision":"new","similarity":0.14}'),
  ('alibaba','DEMO-4003','500ml PET shampoo bottle with flip top',
   'We would like to restock 500ml clear PET shampoo bottles, 8000 pcs, with black flip-top caps. Destination Dubai, UAE. Please confirm lead time and whether your factory can do shrink sleeve labeling.',
   '[]','en',5,0.81,
   '{"valid":true,"category":"valid_inquiry","reason":"补单需求，数量与目的国明确","confidence":0.81}',
   '{"product":"塑料洗发水瓶 500ml","category":"洗发水瓶","material":"塑料","qty":8000,"target_price_usd":0.58,"destination":"AE","missingCritical":false}',
   '{"decision":"new","similarity":0.09}'),
  ('mic','DEMO-4004','100ml plastic airless bottle - AU buyer',
   'Looking for 100ml plastic airless bottles for a cosmetics private label project, around 3000 pcs, target USD 0.90, delivered to Sydney Australia. Do you offer matching cartons and custom color?','[]','en',8,0.76,
   '{"valid":true,"category":"valid_inquiry","reason":"新项目，要素基本齐全","confidence":0.76}',
   '{"product":"塑料无气瓶 100ml","category":"无气瓶","material":"塑料","qty":3000,"target_price_usd":0.9,"destination":"AU","missingCritical":false}',
   '{"decision":"new","similarity":0.12}'),
  ('website','DEMO-4005','Web form: 15ml serum / lotion glass bottle',
   'Name: Claire Dubois. Company: Maple Retail Group Inc. Country: Canada. Message: Please quote 15ml glass serum and lotion bottles, 1500 pcs, with dropper cap. We need samples before the holiday season.','[]','en',12,0.70,
   '{"valid":true,"category":"valid_inquiry","reason":"官网表单，联系人与数量完整","confidence":0.70}',
   '{"product":"玻璃血清-乳液瓶 15ml","category":"血清-乳液瓶","material":"玻璃","qty":1500,"target_price_usd":0.36,"destination":"CA","missingCritical":false}',
   '{"decision":"new","similarity":0.08}'),
  ('globalsources','DEMO-4006','150ml foam pet bottle for retail chain fit-out',
   'We are renovating 40 stores across Germany and need 150ml foam pet bottles, 6000 pcs, target USD 0.72 CIF Hamburg. Compliance documents and material safety data are required before PO.','["门店改造清单.pdf"]','en',15,0.90,
   '{"valid":true,"category":"valid_inquiry","reason":"连锁改造大单，量价与合规要求完整","confidence":0.90}',
   '{"product":"塑料泡沫瓶 150ml","category":"泡沫瓶","material":"塑料","qty":6000,"target_price_usd":0.72,"destination":"DE","missingCritical":false}',
   '{"decision":"new","similarity":0.10}'),
  ('whatsapp','DEMO-4007','50ml glass perfume bottle 2500pcs',
   'Hello, do you have 50ml glass perfume bottles with metal cap? We need about 2500 pcs for Bangkok, target price 0.85 USD. Please send pictures.','["瓶型参考图.jpg"]','en',20,0.65,
   '{"valid":true,"category":"valid_inquiry","reason":"渠道信息单薄但要素可拼","confidence":0.65}',
   '{"product":"玻璃香水瓶 50ml","category":"香水瓶","material":"玻璃","qty":2500,"target_price_usd":0.85,"destination":"TH","missingCritical":false}',
   '{"decision":"new","similarity":0.13}'),
  ('manual','DEMO-4008','手动录入：50ml 玻璃化妆品瓶 9000 支（英国 Zenith 重点客户）',
   '销售手工录入：客户 Sophie Turner 于伦敦展会面谈，确认 50ml 玻璃化妆品瓶需求 1200 支，目标价 0.78 美元 DDP，要求 4 月首批到货。名片与面谈纪要已归档。','["名片_Zenith.jpg"]','zh',28,0.86,
   '{"valid":true,"category":"valid_inquiry","reason":"人工录入，面谈已确认需求","confidence":0.86}',
   '{"product":"玻璃化妆品瓶 50ml","category":"化妆品瓶","material":"玻璃","qty":1200,"target_price_usd":0.78,"destination":"UK","missingCritical":false}',
   '{"decision":"new","similarity":0.05}'),
  ('email','DEMO-4009','4000pcs plastic cream jars restock',
   'Dear Sir/Madam, we need to restock 4000 pcs of plastic cream jars (other bottle series), target USD 0.55, shipped to Madrid Spain. Same spec as last order. Please confirm stock and production slot.','[]','en',4,0.72,
   '{"valid":true,"category":"valid_inquiry","reason":"老客户复购，规格沿用","confidence":0.72}',
   '{"product":"塑料其他瓶（膏霜罐）","category":"其他瓶","material":"塑料","qty":4000,"target_price_usd":0.55,"destination":"ES","missingCritical":false}',
   '{"decision":"new","similarity":0.16}'),
  ('alibaba','DEMO-4010','20ml glass essential oil bottle with dropper',
   'Hi, looking for 20ml green glass essential oil bottles with glass dropper, about 2200 pcs for Sao Paulo Brazil. Sample first, then monthly orders. What is your best price?','[]','en',2,0.60,
   '{"valid":true,"category":"valid_inquiry","reason":"有量有目的国，价格待确认","confidence":0.60}',
   '{"product":"玻璃精油瓶 20ml","category":"精油瓶","material":"玻璃","qty":2200,"destination":"BR","missingCritical":false}',
   '{"decision":"new","similarity":0.18}'),
  ('linkedin','DEMO-4012','bottles price?',
   'hi, please send me your bottle price list, thanks','[]','en',0,0.30,
   '{"valid":false,"category":"low_confidence","reason":"要素缺失（无品名/数量/目的国），置信度过低","confidence":0.30}',
   '{"product":"unclear","category":"其他瓶","qty":0,"destination":"EG","missingCritical":true}',
   '{"decision":"new","similarity":0.07}'),
  ('card','DEMO-4013','Exhibition card - shampoo bottle 300ml',
   'Card scan from Guangzhou exhibition. Notes on back: 300ml shampoo bottle, small qty, price sensitive, follow up later. No email address, phone not reachable.','["名片背面_OCR.jpg"]','en',6,0.35,
   '{"valid":false,"category":"spam_price_fishing","reason":"仅名片无明确采购意向，疑似垃圾/低质","confidence":0.35}',
   '{"product":"塑料洗发水瓶 300ml","category":"洗发水瓶","material":"塑料","qty":800,"destination":"NZ","missingCritical":false}',
   '{"decision":"new","similarity":0.06}'),
  ('website','DEMO-4014','Web form: 30ml glass serum bottle 1800 pcs',
   'Name: Marco Keller. Company: Alpine Aussteller AG. Country: Switzerland. Message: Please quote 30ml glass serum bottles, 1800 pcs, EXW, with treatment report. New project launch in March.','[]','de',10,0.79,
   '{"valid":true,"category":"valid_inquiry","reason":"官网表单，新项目与量价完整","confidence":0.79}',
   '{"product":"玻璃血清-乳液瓶 30ml","category":"血清-乳液瓶","material":"玻璃","qty":1800,"target_price_usd":0.52,"destination":"CH","missingCritical":false}',
   '{"decision":"new","similarity":0.15}'),
  ('feishu_forward','DEMO-4015','飞书转发：100ml 玻璃化妆品瓶 9000 支（日本 Sakura Display）',
   '飞书群内转发客户邮件：要求 100ml 玻璃化妆品瓶 9000 支，目标价 0.68 美元，目的东京，需附印刷工艺样板与出口报关资料。','[{"name":"邮件原件.pdf","type":"application/pdf","size_kb":312}]','zh',14,0.87,
   '{"valid":true,"category":"valid_inquiry","reason":"战略客户，数量与目的国明确","confidence":0.87}',
   '{"product":"玻璃化妆品瓶 100ml","category":"化妆品瓶","material":"玻璃","qty":9000,"target_price_usd":0.68,"destination":"JP","missingCritical":false}',
   '{"decision":"new","similarity":0.10}'),
  ('globalsources','DEMO-4016','100ml crystal glass perfume bottle 3500 pcs',
   'For a new fragrance launch in Germany we need 3500 pcs of 100ml crystal glass perfume bottles, target USD 1.10, with gold-plated cap and box. Please quote tooling cost separately.','["渲染图_perfume.png"]','en',22,0.89,
   '{"valid":true,"category":"valid_inquiry","reason":"新项目高端瓶型，量价完整","confidence":0.89}',
   '{"product":"玻璃香水瓶 100ml","category":"香水瓶","material":"玻璃","qty":3500,"target_price_usd":1.1,"destination":"DE","missingCritical":false}',
   '{"decision":"new","similarity":0.12}'),
  ('alibaba','DEMO-4017','50ml plastic airless bottle 5000 pcs restock',
   'Repeat order enquiry: 5000 pcs 50ml plastic airless bottles, target USD 0.75, to Los Angeles. Previous batch received in March. Please confirm the same pump supplier.','[]','en',7,0.85,
   '{"valid":true,"category":"valid_inquiry","reason":"老客户复购，历史订单可比对","confidence":0.85}',
   '{"product":"塑料无气瓶 50ml","category":"无气瓶","material":"塑料","qty":5000,"target_price_usd":0.75,"destination":"US","missingCritical":false}',
   '{"decision":"new","similarity":0.22}'),
  -- 以下 3 条无对应询盘：未过三关（刚入库待处理），台账应显示「未过三关」
  ('email','DEMO-4020','Quote request: 250ml amber PET bottle 12000 pcs',
   'We are evaluating a new supplier for 250ml amber PET bottles, 12000 pcs, to Rotterdam. Please send your best FOB price and certification package.','[]','en',0,NULL,NULL,NULL,NULL),
  ('alibaba','DEMO-4021','New inquiry - 120ml cosmetic lotion bottle',
   'Hi, do you produce 120ml cosmetic lotion bottles in white glass? Please advise MOQ for the Mexican market.','[]','en',0,NULL,NULL,NULL,NULL),
  ('instagram','DEMO-4022','hi do you have bottles',
   'hi do you have bottles','[]','en',0,NULL,NULL,NULL,NULL),
  -- 以下 3 条为 M2-01 审核方式示范样本（主题必填）：2 条「转人工·待审核判断」+ 1 条「AI 未落到人·待分派」
  ('website','DEMO-4030','Web form: 200ml PET bottle - 品类与用途不明（AI 无法判断）',
   'Name: Lukas Weber. Company: Rhein Haushalt GmbH. Country: Germany. Message: Please send price for 200ml PET bottles, we are not sure about the cap type yet.','[]','en',1,0.42,
   '{"valid":true,"category":"low_confidence","reason":"有品名但无数量 / 目标价 / 用途，AI 无法判断有效性","confidence":0.42}',
   '{"product":"塑料其他瓶 200ml","category":"其他瓶","material":"塑料","qty":0,"destination":"DE","missingCritical":true}',
   '{"decision":"new","similarity":0.05}'),
  ('whatsapp','DEMO-4031','WhatsApp: 玻璃瓶询价（无数量与目的国，AI 无法判断）',
   'Hi, do you make glass bottles? We are interested, please send catalogue.','[]','en',2,0.38,
   '{"valid":true,"category":"low_confidence","reason":"仅询目录，无数量 / 目的国，AI 无法判断","confidence":0.38}',
   '{"product":"玻璃其他瓶","category":"其他瓶","material":"玻璃","qty":0,"destination":"","missingCritical":true}',
   '{"decision":"new","similarity":0.04}'),
  ('email','DEMO-4032','RFQ: 120ml plastic lotion bottle 6000 pcs - 新买家（待分派）',
   'Dear team, we need 120ml plastic lotion bottles, 6000 pcs, target USD 0.48, to Lagos Nigeria. New buyer, no previous orders.','[]','en',1,0.83,
   '{"valid":true,"category":"valid_inquiry","reason":"量价与目的国齐全","confidence":0.83}',
   '{"product":"塑料其他瓶（乳液瓶）120ml","category":"其他瓶","material":"塑料","qty":6000,"target_price_usd":0.48,"destination":"NG","missingCritical":false}',
   '{"decision":"new","similarity":0.06}')
  ) AS v(channel, ext, subject, body, attach, lang, days_ago, conf, f_concl, x_concl, d_concl);

-- =============================================================================
-- 7. 询盘（M2 ledger / list，覆盖 S1-S8 + lost）
-- =============================================================================
INSERT INTO inquiry (org_id, customer_id, channel, external_ref, elements, purchase_stage, score, level, triage, confidence, funnel_stage, stage_entered_at, owner_person_id, sla_due_at, source, status, raw_id, created_at)
SELECT 1,
       NULL, -- customer_id 由下方 6.1 依 external_ref 统一回填
       v.channel, v.ext, v.elements::jsonb, v.pstage, v.score, v.level, v.triage::jsonb, v.conf,
       v.stage, now() - (v.days_ago || ' days')::interval, v.owner,
       now() + (v.sla_days || ' hours')::interval, v.src, v.status,
       -- 原始件留痕建链：台账列表「三道关结果」与详情均依赖 inquiry.raw_id
       (SELECT r.id FROM inquiry_raw r WHERE r.channel = v.channel AND r.external_ref = v.ext),
       -- M4-02 询盘入库趋势铺开：created_at 依阶段深度回推到 stage_entered_at 之前（入库→推进时间链自洽），
       -- 使询盘入库趋势图有跨周真实时间轴；深度越深入库越早，最远 ≈43 天前，仍落在 90 天窗口内。
       now() - (v.days_ago || ' days')::interval
           - (((array_position(ARRAY['S1','S2','S3','S4','S5','S6','S7','S8','lost'], v.stage) - 1) * 2 + 1) || ' days')::interval
  FROM (VALUES
    ('Nordic Display AB','email','DEMO-4001','{"product":"玻璃化妆品瓶 30ml","category":"化妆品瓶","material":"玻璃","qty":5000,"target_price_usd":0.65,"destination":"SE"}','sampling',88,'A','{"valid":true,"reason":"明确量价"}',0.92,'S1',1,5,4,'collection','active'),
    ('BrightSign Retail LLC','alibaba','DEMO-4002','{"product":"玻璃精油瓶 10ml","category":"精油瓶","material":"玻璃","qty":2000,"target_price_usd":0.42,"destination":"US"}','new_project',80,'A','{"valid":true,"reason":"新门店项目"}',0.88,'S2',3,13,2,'collection','active'),
    ('Emirates Fixtures FZE','alibaba','DEMO-4003','{"product":"塑料洗发水瓶 500ml","category":"洗发水瓶","material":"塑料","qty":8000,"target_price_usd":0.58,"destination":"AE"}','restock',72,'B','{"valid":true}',0.81,'S3',5,14,2,'collection','active'),
    ('Pacific Showcase Pty Ltd','mic','DEMO-4004','{"product":"塑料无气瓶 100ml","category":"无气瓶","material":"塑料","qty":3000,"target_price_usd":0.9,"destination":"AU"}','new_project',66,'B','{"valid":true}',0.76,'S4',8,15,1,'collection','active'),
    ('Maple Retail Group Inc','website','DEMO-4005','{"product":"玻璃血清-乳液瓶 15ml","category":"血清-乳液瓶","material":"玻璃","qty":1500,"target_price_usd":0.36,"destination":"CA"}','sampling',60,'C','{"valid":true}',0.7,'S5',12,13,1,'website','active'),
    ('Hansa Ladenbau GmbH','globalsources','DEMO-4006','{"product":"塑料泡沫瓶 150ml","category":"泡沫瓶","material":"塑料","qty":6000,"target_price_usd":0.72,"destination":"DE"}','new_project',85,'A','{"valid":true,"reason":"连锁改造"}',0.9,'S6',15,5,-2,'collection','active'),
    ('Siam Display Co Ltd','whatsapp','DEMO-4007','{"product":"玻璃香水瓶 50ml","category":"香水瓶","material":"玻璃","qty":2500,"target_price_usd":0.85,"destination":"TH"}','restock',58,'C','{"valid":true}',0.65,'S7',20,14,-6,'collection','active'),
    ('Zenith Retail Solutions','manual','DEMO-4008','{"product":"玻璃化妆品瓶 50ml","category":"化妆品瓶","material":"玻璃","qty":1200,"target_price_usd":0.78,"destination":"UK"}','new_project',78,'A','{"valid":true}',0.86,'S8',28,15,-10,'manual','active'),
    ('Iberia Expositores SL','email','DEMO-4009','{"product":"塑料其他瓶（膏霜罐）","category":"其他瓶","material":"塑料","qty":4000,"target_price_usd":0.55,"destination":"ES"}','restock',64,'B','{"valid":true}',0.72,'S3',4,13,3,'collection','active'),
    ('Delta Merchandising SA','alibaba','DEMO-4010','{"product":"玻璃精油瓶 20ml","category":"精油瓶","material":"玻璃","qty":2200,"target_price_usd":0.48,"destination":"BR"}','sampling',55,'C','{"valid":true}',0.6,'S2',2,14,4,'collection','active'),
    ('Sahara Trade Ventures','linkedin','DEMO-4012','{"product":"unclear","category":"其他瓶","qty":0,"destination":"EG"}','browsing',28,'D','{"valid":false,"reason":"要素缺失,低置信"}',0.3,'S1',0,15,6,'collection','review'),
    ('Kiwi Store Fixings Ltd','card','DEMO-4013','{"product":"塑料洗发水瓶 300ml","category":"洗发水瓶","material":"塑料","qty":800,"destination":"NZ"}','restock',40,'D','{"valid":false,"reason":"疑似垃圾/低质"}',0.35,'lost',6,14,-1,'collection','rejected'),
    ('Alpine Aussteller AG','website','DEMO-4014','{"product":"玻璃血清-乳液瓶 30ml","category":"血清-乳液瓶","material":"玻璃","qty":1800,"target_price_usd":0.52,"destination":"CH"}','new_project',70,'B','{"valid":true}',0.79,'S5',10,14,1,'website','active'),
    ('Sakura Display K.K.','feishu_forward','DEMO-4015','{"product":"玻璃化妆品瓶 100ml","category":"化妆品瓶","material":"玻璃","qty":9000,"target_price_usd":0.68,"destination":"JP"}','restock',82,'A','{"valid":true}',0.87,'S6',14,5,-3,'feishu_forward','active'),
    ('Hansa Ladenbau GmbH','globalsources','DEMO-4016','{"product":"玻璃香水瓶 100ml","category":"香水瓶","material":"玻璃","qty":3500,"target_price_usd":1.1,"destination":"DE"}','new_project',84,'A','{"valid":true}',0.89,'S7',22,13,-8,'collection','active'),
    ('BrightSign Retail LLC','alibaba','DEMO-4017','{"product":"塑料无气瓶 50ml","category":"无气瓶","material":"塑料","qty":5000,"target_price_usd":0.75,"destination":"US"}','restock',81,'A','{"valid":true}',0.85,'S4',7,13,1,'collection','active'),
    -- 转人工·待审核判断（status=review，未分派）；留痕见 §6.3，队列见 §13.2
    ('Rhein Haushalt GmbH','website','DEMO-4030','{"product":"塑料其他瓶 200ml","category":"其他瓶","material":"塑料","qty":0,"destination":"DE"}','browsing',35,'D','{"valid":true,"reason":"AI 无法判断，转人工"}',0.42,'S1',1,NULL,6,'website','review'),
    ('Unknown Buyer','whatsapp','DEMO-4031','{"product":"玻璃其他瓶","category":"其他瓶","material":"玻璃","qty":0,"destination":""}','browsing',30,'D','{"valid":true,"reason":"AI 无法判断，转人工"}',0.38,'S1',2,NULL,6,'collection','review'),
    -- AI 未落到人·待分派（status=active、未分派、公海），M2-01「分派」按钮可操作；归属见 §6.4
    ('Lagos Home Care Ltd','email','DEMO-4032','{"product":"塑料其他瓶（乳液瓶）120ml","category":"其他瓶","material":"塑料","qty":6000,"target_price_usd":0.48,"destination":"NG"}','new_project',74,'B','{"valid":true}',0.83,'S1',1,NULL,4,'collection','active')
  ) AS v(cname,channel,ext,elements,pstage,score,level,triage,conf,stage,days_ago,owner,sla_days,src,status);

-- 6.1 修正：以稳定的 external_ref 关联真实 customer_id（VALUES 内子查询不可靠，统一回填）
UPDATE inquiry i
   SET customer_id = c.id
  FROM (VALUES
    ('DEMO-4001','Nordic Display AB'),('DEMO-4002','BrightSign Retail LLC'),('DEMO-4003','Emirates Fixtures FZE'),
    ('DEMO-4004','Pacific Showcase Pty Ltd'),('DEMO-4005','Maple Retail Group Inc'),('DEMO-4006','Hansa Ladenbau GmbH'),
    ('DEMO-4007','Siam Display Co Ltd'),('DEMO-4008','Zenith Retail Solutions'),('DEMO-4009','Iberia Expositores SL'),
    ('DEMO-4010','Delta Merchandising SA'),('DEMO-4012','Sahara Trade Ventures'),('DEMO-4013','Kiwi Store Fixings Ltd'),
    ('DEMO-4014','Alpine Aussteller AG'),('DEMO-4015','Sakura Display K.K.'),('DEMO-4016','Hansa Ladenbau GmbH'),
    ('DEMO-4017','BrightSign Retail LLC')
  ) AS m(ext, cname)
  JOIN customer c ON c.dedup_key = lower(m.cname || '|' || c.country)
 WHERE i.external_ref = m.ext;

-- =============================================================================
-- 6.2 审核人 / 分派人样本（M2-01 有效询盘列表需同时看到 AI 与人工两种取值）
--     改判留痕权威落点 = inquiry.triage.adjudication（与 POST /triplegate/raw/:id/adjudicate 同口径）；
--     人工归属的执行者 = ownership.actor_user_id（migration 0029，NULL 即智能体/系统作业）。
--     市场部唯一账号 ailing（艾琳）作示范操作人。幂等：已有值不覆盖。
-- =============================================================================
UPDATE inquiry
   SET triage = triage || jsonb_build_object('adjudication', jsonb_build_object(
         'from', 'review',
         'to', 'active',
         'reason', '人工复核：正文含明确采购量与目的国（BR），①过滤误判为低置信，予以放行',
         'actorUserId', (SELECT id FROM icap_user WHERE username='ailing'),
         'at', to_char(now() - interval '2 days', 'YYYY-MM-DD"T"HH24:MI:SS.000"Z"'),
         'traceId', md5('icap-demo-adjudicate-DEMO-4010')))
 WHERE org_id=1 AND external_ref='DEMO-4010' AND status='active' AND NOT (triage ? 'adjudication');

UPDATE ownership o
   SET actor_user_id = u.id
  FROM icap_user u
 WHERE u.username='ailing' AND o.org_id=1 AND o.owner_source='manual' AND o.actor_user_id IS NULL;

-- =============================================================================
-- 6.3 转人工留痕样本（M2 审核方式三态：AI → 转人工·待审核判断 → 改判）
--     转人工不算改判：只写 inquiry.triage.manualTransfer（发起人 + 时间 + 原因），
--     队列项另记 submitted_by_user_id（§13.2）；列表「处理人」列显示「待人工判断（转自 XX）」。
-- =============================================================================
UPDATE inquiry
   SET triage = triage || jsonb_build_object('manualTransfer', jsonb_build_object(
         'to', 'review',
         'from', 'active',
         'reason', 'AI 无法判断（无数量 / 目标价 / 目的国），转人工待审核判断',
         'actorUserId', (SELECT id FROM icap_user WHERE username='ailing'),
         'at', to_char(now() - interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS.000"Z"'),
         'traceId', md5('icap-demo-transfer-DEMO-4030')))
 WHERE org_id=1 AND external_ref='DEMO-4030' AND status='review' AND NOT (triage ? 'manualTransfer');

UPDATE inquiry
   SET triage = triage || jsonb_build_object('manualTransfer', jsonb_build_object(
         'to', 'review',
         'from', 'active',
         'reason', '仅询目录、要素缺失，AI 无法判断，转人工待审核判断',
         'actorUserId', (SELECT id FROM icap_user WHERE username='ailing'),
         'at', to_char(now() - interval '2 days', 'YYYY-MM-DD"T"HH24:MI:SS.000"Z"'),
         'traceId', md5('icap-demo-transfer-DEMO-4031')))
 WHERE org_id=1 AND external_ref='DEMO-4031' AND status='review' AND NOT (triage ? 'manualTransfer');

-- =============================================================================
-- 6.4 待分派样本的公海归属（AI 无可用候选人 → 入公海）
--     有了公海归属记录，自动分派补漏作业不会再动它，M2-01「分派」按钮保持可操作。
-- =============================================================================
INSERT INTO ownership (org_id, entity_type, entity_id, owner_person_id, sea, owner_source, note)
SELECT 1, 'inquiry', i.id, NULL, 'public', 'recycle', 'AI 无可用候选人（该区域无启用画像），入公海待人工分派'
  FROM inquiry i
 WHERE i.org_id=1 AND i.external_ref='DEMO-4032' AND i.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM ownership o WHERE o.org_id=1 AND o.entity_type='inquiry' AND o.entity_id=i.id AND o.deleted_at IS NULL);

-- =============================================================================
-- 7.5 ③查重归并的原始件（仅追加表，INSERT 时即写入 merged_into_inquiry_id）
--     台账不另建询盘，因此「三道关结果」为未过三关，但归并到的询盘 ID 可见。
-- =============================================================================
INSERT INTO inquiry_raw (org_id, source_id, channel, external_ref, raw_subject, raw_body, attachments, lang, received_at, fetched_at, triage_filter, triage_extract, triage_dedup, confidence, merged_into_inquiry_id, trace_id, ingested_at)
SELECT 1,
       (SELECT s.id FROM collection_source s WHERE s.channel_type = 'alibaba' ORDER BY s.id LIMIT 1),
       'alibaba', 'DEMO-4002-DUP',
       '[疑似重复] 10ml amber glass essential oil bottle (same buyer)',
       'Second message from the same buyer one day later with identical product and quantity, only the signature differs. Dedup gate recommends merging into DEMO-4002.',
       '[]', 'en',
       now() - interval '3 days', now() - interval '3 days' + interval '25 minutes',
       '{"valid":true,"category":"valid_inquiry","reason":"与 DEMO-4002 同要素","confidence":0.90}'::jsonb,
       '{"product":"玻璃精油瓶 10ml","category":"精油瓶","material":"玻璃","qty":2000,"destination":"US","missingCritical":false}'::jsonb,
       '{"decision":"merge","target_external_ref":"DEMO-4002","similarity":0.93}'::jsonb,
       0.90,
       (SELECT i.id FROM inquiry i WHERE i.external_ref = 'DEMO-4002'),
       md5('icap-demo-DEMO-4002-DUP'), now() - interval '3 days' + interval '31 minutes';

-- 7.6 S5 线索跟进的跟进环节投影（首响 / 二次跟进 / 三次跟进；与 §8.5 末条事件的 to_sub_stage 一致）
--     S5-2 二次跟进：首响已发出；S5-3 三次跟进：二次跟进已发出。事件链见 §8.2 / §8.5。
UPDATE inquiry SET funnel_sub_stage = 'S5-2'
 WHERE org_id=1 AND deleted_at IS NULL AND external_ref='DEMO-4005' AND funnel_stage='S5';
UPDATE inquiry SET funnel_sub_stage = 'S5-3'
 WHERE org_id=1 AND deleted_at IS NULL AND external_ref='DEMO-4014' AND funnel_stage='S5';

-- =============================================================================
-- 8. 漏斗事件（analytics 流量/对账 · 询盘行操作「事件时间轴」）
--    由 inquiry.funnel_stage 反推完整推进链，保证时间轴与只读投影、mv_funnel_stage 一致，
--    覆盖全部 16 条询盘（原种子仅 9 条有事件，导致多个询盘时间轴为空）。
-- =============================================================================
-- 8.1 入库事件（S1 in，全部询盘）。inquiry.created_at 为种子执行时刻，不可用作事件时刻；
--     统一以 stage_entered_at 为锚点回推，保证任一询盘的「最新事件 to_stage = 当前阶段」，
--     否则 /funnel/reconcile 对账会把投影错修回 S1。
INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, event_type, actor_user_id, actor_agent, reason, created_at)
SELECT 1, i.id, NULL, 'S1', CASE WHEN i.source = 'manual' THEN 'manual' ELSE 'auto' END,
       (SELECT u.id FROM icap_user u WHERE u.person_id = i.owner_person_id),
       CASE WHEN i.source = 'manual' THEN NULL ELSE 'triage_agent' END,
       CASE WHEN i.status = 'active' THEN '三道关通过，有效询盘入库（S1）'
            WHEN i.status = 'review'  THEN '低置信入库并转人工复核（S1）'
            ELSE '判为废单，仅留痕不入流程（S1）' END,
       i.stage_entered_at - ((i.num - 1) * 2 + 1) * interval '1 day'
  FROM (SELECT id, source, status, owner_person_id, stage_entered_at,
               CASE WHEN funnel_stage ~ '^S[2-8]$' THEN substring(funnel_stage FROM 2)::int ELSE 1 END AS num
          FROM inquiry WHERE deleted_at IS NULL) i;

-- 8.2 阶段推进链（S2..当前阶段；S8 的末段留给 8.3 以 won 事件表达）
--     进入 S5 线索跟进取首档 S5-1 首响；自 S5 离开（进 S6）时带出该跟进环节。
--     仍停在 S5 的询盘：进入 S5 的事件提前 1 天，留出 §8.5 跟进环节推进事件的时刻。
--     理由文案与「阶段跃迁前置门」同户口径（2026-12）：到达 SN = SN 上一环节已完成 —— 进 S5 需
--     背调已确认 + 首响已发出（凭证见 §11 / §12.1），进 S6 需报价已批准（§9），进 S7 需寄样已登记（§9.5），
--     避免事件链声称「背调放行」而报告仍待确认这类自相矛盾（原种子即此病）。
INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, from_sub_stage, to_sub_stage, event_type, actor_user_id, reason, created_at)
SELECT 1, i.id, 'S' || (g - 1), 'S' || g,
       CASE WHEN g = 6 THEN 'S5-1' ELSE NULL END,
       CASE WHEN g = 5 THEN 'S5-1' ELSE NULL END,
       'move',
       (SELECT u.id FROM icap_user u WHERE u.person_id = i.owner_person_id),
       CASE g WHEN 2 THEN '询盘已采集入库，进入 S2 询盘审核'
              WHEN 3 THEN '三道关审核通过，进入 S3 线索分派'
              WHEN 4 THEN '已分派归属人，进入 S4 背调'
              WHEN 5 THEN '背调确认可开发且首响已发出，进入 S5 商机跟进'
              WHEN 6 THEN '报价单已批准，进入 S6 报价'
              WHEN 7 THEN '寄样已登记并寄出，进入 S7 寄样'
              ELSE '赢单条件达成，进入 S8' END,
       i.stage_entered_at - ((i.num - g) * interval '2 days')
         - (CASE WHEN i.funnel_stage = 'S5' AND g = 5 THEN interval '1 day' ELSE interval '0' END)
  FROM (SELECT id, owner_person_id, stage_entered_at, funnel_stage, substring(funnel_stage FROM 2)::int AS num
          FROM inquiry WHERE funnel_stage ~ '^S[2-8]$' AND deleted_at IS NULL) i
 CROSS JOIN LATERAL generate_series(2, CASE WHEN i.funnel_stage = 'S8' THEN i.num - 1 ELSE i.num END) AS g;

-- 8.3 终局事件（赢单 / 输单）
INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, event_type, actor_user_id, reason, created_at)
SELECT 1, i.id, 'S7', 'S8', 'won',
       (SELECT u.id FROM icap_user u WHERE u.person_id = i.owner_person_id),
       '赢单：首批 1200 支已下单，待上级确认归档', i.stage_entered_at
  FROM inquiry i WHERE i.funnel_stage = 'S8' AND i.deleted_at IS NULL
 UNION ALL
SELECT 1, i.id, 'S1', 'lost', 'lost',
       (SELECT u.id FROM icap_user u WHERE u.person_id = i.owner_person_id),
       '判定为垃圾/低质询盘，输单关闭', i.stage_entered_at
  FROM inquiry i WHERE i.funnel_stage = 'lost' AND i.deleted_at IS NULL;

-- 8.4 人工干预样例（flag / revert / skip / revive / manual）
--     约束：这些行的 to_stage 必须等于该询盘当前 funnel_stage，且不晚于 8.2 链末事件之后的
--     5 天窗口内产生不一致（否则对账会重放修改）。
INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, event_type, actor_user_id, actor_agent, reason, created_at)
SELECT 1, i.id, v.from_s, v.to_s, v.etype,
       (SELECT u.id FROM icap_user u WHERE u.person_id = v.actor), v.agent, v.reason,
       now() - (v.days_ago || ' days')::interval
  FROM (VALUES
    ('DEMO-4012','S2','S1','revert',15,NULL,0,'要素补齐前暂退回 S1，不覆写原事件'),
    ('DEMO-4003','S2','S3','skip',14,'assign_agent',2,'分派与背调并行，跳级直接进 S3'),
    ('DEMO-4009','lost','S3','revive',13,NULL,3,'废单申诉通过，恢复至原阶段继续跟进'),
    ('DEMO-4006','S5','S6','manual',5,NULL,4,'人工补录：商务谈判确认后进入报价阶段'),
    ('DEMO-4015','S6','S6','flag',13,NULL,1,'重点客户标记，提醒优先响应')
  ) AS v(ext, from_s, to_s, etype, actor, agent, days_ago, reason)
  JOIN inquiry i ON i.external_ref = v.ext;

-- 8.5 S5 线索跟进内的跟进环节推进（只允许相邻推进：首响 → 二次跟进 → 三次跟进）
--     末条事件的 to_sub_stage 必须等于 inquiry.funnel_sub_stage（§7.6），否则对账会把投影改回去。
INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, from_sub_stage, to_sub_stage, event_type, actor_user_id, reason, created_at)
SELECT 1, i.id, 'S5', 'S5', v.from_sub, v.to_sub, 'move',
       (SELECT u.id FROM icap_user u WHERE u.person_id = i.owner_person_id),
       v.reason, i.stage_entered_at - (v.hours_before || ' hours')::interval
  FROM (VALUES
    ('DEMO-4005','S5-1','S5-2',0,'首响已发出，进入二次跟进'),
    ('DEMO-4014','S5-1','S5-2',12,'首响已发出，进入二次跟进'),
    ('DEMO-4014','S5-2','S5-3',0,'二次跟进已发出，进入三次跟进')
  ) AS v(ext, from_sub, to_sub, hours_before, reason)
  JOIN inquiry i ON i.external_ref = v.ext AND i.deleted_at IS NULL;

-- =============================================================================
-- 9. 报价（M3 quotation，覆盖 draft/pending/approved）
--    阶段跃迁前置门凭证（2026-12）：到 S6/S7/S8 的询盘必须有 approved 报价单（进 S6 与进 S8 的门）；
--    停在 S5 的只给 draft / pending_review（未批准不得进 S6），使列表「当前状态」与单据自洽。
-- =============================================================================
INSERT INTO quotation (org_id, inquiry_id, customer_id, version, status, approval_tier, elements, currency, amount_usd, discount_rate, incoterm, tax_inclusive, cost_snapshot, pending_pricing, tariff_check, knowledge_refs, sendable, created_by, approved_by, approved_at, expires_at, created_at, product_type)
SELECT 1, i.id, i.customer_id, 1, v.status, v.tier, v.elements::jsonb, 'USD', v.amount, v.disc, v.inco, false,
       v.cost::jsonb, false, '{}'::jsonb, v.krefs::jsonb, (v.status='approved'),
       (SELECT id FROM icap_user WHERE person_id = v.owner),
       CASE WHEN v.status='approved' THEN (SELECT id FROM icap_user WHERE person_id = 5) ELSE NULL END,
       CASE WHEN v.status='approved' THEN now() - ((v.days_ago - 1) || ' days')::interval ELSE NULL END,
       now() + interval '15 days', now() - (v.days_ago || ' days')::interval, v.ptype
  FROM (VALUES
    ('DEMO-4005','draft','self','{"sku":"SER-GL-15","moq":1000,"lead_time_days":25}',18750,0.02,'FOB','{"unit_cost":9.2,"freight":1200}','[]',12,13,'standard'),
    ('DEMO-4006','approved','manager_gm','{"sku":"FOA-PL-150","moq":3000,"lead_time_days":40}',298000,0.08,'CIF','{"unit_cost":38.5,"freight":12500}','["KE-6006"]',10,5,'standard'),
    ('DEMO-4007','approved','supervisor','{"sku":"PER-GL-50","moq":2500,"lead_time_days":22}',42500,0.05,'FOB','{"unit_cost":12.8,"freight":2100}','[]',8,14,'standard'),
    ('DEMO-4014','pending_review','supervisor','{"sku":"SER-GL-30","moq":1800,"lead_time_days":30}',67200,0.04,'EXW','{"unit_cost":29.0,"freight":0}','[]',6,14,'non_standard'),
    ('DEMO-4015','approved','supervisor','{"sku":"COS-GL-100","moq":9000,"lead_time_days":26}',118400,0.05,'FOB','{"unit_cost":10.4,"freight":6800}','["KE-6001"]',11,5,'standard'),
    ('DEMO-4016','approved','supervisor','{"sku":"PER-GL-100","moq":3500,"lead_time_days":24}',96800,0.04,'FOB','{"unit_cost":21.5,"freight":4300}','[]',18,13,'standard'),
    ('DEMO-4008','approved','manager_gm','{"sku":"COS-GL-50","moq":1200,"lead_time_days":28}',156000,0.06,'DDP','{"unit_cost":95.0,"freight":8200}','["KE-6004"]',20,15,'non_standard')
  ) AS v(ext,status,tier,elements,amount,disc,inco,cost,krefs,days_ago,owner,ptype)
  JOIN inquiry i ON i.external_ref = v.ext;

-- 报价版本链：已批准 v1 之上修订出 v2（供 M8-03-01 报价版本对比、版本不可覆盖约束演示）
INSERT INTO quotation (org_id, inquiry_id, customer_id, version, status, approval_tier, elements, currency, amount_usd, discount_rate, incoterm, tax_inclusive, cost_snapshot, pending_pricing, tariff_check, knowledge_refs, sendable, created_by, approved_by, expires_at, created_at, supersedes_id)
SELECT 1, q.inquiry_id, q.customer_id, 2, 'draft', 'supervisor', q.elements, 'USD', 41800, 0.04, q.incoterm, false, q.cost_snapshot, false, '{}'::jsonb, q.knowledge_refs, false,
       q.created_by, NULL, now() + interval '20 days', now() - interval '2 days', q.id
  FROM quotation q
 WHERE q.org_id = 1 AND q.version = 1 AND q.status = 'approved'
   AND q.inquiry_id = (SELECT id FROM inquiry WHERE external_ref = 'DEMO-4007');

-- 9.2 已批准 v1 之上的 v2 待审（保留「待审报价 + 审批节点」演示数据，不因 4006 改判 approved 而空掉）
--     门只认 approved 凭证，故 v1 approved 已支撑 S6 已报价；v2 待审不影响阶段。
INSERT INTO quotation (org_id, inquiry_id, customer_id, version, status, approval_tier, elements, currency, amount_usd, discount_rate, incoterm, tax_inclusive, cost_snapshot, pending_pricing, tariff_check, knowledge_refs, sendable, created_by, submitter_id, expires_at, created_at, supersedes_id)
SELECT 1, q.inquiry_id, q.customer_id, 2, 'pending_review', 'manager_gm', q.elements, 'USD', 289500, 0.07, q.incoterm, false, q.cost_snapshot, false, q.tariff_check, q.knowledge_refs, false,
       q.created_by, q.created_by, now() + interval '15 days', now() - interval '1 day', q.id
  FROM quotation q
 WHERE q.org_id = 1 AND q.version = 1 AND q.status = 'approved'
   AND q.inquiry_id = (SELECT id FROM inquiry WHERE external_ref = 'DEMO-4006');

-- 9.3 报价国别回填（M4 报价国别切片）：quotation.dest_country 原全 null，统一取对应 inquiry.elements->>'destination'（二字 ISO 码）。
UPDATE quotation q
   SET dest_country = NULLIF(btrim(i.elements ->> 'destination'), '')
  FROM inquiry i
 WHERE q.inquiry_id = i.id
   AND q.dest_country IS NULL
   AND NULLIF(btrim(i.elements ->> 'destination'), '') IS NOT NULL;

-- =============================================================================
-- 9.5 寄样登记（M3-06-01）：S7 / S8 询盘必须有寄样记录（到达 S7 = 已寄样，阶段跃迁前置门凭证）
--     凭证为演示占位图（1x1 PNG，base64 落库）；部分记录不传凭证，同时演示「同不在」约束下的两种态。
-- =============================================================================
INSERT INTO sample_record (org_id, inquiry_id, customer_id, note, voucher_name, voucher_mime, voucher_size, voucher_data, created_by, created_at)
SELECT 1, i.id, i.customer_id, v.note, v.vname, v.vmime,
       octet_length(decode(v.vdata, 'base64')),
       v.vdata,
       (SELECT u.id FROM icap_user u WHERE u.person_id = i.owner_person_id),
       i.stage_entered_at - interval '1 day'
  FROM (VALUES
    ('DEMO-4007','50ml 玻璃香水瓶样品 3 支（铝盖 / 喷雾头各一）已寄 Siam Display 采购部，2026-11-24 快递寄出，面单见凭证。','waybill_DEMO-4007.png','image/png','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
    ('DEMO-4016','100ml 玻璃香水瓶样品 2 支 + 瓶口工艺对照样 1 支已寄 Hansa Ladenbau 柏林办公室，待客户反馈密封测试结果。',NULL,NULL,NULL),
    ('DEMO-4008','50ml 玻璃化妆品瓶全套样（丝印 / 烫金两种工艺）已寄 Zenith Retail，客户确认外观后转首批订单。',NULL,NULL,NULL)
  ) AS v(ext,note,vname,vmime,vdata)
  JOIN inquiry i ON i.external_ref = v.ext AND i.deleted_at IS NULL;

-- =============================================================================
-- 10. 知识库（M7 entries，覆盖 product/cert/faq/tariff 等）
-- =============================================================================
INSERT INTO knowledge_entry (org_id, type, title, lang, content, fields, field_sources, attachments, evidence_tier, source, confidence, verified_by, version, status, valid_until, created_by)
SELECT 1, v.type, v.title, v.lang, v.content, v.fields::jsonb, v.fsrc::jsonb, '[]'::jsonb, v.evidence, v.src, v.conf,
       CASE WHEN v.evidence='verified' THEN (SELECT id FROM icap_user WHERE username='lisi') ELSE NULL END,
       1, 'active', now() + interval '365 days', (SELECT id FROM icap_user WHERE username='ailing')
  FROM (VALUES
    ('product','玻璃化妆品瓶 COS-GL-30 规格','zh','高白料玻璃化妆品瓶，容量30ml，配铝氧化盖/泵头，支持丝印与烫金，MOQ 1000，标准交期25天。','{"sku":"COS-GL-30","material":"玻璃","capacity_ml":30,"moq":1000,"lead_time_days":25}','{"material":"产品部规格书","moq":"报价模板"}','verified','产品部规格书 V2.1',0.95),
    ('cert','食品接触级 / FDA 认证（玻璃包材）','en','Glass cosmetic bottles comply with FDA 21 CFR and EU food-contact requirements for cosmetics packaging.','{"markets":"EU,US","directives":"FDA 21CFR,EU 1935/2004","valid_until":"2027-06-30"}','{"directives":"认证部台账"}','verified','认证部台账',0.9),
    ('faq','最小起订量与打样周期','zh','常规瓶型 MOQ 1000，打样周期 7 个工作日，样品费在下单后抵扣。','{"moq":"1000","sample_days":"7"}','{"faq":"销售常见问答"}','pending','销售QA库',0.7),
    ('value_point','瓶口精密加工降低漏液率','en','Precision neck finishing reduces leakage rate by ~35% for glass and plastic cosmetic bottles.','{"kpi":"defect -35%"}','{"kpi":"质量月报"}','unverified','内部案例',0.5),
    ('tariff','HS 7010.90 玻璃瓶美国关税','en','HS 7010.90 glass bottles imported to US: base MFN 3.7% (subject to change).','{"hs":"7010.90","market":"US","base_rate":"3.7%","additional":"0%"}','{"base_rate":"HTSUS","additional":"USTR 301"}','verified','税则源快照',0.85),
    ('rebate','年度采购返点政策','zh','年采购额达 30 万美元返 2%，达 50 万美元返 3%，按自然年结算。','{"tier1":"300k-2%","tier2":"500k-3%"}','{"policy":"商务部返点办法"}','pending','商务部',0.6),
    ('talking_point','首次响应话术（英文）','en','Thank you for your inquiry about our glass and plastic bottle packaging. Could you confirm capacity, quantity, decoration and destination so we can quote precisely?','{"stage":"first_response","lang":"en"}','{"script":"首响SOP"}','verified','销售SOP',0.8),
    ('clause_template','FOB 标准付款条款','en','30% T/T deposit, 70% balance against copy of B/L; lead time starts upon receipt of deposit.','{"incoterm":"FOB","payment":"30/70 T/T"}','{"clause":"合同模板库"}','verified','法务模板',0.9)
  ) AS v(type,title,lang,content,fields,fsrc,evidence,src,conf);

-- =============================================================================
-- 11. 背调报告（M3 diligence，含 pending 供队列处理）
--     定位口径改为「按 external_ref 精确挂到该条询盘」（原按客户名挂「该客户最新一条询盘」，
--     会把报告挂错询盘，出现「S7 已寄样但背调仍待确认」这类不自洽）。
--     阶段跃迁前置门凭证（2026-12）：到 S5 及以后的询盘必须有 approved 报告（进 S5 的门）；
--     留在 S4 的分别给 pending（待确认）与 approved（已确认可开发）两种态，未分派/低阶段的保留
--     pending 与红线（redline=true）供背调队列与红线处理演示。
--     人工改判四结论（统一「改判」入口，见 0053 迁移）各有演示行：approved 通过 / rejected 不通过 /
--     escalated 提交上级审核 / overridden 人工放行（仅红线）。
--     evidence 一律按 EvidenceItem[] 数组契约写入（layer/conclusion/source/observedAt/verified/notFound），
--     页面证据链表格据此渲染；observedAt 用占位符 @T 在落库时按该行 created_at 展开（不写死日期）。
-- =============================================================================
INSERT INTO background_report (org_id, customer_id, inquiry_id, channel, scheme, light, redline, review_status, evidence, screening, pending_verify, reasons, payment_type, payment_risk, deep_diligence, coverage, coverage_note, sla_paused, created_by, reviewed_by, reviewed_at, created_at)
SELECT 1, i.customer_id, i.id, v.channel, v.scheme, v.light, v.redline, v.review,
       replace(v.evidence, '@T', to_char((now() - ((v.days_ago || ' days')::interval) - interval '1 hour') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))::jsonb,
       v.screening::jsonb, v.pending::jsonb, v.reasons::jsonb,
       v.paytype, v.payrisk, v.deep, v.coverage, v.covnote, false,
       (SELECT id FROM icap_user WHERE username='ailing'),
       CASE WHEN v.review IN ('approved','overridden','rejected','escalated') THEN (SELECT id FROM icap_user WHERE username='lisi') ELSE NULL END,
       CASE WHEN v.review IN ('approved','overridden','rejected','escalated') THEN now() - ((v.days_ago - 1) || ' days')::interval ELSE NULL END,
       now() - (v.days_ago || ' days')::interval
  FROM (VALUES
    -- S1 已采集：先做背调不影响阶段（阶段只到 S1）
    ('DEMO-4001','email','deep','green',false,'approved','[
      {"layer":"entity","conclusion":"Bolagsverket 工商号 556xxx 存续，注册 6 年","source":"瑞典公司注册局","observedAt":"@T","verified":true},
      {"layer":"control","conclusion":"单一自然人持股 100%，未发现境外关联壳公司","source":"Bolagsverket 股东名录","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"官网在运营，产品线与询盘品类一致，员工约 12 人","source":"公司官网 / LinkedIn 企业主页","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"近 2 年自中国进口同类包装制品 14 批次","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"financial","conclusion":"无欠税与强制执行记录，年报已公示","source":"Bolagsverket 年报 / 商业信用库","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"近 5 年无涉诉、无破产登记","source":"瑞典法院与破产登记","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"制裁与出口管制名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"联系人为采购经理，企业邮箱域名与官网一致","source":"官网团队页 / 邮箱域名核验","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','["上市公司背景清晰"]','["上市公司背景清晰","账龄6年"]','T/T','low',true,'full','全量核实完成',12),
    -- S3 已分派：待确认报告（进背调队列处理）
    ('DEMO-4003','alibaba','quick','yellow',false,'pending','[
      {"layer":"entity","conclusion":"DED 营业执照在册，许可号在档","source":"迪拜经济发展部","observedAt":"@T","verified":true},
      {"layer":"control","conclusion":"股东构成未公开，实控人未取得","source":"公开渠道未覆盖","observedAt":"@T","verified":false,"notFound":true},
      {"layer":"operation","conclusion":"主营与询盘品类一致，采购规模待补充","source":"阿里巴巴国际站店铺","observedAt":"@T","verified":false},
      {"layer":"compliance","conclusion":"筛查命中同名 politically exposed person，待人工排除","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":false},
      {"layer":"identity","conclusion":"联系人邮箱与企业主域一致","source":"邮件头核验","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"possible name-match"}','["同名PEP需人工核实","付款条款待确认"]','["存在同名politically exposed person","新客户"]','L/C','medium',false,'partial','制裁命中需人工',4),
    -- S1 转人工审核：命中红线且未改判（不得开跟进）
    ('DEMO-4012','linkedin','quick','red',true,'pending','[
      {"layer":"entity","conclusion":"公开工商记录极少，疑似新设空壳","source":"工商登记检索","observedAt":"@T","verified":false,"notFound":true},
      {"layer":"trade","conclusion":"无进出口记录，与自述年采购量不符","source":"海关提单数据","observedAt":"@T","verified":false,"notFound":true},
      {"layer":"compliance","conclusion":"名称与 OFAC 名单条目近似命中，同名未排除","source":"名单筛查（OFAC）","observedAt":"@T","verified":false},
      {"layer":"identity","conclusion":"自述公司名与发件邮箱注册主体不一致","source":"邮箱域名 / 官网比对","observedAt":"@T","verified":false}
    ]','{"sanction":"name-match OFAC list","pep":"unknown"}','["疑似制裁名单命中","要求预付100%"]','["命中制裁筛查","异常付款要求"]','Western Union','high',true,'manual','命中红线,需人工',1),
    -- S4 背调：报告待确认 → 当前状态「S4待背调」（行内「跟进」应置灰）
    ('DEMO-4004','mic','quick','yellow',false,'pending','[
      {"layer":"entity","conclusion":"ASIC ABN 有效，注册 3 年","source":"澳大利亚证券与投资委员会","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"官网可访问，未见门店或仓储信息","source":"公司官网","observedAt":"@T","verified":false},
      {"layer":"trade","conclusion":"未见自中国进口记录","source":"海关提单数据","observedAt":"@T","verified":false,"notFound":true},
      {"layer":"financial","conclusion":"未查到","source":"财务信用数据源未覆盖","observedAt":"@T","verified":false,"notFound":true},
      {"layer":"identity","conclusion":"仅有Made-in-China站内信单一联系方式","source":"询盘渠道","observedAt":"@T","verified":false}
    ]','{"sanction":"clear","pep":"none"}','["采购规模待补充","联系方式单一"]','["新供应商名录外","要素待核"]','T/T','medium',false,'partial','待补充来源',6),
    -- S4 背调：已确认可开发 → 当前状态「S4已背调」（可进跟单）
    ('DEMO-4017','alibaba','quick','green',false,'approved','[
      {"layer":"entity","conclusion":"California SOS 在册，成立 8 年","source":"加州州务卿办公室","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"连锁门店 26 家，官网商品目录持续更新","source":"公司官网 / Google Maps","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"近 3 年进口 41 批次，含同类玻璃瓶制品","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"无涉诉与破产记录","source":"加州法院登记检索","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"制裁与出口管制名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"采购总监企业邮箱，域名与官网一致","source":"官网团队页","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','[]','["零售连锁、历史成交记录清晰"]','T/T','low',false,'full','已确认可开发',5),
    -- S5 商机跟进：进 S5 的门凭证（已确认可开发）
    ('DEMO-4005','website','deep','green',false,'approved','[
      {"layer":"entity","conclusion":"Corporations Canada 在册，联邦企业编号在档","source":"加拿大联邦企业登记","observedAt":"@T","verified":true},
      {"layer":"control","conclusion":"家族控股公司持股 100%，无风险关联","source":"股东名录","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"官网列出门店 12 家，招聘岗位持续更新","source":"公司官网 / LinkedIn","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"近 2 年自中国进口 22 批次","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"financial","conclusion":"商业信用评分良好，无欠税记录","source":"商业信用数据库","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"无涉诉、无破产登记","source":"加拿大法院与破产登记","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"制裁与出口管制名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"联系人为采购经理，企业邮箱一致","source":"官网团队页 / 邮箱域名核验","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','[]','["官网可证实零售门店 12 家","采购量与产品线匹配"]','T/T','low',true,'full','全量核实完成',11),
    ('DEMO-4014','website','deep','green',false,'approved','[
      {"layer":"entity","conclusion":"Zefix CHE-xxx 存续，注册 11 年","source":"瑞士商业登记册","observedAt":"@T","verified":true},
      {"layer":"control","conclusion":"两名自然人各持 50%，无境外关联","source":"Zefix 股东登记","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"主营展示器材，官网项目案例 200 余个","source":"公司官网","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"近 3 年自中国进口 35 批次","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"financial","conclusion":"商业信用评分良好，无欠税","source":"瑞士商业信用信息平台","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"无破产与债务执行记录","source":"瑞士破产与债务登记","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"制裁与出口管制名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"联系人为项目负责人，邮箱域名一致","source":"官网 / 邮件头核验","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','[]','["展示器材商，多年经营"]','T/T','low',true,'full','全量核实完成',9),
    -- S6 报价
    ('DEMO-4006','globalsources','deep','green',false,'approved','[
      {"layer":"entity","conclusion":"Handelsregister HRB 123xx 在册，成立 15 年","source":"德国商业登记册","observedAt":"@T","verified":true},
      {"layer":"control","conclusion":"家族持股 80%，无风险关联","source":"商业登记册股东记录","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"主营陈列与零售设备，员工约 60 人","source":"公司官网 / LinkedIn","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"近 3 年自中国进口 48 批次，含同类品类","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"financial","conclusion":"年报已公示，无欠税与执行记录","source":"德国企业信用数据库","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"无破产程序，民事纠纷不涉货款","source":"德国法院登记检索","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"制裁与出口管制名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"联系人为采购总监，企业邮箱一致","source":"官网团队页 / 邮件头核验","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','[]','["战略客户","长期合作"]','T/T','low',true,'full','已核实',14),
    ('DEMO-4015','feishu_forward','deep','green',false,'approved','[
      {"layer":"entity","conclusion":"法人番号 8010001xxxxx 在籍","source":"日本国税厅法人番号公表 site","observedAt":"@T","verified":true},
      {"layer":"control","conclusion":"上市集团全资子公司，股权清晰","source":"法务局登记 / 集团年报","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"主营零售展示器材，门店与官网一致","source":"公司官网","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"近 2 年自中国进口 19 批次","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"financial","conclusion":"集团统一采购，付款记录良好","source":"内部交易台账（历史成交）","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"无涉诉与破产登记","source":"日本法院与商登检索","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"制裁名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"飞书内部转发，发件人与集团在职信息一致","source":"飞书 / 人工核实","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','[]','["集团采购，内部转发已验证"]','T/T','low',true,'full','全量核实完成',13),
    -- S7 寄样（用户截图那条：报告必须由 pending 补为 approved）
    ('DEMO-4007','whatsapp','quick','green',false,'approved','[
      {"layer":"entity","conclusion":"DBD 注册号在档，VAT 号有效","source":"印度企业注册与 GST 官网","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"官网活跃，展厅与设备照片与自述一致","source":"公司官网","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"近 2 年自中国进口 9 批次","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"制裁与出口管制名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"WhatsApp 号与企业邮箱同属一人，已人工电话回访确认","source":"人工补核（电话回访）","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','[]','["WhatsApp 单渠道，已经人工补核网站与注册号"]','T/T','low',false,'full','待补充来源 → 人工已确认',6),
    ('DEMO-4016','globalsources','deep','green',false,'approved','[
      {"layer":"entity","conclusion":"Handelsregister HRB 123xx 在册（同一客户第二单）","source":"德国商业登记册","observedAt":"@T","verified":true},
      {"layer":"control","conclusion":"股权与 20 天前已核结果一致，未变更","source":"商业登记册股东记录","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"主营陈列与零售设备，经营正常","source":"公司官网","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"沿用已核进口记录，新增 2 批次在途","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"financial","conclusion":"已有成交记录，付款及时","source":"内部交易台账","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"无新增涉诉记录","source":"德国法院登记检索","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"名单复检未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"同一采购联系人，企业邮箱一致","source":"邮件头核验","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','[]','["同一连锁客户第二单，沿用已核结果"]','T/T','low',true,'full','全量核实完成',20),
    -- S8 赢单
    ('DEMO-4008','manual','deep','green',false,'approved','[
      {"layer":"entity","conclusion":"Companies House 09xxxxxx 存续，成立 9 年","source":"英国公司登记局","observedAt":"@T","verified":true},
      {"layer":"control","conclusion":"两名董事各持 50%，无异常关联","source":"Companies House 股东记录","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"线下展会已见到实体样品与门店照片","source":"展会现场人工核实","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"近 3 年自中国进口 27 批次","source":"海关提单数据","observedAt":"@T","verified":true},
      {"layer":"financial","conclusion":"年报按时提交，无欠税记录","source":"Companies House 年报","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"无诉讼与破产登记","source":"英国法院登记检索","observedAt":"@T","verified":true},
      {"layer":"compliance","conclusion":"制裁与出口管制名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"展会名片与官网团队页同人，企业邮箱已验证","source":"展会名片 / 邮箱域名核验","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','[]','["线下展会名片来源，已人工核实"]','T/T','low',true,'full','全量核实完成',26),
    -- 人工改判放行演示：红线命中但经人工改判（overridden）解除
    ('DEMO-4009','email','quick','red',true,'overridden','[
      {"layer":"entity","conclusion":"Registro Mercantil 仅有 1 条登记，成立 2 年","source":"西班牙商业登记册","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"官网存在 2 年，产品图疑为他站转载","source":"公司官网 / 反向图搜","observedAt":"@T","verified":false},
      {"layer":"compliance","conclusion":"筛查同名命中，经人工比对已排除（不同税号与地址）","source":"名单筛查 + 人工复核","observedAt":"@T","verified":true},
      {"layer":"identity","conclusion":"联系人名片与自述公司一致，行业展会结识","source":"人工补核（展会名片）","observedAt":"@T","verified":true}
    ]','{"sanction":"possible name-match","pep":"none"}','[]','["同名企业已排除","客户为行业展会认识"]','T/T','medium',false,'manual','同名误中，人工改判放行',3),
    -- 改判「不通过」演示（rejected）：拦主动触达、列「S4背调未通过」口径，不自动改阶段
    ('DEMO-4002','alibaba','deep','yellow',false,'rejected','[
      {"layer":"entity","conclusion":"工商在册但成立仅 1 年，注册资本极低","source":"工商登记检索","observedAt":"@T","verified":true},
      {"layer":"trade","conclusion":"无自中国进口记录，与自述采购量不符","source":"海关提单数据","observedAt":"@T","verified":false,"notFound":true},
      {"layer":"financial","conclusion":"坚持 O/A 60 天赊销且拒付定金，无信用证可替代","source":"客户来函","observedAt":"@T","verified":true},
      {"layer":"judicial","conclusion":"同名公司 2 件货款诉讼未结","source":"法院登记检索","observedAt":"@T","verified":false},
      {"layer":"compliance","conclusion":"制裁与出口管制名单未命中","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":true}
    ]','{"sanction":"clear","pep":"none"}','["同名诉讼未结需持续关注"]','["付款条款高风险（O/A）且无成交历史","贸易真实性无法印证","同名涉诉未排除"]','O/A','extreme',true,'partial','司法名单覆盖有限',7),
    -- 改判「提交上级审核」演示（escalated）：结论暂不生效，同时落一条 escalate_leader 待办（见第 13 段）
    ('DEMO-4010','alibaba','quick','yellow',false,'escalated','[
      {"layer":"entity","conclusion":"工商在册，主营与询盘品类一致","source":"阿里巴巴国际站店铺","observedAt":"@T","verified":true},
      {"layer":"operation","conclusion":"官网可访问，但未列地址与联系方式","source":"公司官网","observedAt":"@T","verified":false},
      {"layer":"compliance","conclusion":"同名 politically exposed person 未能排除","source":"名单筛查（OFAC/EU/UN）","observedAt":"@T","verified":false},
      {"layer":"identity","conclusion":"免费邮箱发件，非企业域名","source":"邮件头核验","observedAt":"@T","verified":true}
    ]','{"sanction":"possible name-match","pep":"possible name-match"}','["同名 PEP 待上级判定","企业域名邮箱待补充"]','["同名 PEP 无法排除","仅免费邮箱与平台站内信","要求先出形式发票再定数量"]','T/T','medium',false,'partial','制裁同名命中，需上级判定',2)
  ) AS v(ext,channel,scheme,light,redline,review,evidence,screening,pending,reasons,paytype,payrisk,deep,coverage,covnote,days_ago)
  JOIN inquiry i ON i.external_ref = v.ext AND i.deleted_at IS NULL;

-- =============================================================================
-- 11.1 客户入册（迁移 0068）：M5-03 只列「背调通过」的客户
-- =============================================================================
-- 入册判定按上面已灌的演示结论推导，不手工点名（口径与 apps/icap-api/src/diligence/diligence.service.ts
--   的 #admitCustomer 一致）：
--   * 有 approved（确认可开发）/ overridden（红线人工放行）的背调报告 → 取最近一次改判时刻入册；
--   * 报告未出终论，但询盘已越过 S4 门（S5 商机跟进及以后，阶段门本就要求背调凭证）→ 补入册；
--   * 仍停在 S1-S4 且背调未通过的客户 admitted_at 保持为空 → 列表默认不展示，
--     在「入册状态=待背调确认」筛选下可见（演示三道关阶段的客户与正式台账的区隔）。
UPDATE customer c
   SET admitted_at     = v.admit_at,
       admitted_by     = v.admit_by,
       admitted_source = 'diligence',
       updated_at      = now()
  FROM (
    SELECT cu.id,
           COALESCE(
             (SELECT max(b.reviewed_at) FROM background_report b
               WHERE b.org_id = cu.org_id AND b.customer_id = cu.id
                 AND b.review_status IN ('approved','overridden') AND b.reviewed_at IS NOT NULL),
             (SELECT min(COALESCE(i.stage_entered_at, i.updated_at, i.created_at)) FROM inquiry i
               WHERE i.org_id = cu.org_id AND i.customer_id = cu.id AND i.deleted_at IS NULL
                 AND i.funnel_stage IN ('S5','S6','S7','S8'))
           ) AS admit_at,
           (SELECT b.reviewed_by FROM background_report b
             WHERE b.org_id = cu.org_id AND b.customer_id = cu.id
               AND b.review_status IN ('approved','overridden') AND b.reviewed_at IS NOT NULL
             ORDER BY b.reviewed_at DESC LIMIT 1) AS admit_by
      FROM customer cu
     WHERE cu.org_id = 1 AND cu.deleted_at IS NULL
  ) v
 WHERE c.id = v.id AND c.admitted_at IS NULL AND v.admit_at IS NOT NULL;

-- =============================================================================
-- 12. 跟进草稿（M3 followup，pending_review 供审批）
-- =============================================================================
INSERT INTO inquiry_draft (org_id, inquiry_id, customer_id, channel, kind, tier, status, lang, subject, body, knowledge_refs, auto_receipt, sendable, owner_person_id, created_by, reviewed_by, created_at)
SELECT 1, i.id, i.customer_id, v.channel, v.kind, v.tier, v.status, v.lang, v.subject, v.body, v.krefs::jsonb,
       v.auto, (v.status='approved'), v.owner,
       (SELECT id FROM icap_user WHERE person_id = v.owner),
       CASE WHEN v.status='approved' THEN (SELECT id FROM icap_user WHERE username='liushi') ELSE NULL END,
       now() - (v.days_ago || ' days')::interval
  FROM (VALUES
    ('DEMO-4002','alibaba','first_response','commit','pending_review','en','Re: Essential Oil Bottle RFQ - BrightSign','Hi John, thanks for your inquiry. To quote precisely, please confirm capacity, quantity tiers and destination port. We can offer FOB Shenzhen with 25-day lead time.','[]',false,13,2),
    ('DEMO-4003','alibaba','followup_2','commit','pending_review','en','Re: Shampoo Bottle - Emirates','Dear Omar, following up on your shampoo bottle inquiry. Attached our standard spec. Could you confirm the closure and decoration requirement?','[]',false,14,3),
    ('DEMO-4004','mic','first_response','commit','approved','en','Re: Airless Bottle - Pacific','Hi team, thanks for reaching out. We specialize in cosmetic bottle packaging; MOQ 3000, sample in 7 days. Awaiting your artwork.','[]',false,15,4),
    ('DEMO-4001','email','receipt','info','approved','en','We received your inquiry','Thank you for contacting ICAP. Our sales team will reply within one business day.','[]',true,5,1),
    ('DEMO-4005','website','followup_3','commit','pending_review','en','Checking in - Serum Bottle Maple','Hi, circling back on your serum bottle inquiry. Would a sample help move things forward?','[]',false,13,9)
  ) AS v(ext,channel,kind,tier,status,lang,subject,body,krefs,auto,owner,days_ago)
  JOIN inquiry i ON i.external_ref = v.ext;

-- =============================================================================
-- 12.1 已发出的首响（阶段跃迁前置门凭证：到达 S5 = 已首响）
--      S5 及以后的询盘都必须有一条 sent_at 非空的 first_response 草稿，否则
--      「S5已首响 / S6已报价 / S7已寄样 / S8已成交」无发件留痕支撑（原种子仅一条 approved 首响）。
--      走真实发件口径：approved + reviewed_by/reviewed_at 留痕 + sent_at（与 POST /followup/drafts/:id/send 同构）。
-- =============================================================================
INSERT INTO inquiry_draft (org_id, inquiry_id, customer_id, channel, kind, tier, status, lang, subject, body, knowledge_refs, auto_receipt, sendable, owner_person_id, created_by, reviewed_by, reviewed_at, sent_at, sent_message_id, first_response_work_hours, first_response_sla_hours, first_response_met, created_at)
SELECT 1, i.id, i.customer_id, v.channel, 'first_response', 'info', 'approved', 'en', v.subject, v.body, v.krefs::jsonb,
       false, true, i.owner_person_id,
       (SELECT u.id FROM icap_user u WHERE u.person_id = i.owner_person_id),
       (SELECT u.id FROM icap_user u WHERE u.username = 'liushi'),
       i.stage_entered_at - interval '26 hours',
       i.stage_entered_at - interval '25 hours',
       'msg-seed-' || lower(replace(v.ext, '-', '')),
       v.wh::numeric,
       (CASE WHEN i.level = 'A' THEN 4 ELSE 24 END)::numeric,
       v.wh <= (CASE WHEN i.level = 'A' THEN 4 ELSE 24 END),
       i.stage_entered_at - interval '27 hours'
  FROM (VALUES
    ('DEMO-4005','website','Re: 15ml Glass Serum Bottle - Maple Retail','Thank you for your inquiry. For the 15ml glass serum/emulsion bottle (MOQ 1500, FOB, 25-day lead time) we can arrange free samples. Could you confirm the pump finish and destination port?','["KE-6007"]',20),
    ('DEMO-4014','website','Re: 30ml Glass Serum Bottle - Alpine Aussteller','Thanks for reaching out. Our 30ml glass serum bottle supports silk-screen and hot-stamping, MOQ 1000. Please share target quantity and decoration so we can quote precisely.','["KE-6001"]',30),
    ('DEMO-4006','globalsources','Re: 150ml Foam Bottle - Hansa Ladenbau','Thank you for the RFQ. 150ml plastic foam bottle, MOQ 3000, tooling available for the closure. Could you confirm the annual volume and Incoterms preference?','["KE-6006"]',3),
    ('DEMO-4015','feishu_forward','Re: 100ml Glass Cosmetic Bottle - Sakura Display','Thanks for the enquiry forwarded by our team. 100ml glass cosmetic bottle, MOQ 1000, 26-day lead time. Sample set can be sent before quotation.','["KE-6001"]',6),
    ('DEMO-4007','whatsapp','Re: 50ml Glass Perfume Bottle - Siam Display','Thank you for your message. For 2500pcs of the 50ml glass perfume bottle we can offer FOB with 22-day lead time. Could you confirm the cap plating and sprayer type?','[]',18),
    ('DEMO-4016','globalsources','Re: 100ml Glass Perfume Bottle - Hansa Ladenbau','Thanks for the second RFQ. 100ml glass perfume bottle, MOQ 3000, heavy-base flacon available. Please confirm neck finish and decoration for an accurate quote.','[]',2),
    ('DEMO-4008','manual','Re: 50ml Glass Cosmetic Bottle - Zenith Retail','Thank you for your inquiry from the trade fair. 50ml glass cosmetic bottle, MOQ 1200, DDP UK possible. Confirmation of artwork will let us finalise the price.','["KE-6004"]',28)
  ) AS v(ext,channel,subject,body,krefs,wh)
  JOIN inquiry i ON i.external_ref = v.ext AND i.deleted_at IS NULL;

-- =============================================================================
-- 13. 复核队列（M5/M3/M7 review，多类型待办）
-- =============================================================================
INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, reason, due_at, sla_paused, created_at)
VALUES
 (1, 'low_confidence_triage','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4012'),2,'marketing_manager','要素缺失且置信度低，需人工判定有效性', now()+interval '4 hours', false, now()-interval '1 day'),
 (1, 'diligence_review','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4003'),3,'ops_supervisor','背调命中同名PEP，需人工复核', now()+interval '8 hours', false, now()-interval '2 days'),
 (1, 'draft_review','draft',(SELECT id FROM inquiry_draft WHERE subject LIKE 'Re: Essential Oil Bottle%'),2,'sales_supervisor','承诺类草稿需上级审批后发送', now()+interval '6 hours', false, now()-interval '1 day'),
 (1, 'draft_review','draft',(SELECT id FROM inquiry_draft WHERE subject LIKE 'Re: Shampoo Bottle - Emirates%'),3,'sales_supervisor','承诺类草稿待审', now()+interval '10 hours', false, now()-interval '2 days'),
 (1, 'dedup_review','raw',(SELECT id FROM inquiry_raw WHERE external_ref='DEMO-4002-DUP'),4,'marketing_manager','疑似重复询盘，待合并判定', now()+interval '12 hours', false, now()-interval '1 day'),
 (1, 'reject_appeal','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4013'),3,'sales_supervisor','销售对废单判定提出申诉，需复核原始名片', now()+interval '2 days', false, now()-interval '3 days'),
 (1, 'countersign','deal',(SELECT id FROM quotation WHERE status='pending_review' ORDER BY amount_usd DESC LIMIT 1),2,'ops_supervisor','大额报价含税，需财务/产品会签', now()+interval '8 hours', false, now()-interval '1 day'),
 (1, 'pia_task','customer',(SELECT id FROM customer WHERE company_name='Sahara Trade Ventures'),4,'legal','跨境拉取客户个人信息前需 PIA 评估', now()+interval '5 days', false, now()-interval '4 days'),
 (1, 'recycle_confirm','customer',(SELECT id FROM customer WHERE company_name='Kiwi Store Fixings Ltd'),5,'sales_manager','长期未跟进，确认是否回收至公海', now()+interval '2 days', false, now()-interval '1 day');

-- 13.0 背调改判「提交上级审核」（DEMO-4010）留下的升级待办
--      口径与 POST /diligence/:id/review(to=escalated) 一致：priority=3、submitted_by=改判人、
--      assigned_role=改判人的 upperRole（ops_supervisor → marketing_manager）、时限 ≤4 工作小时。
INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, assigned_user_id, submitted_by_user_id, reason, due_at, created_at)
VALUES
 (1, 'escalate_leader','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4010'),3,'marketing_manager',
  (SELECT id FROM icap_user WHERE username='ailing'),(SELECT id FROM icap_user WHERE username='lisi'),
  '背调提交上级审核：同名 politically exposed person 无法排除，需上级判定是否可开发',
  now()+interval '4 hours', now()-interval '2 hours');

-- 13.1 已关闭队列（带处置结果，供三视角「已处理/全部」切换与回流优化样本）
--      口径：已闭环的队列项不再把该询盘判为「转人工」；未判定（转人工·待审核）的线索阶段一律留在 S3 以前。
INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, assigned_user_id, reason, due_at, closed_at, outcome, created_at)
VALUES
 (1, 'low_confidence_triage','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4004'),3,'marketing_manager',(SELECT id FROM icap_user WHERE username='ailing'),'初判置信偏低，人工复核后放行', now()-interval '2 days', now()-interval '1 days',
  '{"decision":"keep_active","note":"人工复核确认要素齐全，维持放行"}'::jsonb, now()-interval '3 days'),
 (1, 'missing_elements','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4010'),4,'marketing_manager',(SELECT id FROM icap_user WHERE username='ailing'),'缺目标价与材质，需补齐后才可报价', now()-interval '1 days', now()-interval '20 hours',
  '{"decision":"adjudicated","note":"人工复核后已改判放行（见 inquiry.triage.adjudication），队列项随之闭环"}'::jsonb, now()-interval '2 days'),
 (1, 'level_fix','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4004'),5,'marketing_manager',(SELECT id FROM icap_user WHERE username='ailing'),'初评 B 级与背调结论不一致，待定级修正', now()-interval '1 days', now()-interval '12 hours',
  '{"decision":"keep_active","note":"人工复核维持原级，队列项闭环"}'::jsonb, now()-interval '2 days'),
 (1, 'draft_review','draft',(SELECT id FROM inquiry_draft WHERE subject LIKE 'Re: Airless Bottle%'),2,'sales_supervisor',(SELECT id FROM icap_user WHERE username='liushi'),'承诺类草稿已审定发送', now()-interval '1 days', now()-interval '20 hours',
  '{"decision":"approved","note":"已批准并发出，无修改"}'::jsonb, now()-interval '4 days');

-- =============================================================================
-- 13.2 转人工·待审核判断队列（人工发起，带提交人留痕）
--      M2-01 列表据此把审核方式判为「转人工（待审核判断）」，处理人列显示「待人工判断（转自 XX）」
-- =============================================================================
INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, reason, due_at, sla_paused, submitted_by_user_id, created_at)
VALUES
 (1, 'low_confidence_triage','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4030'),5,'marketing_manager','转人工：AI 无法判断（无数量 / 目标价 / 用途），待人工判断', now()+interval '4 hours', false, (SELECT id FROM icap_user WHERE username='ailing'), now()-interval '1 day'),
 (1, 'low_confidence_triage','inquiry',(SELECT id FROM inquiry WHERE external_ref='DEMO-4031'),5,'marketing_manager','转人工：仅询目录、要素缺失，待人工判断', now()+interval '3 hours', false, (SELECT id FROM icap_user WHERE username='ailing'), now()-interval '2 days');

-- =============================================================================
-- 14. 工作日历（SLA 工时计算基础，覆盖当月）
-- =============================================================================
INSERT INTO work_calendar (org_id, day, day_type, tz, team_scope, work_start, work_end, source)
SELECT 1, d::date,
       CASE WHEN extract(isodow FROM d) IN (6,7) THEN 'rest' ELSE 'work' END,
       'Asia/Shanghai', 'company',
       CASE WHEN extract(isodow FROM d) IN (6,7) THEN NULL ELSE '09:00' END,
       CASE WHEN extract(isodow FROM d) IN (6,7) THEN NULL ELSE '18:00' END,
       'seed'
  FROM generate_series(date '2026-12-01', date '2026-12-31', interval '1 day') AS d;

-- =============================================================================
-- 15. 联系人与归属补齐（M5 客户 360 子页、M6 私海/公海）
-- =============================================================================
INSERT INTO contact (org_id, customer_id, name, title, decision_role, email, phone, whatsapp, lang, tz, verify_state, consent_state, source_channel)
SELECT 1, c.id, v.name, v.title, v.role, v.email, v.phone, v.wa, v.lang, v.tz,
       jsonb_build_object('email', v.vemail, 'phone', v.vphone), v.consent, v.src
  FROM (VALUES
    ('Pacific Showcase Pty Ltd','Grace Liu','Sourcing Buyer','user_buyer','grace.liu@pacificshowcase.com.au','+61 2 5550 0188','+61 412 550 188','en','Australia/Sydney','verified','verified','granted','mic'),
    ('Maple Retail Group Inc','Claire Dubois','Category Manager','economic_buyer','claire.d@mapleretail.ca','+1 416 555 0170',NULL,'en','America/Toronto','verified','pending','granted','website'),
    ('Iberia Expositores SL','Javier Moreno','Compras Lead','decision_maker','j.moreno@iberiaexpositores.es','+34 91 555 0134','+34 611 550 134','es','Europe/Madrid','pending','verified','granted','email'),
    ('Delta Merchandising SA','Rafael Souza','Import Manager','user_buyer','rafael.souza@deltamerch.com.br','+55 11 5555 0166',NULL,'pt','America/Sao_Paulo','pending','unverified','unknown','alibaba'),
    ('Kiwi Store Fixings Ltd','Sam Davidson','Owner','decision_maker','sam@kiwifix.co.nz','+64 9 555 0192','+64 21 555 0192','en','Pacific/Auckland','unverified','unverified','revoked','card'),
    ('Sahara Trade Ventures','Ahmed Saleh','General Manager','economic_buyer','ahmed@saharatv.eg','+20 2 5555 0121','+20 100 555 0121','ar','Africa/Cairo','unverified','pending','unknown','linkedin')
  ) AS v(cname,name,title,role,email,phone,wa,lang,tz,vemail,vphone,consent,src)
  JOIN customer c ON c.dedup_key = lower(v.cname || '|' || c.country)
 WHERE NOT EXISTS (SELECT 1 FROM contact x WHERE x.customer_id = c.id);

-- 15.1 归属补齐：私海覆盖率 + 公海可领取列表 + 询盘级归属
INSERT INTO ownership (org_id, entity_type, entity_id, owner_person_id, sea, owner_source, protection_start, protection_end, recycled_at, note)
SELECT 1, 'customer', c.id, v.owner, v.sea, v.src,
       CASE WHEN v.sea='private' THEN now() - (v.protect_days || ' days')::interval ELSE NULL END,
       CASE WHEN v.sea='private' THEN now() + interval '70 days' ELSE NULL END,
       CASE WHEN v.sea='public' THEN now() - (v.recycle_days || ' days')::interval ELSE NULL END,
       v.note
  FROM (VALUES
    ('Pacific Showcase Pty Ltd', 15,'private','inherited',30,0,'从离职同事移交'),
    ('Maple Retail Group Inc',    13,'private','claim',60,0,'销售自主领取'),
    ('Iberia Expositores SL',     14,'private','assign',45,0,'按区域分派'),
    ('Delta Merchandising SA',   NULL,'public','recycle',0,20,'无责任人，等待领取'),
    ('Kiwi Store Fixings Ltd',   NULL,'public','recycle',0,15,'超 60 天未跟进自动回收'),
    ('Sahara Trade Ventures',    NULL,'public','manual',0,10,'人工判定高风险，暂置公海'),
    ('Alpine Aussteller AG',      5,'private','assign',90,0,'战略客户保护期长'),
    ('Siam Display Co Ltd',       14,'private','claim',25,0,'WhatsApp 渠道单一，重点核实')
  ) AS v(cname,owner,sea,src,protect_days,recycle_days,note)
  JOIN customer c ON c.dedup_key = lower(v.cname || '|' || c.country)
 WHERE NOT EXISTS (SELECT 1 FROM ownership o WHERE o.entity_type='customer' AND o.entity_id = c.id AND o.deleted_at IS NULL);

INSERT INTO ownership (org_id, entity_type, entity_id, owner_person_id, sea, owner_source, protection_start, protection_end, note)
SELECT 1, 'inquiry', i.id, i.owner_person_id, 'private', 'assign',
       now() - interval '10 days', now() + interval '80 days', '询盘级归属（与投影 owner_person_id 一致）'
  FROM inquiry i
 WHERE i.status = 'active' AND i.owner_person_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM ownership o WHERE o.entity_type='inquiry' AND o.entity_id = i.id AND o.deleted_at IS NULL);

-- =============================================================================
-- 16. 分派规则（M6-05 规则引擎：地域/产品线/语种/渠道）
-- 注：target_person_id 存 person.id（与 assign_profile 同体系，填 icap_user.id 永不命中，0030 立口径）
--     min_seniority 为资深组别门槛（0069 / M6-05-03）：命中后候选池仅留 seniority >= 本值者，NULL=不限
-- =============================================================================
INSERT INTO assign_rule (org_id, rule_type, match_key, target_person_id, group_tag, min_seniority, priority, enabled)
VALUES
 (1, 'territory','EMEA',   (SELECT person_id FROM icap_user WHERE username='zhangsan'), 'senior',  4,    10, true),
 (1, 'territory','NA',     (SELECT person_id FROM icap_user WHERE username='zhengshiyi'),'sales1',   NULL, 20, true),
 (1, 'territory','APAC',   (SELECT person_id FROM icap_user WHERE username='liushi'),   'sales1',   NULL, 20, true),
 (1, 'territory','LATAM',  (SELECT person_id FROM icap_user WHERE username='mashier'),  'junior',   NULL, 30, true),
 (1, 'product','perfume_bottle',(SELECT person_id FROM icap_user WHERE username='zhangsan'),'senior',4,    40, true),
 (1, 'language','ja',      (SELECT person_id FROM icap_user WHERE username='liushi'),   'sales1',   NULL, 50, true),
 (1, 'language','de',      (SELECT person_id FROM icap_user WHERE username='zhangsan'), 'senior',   NULL, 55, true),
 (1, 'channel','feishu_forward',(SELECT person_id FROM icap_user WHERE username='ailing'), NULL,    NULL, 60, true),
 (1, 'channel','card',     (SELECT person_id FROM icap_user WHERE username='mashier'),  'junior',   NULL, 60, false),
 -- 只按资深组别收窄候选池的形态（不固定人、不限组）；默认停用，仅作示例展示
 (1, 'territory','GLOBAL', NULL, NULL, 4, 90, false);

-- =============================================================================
-- 17. 报价审批节点（上级 supervisor + 会签 countersign，signer_function 驱动，账号取 quotation_signer）
-- =============================================================================
-- 17.1 待审报价：上级节点 pending（可由 gm/主管执行批准、驳回）
INSERT INTO approval_node (org_id, quotation_id, node_kind, seq, signer_function, assignee_user_id, required_role, status, sla_deadline, created_at)
SELECT 1, q.id, 'supervisor', 1, NULL, NULL,
       CASE WHEN q.approval_tier = 'manager_gm' THEN 'gm' ELSE 'sales_supervisor' END,
       'pending', now() + interval '8 hours', q.created_at + interval '1 hour'
  FROM quotation q WHERE q.status = 'pending_review' AND q.deleted_at IS NULL;

-- 17.2 待审报价：会签节点 pending（财务对所有报价必签；非标追加产品会签；assignee 取 quotation_signer 指定账号）
INSERT INTO approval_node (org_id, quotation_id, node_kind, seq, signer_function, assignee_user_id, required_role, status, escalated, reason, sla_deadline, created_at)
SELECT 1, q.id, 'countersign', v.seq, v.fn,
       (SELECT s.user_id FROM quotation_signer s
         WHERE s.org_id = 1 AND s."function" = v.fn AND s.enabled AND s.deleted_at IS NULL
         ORDER BY s.id LIMIT 1),
       NULL, 'pending', false, v.note, now() + interval '12 hours', q.created_at + interval '1 hour'
  FROM quotation q
 CROSS JOIN (VALUES ('finance', 2, '成本与返点口径需财务复核（所有报价必签）'), ('product', 3, '非标产品需产品复核设计方案与核算成本')) AS v(fn, seq, note)
 WHERE q.status = 'pending_review' AND q.deleted_at IS NULL
   AND (v.fn = 'finance' OR q.product_type = 'non_standard');

-- 17.3 已批准报价：上级节点 approved（带 decided_by / decided_at 留痕）
INSERT INTO approval_node (org_id, quotation_id, node_kind, seq, signer_function, assignee_user_id, required_role, status, decided_by, decided_at, reason, sla_deadline, created_at)
SELECT 1, q.id, 'supervisor', 1, NULL, NULL,
       CASE WHEN q.approval_tier = 'manager_gm' THEN 'gm' ELSE 'sales_supervisor' END,
       'approved', q.approved_by, q.approved_at, '上级批准，锁定版本',
       q.approved_at, q.created_at + interval '1 hour'
  FROM quotation q WHERE q.status = 'approved' AND q.approved_by IS NOT NULL AND q.deleted_at IS NULL;

-- =============================================================================
-- 18. 飞书事件（M1 账号/通道健康 · M10 通知与入站留痕）
-- =============================================================================
INSERT INTO feishu_event (org_id, direction, channel, kind, open_id, user_id, message_id, event_id, dedupe_key, status, content_digest, link, error, trace_id, created_at, delivered_at)
VALUES
 (1, 'outbound','bot_p2p','notify','ou_demo_ailing',(SELECT id FROM icap_user WHERE username='ailing'),'om_1001',NULL,'demo-notify-1001','sent','[ICAP] 新询盘 DEMO-4017 已分派至贵池，请及时首响','https://icap-demo.feishu.cn/inquiry/858',NULL,gen_random_uuid(), now() - interval '6 hours', now() - interval '6 hours' + interval '3 seconds'),
 (1, 'outbound','bot_p2p','notify','ou_demo_liushi',(SELECT id FROM icap_user WHERE username='liushi'),'om_1002',NULL,'demo-notify-1002','pending','[ICAP] 3 件承诺类草稿待审定',NULL,NULL,gen_random_uuid(), now() - interval '20 minutes', NULL),
 (1, 'outbound','group_webhook','notify',NULL,NULL,'om_1003',NULL,'demo-notify-1003','sent','[ICAP] SLA 预警：DEMO-4005 首响将于 2 小时后超时','https://open.feishu.cn/open-apis/bot/v2/hook/demo',NULL,gen_random_uuid(), now() - interval '2 hours', now() - interval '2 hours' + interval '1 seconds'),
 (1, 'outbound','bot_p2p','temp_password','ou_demo_mashier',(SELECT id FROM icap_user WHERE username='mashier'),'om_1004',NULL,'demo-pwd-1004','degraded','临时口令已发送（飞书投递降级，已回落短信）',NULL,'飞书 bot 频控命中，降级发送',gen_random_uuid(), now() - interval '1 days', NULL),
 (1, 'outbound','bot_p2p','verify_code','ou_demo_zhangsan',(SELECT id FROM icap_user WHERE username='zhangsan'),'om_1005',NULL,'demo-vc-1005','failed','验证码下发失败',NULL,'对端未绑定飞书 open_id',gen_random_uuid(), now() - interval '3 hours', NULL),
 (1, 'inbound','bot_p2p','inbound','ou_demo_customer',(SELECT id FROM icap_user WHERE username='ailing'),NULL,'evt_2001','demo-in-2001','received','客户在飞书发来询价：30ml 玻璃瓶 8000 支','https://icap-demo.feishu.cn/msg/2001',NULL,gen_random_uuid(), now() - interval '5 hours', now() - interval '5 hours'),
 (1, 'inbound','group_webhook','inbound','ou_demo_wangwu',(SELECT id FROM icap_user WHERE username='wangwu'),NULL,'evt_2002','demo-in-2002','received','群内 @机器人：查询 DEMO-4009 当前阶段',NULL,NULL,gen_random_uuid(), now() - interval '9 hours', now() - interval '9 hours'),
 (1, 'inbound','bot_p2p','inbound','ou_demo_hushisan',(SELECT id FROM icap_user WHERE username='hushisan'),NULL,'evt_2003','demo-in-2003','pending','入站事件待解析（未识别意图）',NULL,NULL,gen_random_uuid(), now() - interval '30 minutes', NULL);

-- =============================================================================
-- 19. 跨境摆渡任务（M9-02：pending/running/success/failed/dead，dead 进 DLQ 列表）
-- 口径与 packages/domain/src/ferry 对齐：
--   * prefix 用真实对象前缀且带斜杠 —— 去程 tasks/，回程 results/ | meta/ | shots/（前缀不同源即 CRR 防环前提）；
--     本轮场景化后去程细分为 tasks/collect/（询盘采集）与 tasks/diligence/（背调采集），旧写法 tasks/ 保留兼容；
--   * scenario/trigger_mode：inquiry_collect 可 auto/manual，background_check 只允许 manual（domain 硬拦）；
--   * source_id 指向本任务服务的 collection_source 行（批量/混合任务可空）；target_count 为出境目标条数；
--   * manifest 为出境清单 [{field,value}]，field 只允许白名单检索键（domain/publicCompanyName/publicProfileUrl），
--     PII 在入队时即被 buildExportManifest 拦下，故清单里不会出现姓名/邮箱/电话；列表页 export_count 取其长度。
-- =============================================================================
INSERT INTO ferry_task (org_id, task_id, attempt, direction, prefix, source_region, dest_region, status, lease_owner, lease_until, heartbeat_at, attempts, max_attempts, manifest, dlq_reason, trace_id, created_at, completed_at, scenario, trigger_mode, source_id, target_count)
VALUES
 (1,'ferry-demo-0001',0,'outbound','tasks/collect/','cn','sg','dead','worker-1',NULL, now() - interval '5 hours',3,3,
  '[{"field":"domain","value":"brightsign-retail.example.com"},{"field":"publicCompanyName","value":"BrightSign Retail LLC"}]','重试 3 次均超时（新加坡节点链路抖动）',gen_random_uuid(), now() - interval '6 hours', NULL,
  'inquiry_collect','auto',(SELECT id FROM collection_source WHERE channel_type='whatsapp' ORDER BY id LIMIT 1),2),
 (1,'ferry-demo-0002',0,'outbound','tasks/diligence/','cn','sg','dead','worker-2',NULL, now() - interval '1 days',3,3,
  '[{"field":"publicProfileUrl","value":"https://example.com/emirates-fixtures"}]','目的地端校验和不一致，进入死信',gen_random_uuid(), now() - interval '1 days', NULL,
  'background_check','manual',(SELECT id FROM collection_source WHERE channel_type='gemini_search' ORDER BY id LIMIT 1),1),
 (1,'ferry-demo-0003',0,'inbound','results/','sg','cn','failed','worker-1',NULL, now() - interval '2 hours',2,3,
  '[{"field":"domain","value":"emirates-fixtures.example.com"}]','对端限流 429',gen_random_uuid(), now() - interval '3 hours', NULL,
  'inquiry_collect','auto',(SELECT id FROM collection_source WHERE channel_type='facebook' ORDER BY id LIMIT 1),1),
 (1,'ferry-demo-0004',0,'inbound','meta/','sg','cn','running','worker-2', now() + interval '5 minutes', now() - interval '40 seconds',1,3,
  '[{"field":"domain","value":"nordic-bottles.example.com"}]',NULL,gen_random_uuid(), now() - interval '10 minutes', NULL,
  'background_check','manual',(SELECT id FROM collection_source WHERE channel_type='gemini_search' ORDER BY id LIMIT 1),1),
 (1,'ferry-demo-0005',0,'outbound','tasks/collect/','cn','sg','pending',NULL,NULL,NULL,0,3,
  '[{"field":"domain","value":"pacifica-packaging.example.com"}]',NULL,gen_random_uuid(), now() - interval '5 minutes', NULL,
  'inquiry_collect','auto',(SELECT id FROM collection_source WHERE channel_type='instagram' ORDER BY id LIMIT 1),1),
 (1,'ferry-demo-0006',0,'inbound','shots/','sg','cn','success','worker-1',NULL, now() - interval '1 days',1,3,
  '[{"field":"publicCompanyName","value":"Pacifica Packaging Co."}]',NULL,gen_random_uuid(), now() - interval '1 days', now() - interval '1 days' + interval '2 minutes',
  'background_check','manual',(SELECT id FROM collection_source WHERE channel_type='linkedin' ORDER BY id LIMIT 1),1);

-- 19.1 跨境摆渡通道配置基线（M9-02 配置页 icap_setting(key='ferry.channel')）
-- 与 packages/domain/src/ferry/channel.ts 的 DEFAULT_FERRY_CHANNEL 逐字段对齐：
-- 现阶段尚未开通真实 OSS/MNS 资源，凭据与密钥一律留空（页面显示"未录入"），复制规则状态为 disabled，
-- 就绪度会如实列出缺项 —— 只登记真实字段口径，不放行任何真实数据出境（dataOrigin=sample）。
DELETE FROM icap_setting WHERE org_id = 1 AND key = 'ferry.channel';
INSERT INTO icap_setting (org_id, key, value, updated_by)
VALUES (
  1, 'ferry.channel',
  '{
    "cnRegion": "cn-guangzhou",
    "cnEndpoint": "oss-cn-guangzhou.aliyuncs.com",
    "cnBucket": "icap-cn-primary-data",
    "sgRegion": "ap-southeast-1",
    "sgEndpoint": "oss-ap-southeast-1.aliyuncs.com",
    "sgBucket": "icap-sg-collector",
    "credentialMode": "ram_ak",
    "cnAccessKeyId": "",
    "cnAccessKeySecret": "",
    "sgAccessKeyId": "",
    "sgAccessKeySecret": "",
    "replicationRoleArn": "",
    "sseKmsKeyId": "",
    "crrRuleId": "icap-ferry-crr",
    "replicationStatus": "disabled",
    "rtcEnabled": false,
    "transferAcceleration": false,
    "replicateDeletions": false,
    "replicateDeleteMarkers": false,
    "outboundPrefixes": ["tasks/"],
    "inboundPrefixes": ["results/", "meta/", "shots/"],
    "eventRuleName": "icap-ferry-notify",
    "mnsQueue": "icap-ferry-results",
    "callbackUrl": "https://api.icap.example.com/ferry/callback",
    "callbackSecret": "",
    "callbackIpAllowlist": [],
    "callbackMtls": false,
    "replayWindowSec": 300,
    "rateLimitPerMin": 120,
    "leaseTtlSec": 90,
    "retryBackoffBaseSec": 30,
    "retryBackoffCapSec": 900,
    "maxAttempts": 3,
    "claimBatchSize": 1,
    "workerConcurrency": 2,
    "dataOrigin": "sample"
  }'::jsonb,
  (SELECT id FROM icap_user WHERE username = 'admin')
);

-- =============================================================================
-- 20. Outbox 事件（横切一致性 · relay 投递）
-- =============================================================================
INSERT INTO outbox_event (org_id, topic, payload, dedup_key, status, attempts, last_error, created_at, dispatched_at)
VALUES
 (1,'ownership.changed','{"entity":"customer","entity_id":1,"from_person":5,"to_person":13}','demo-own-1','dispatched',1,NULL, now() - interval '4 hours', now() - interval '4 hours' + interval '2 seconds'),
 (1,'funnel.projected','{"inquiry_id":1,"stage":"S2"}','demo-fnl-1','dispatched',1,NULL, now() - interval '3 hours', now() - interval '3 hours' + interval '1 seconds'),
 (1,'knowledge.expired','{"entry_type":"tariff","note":"税则快照临近有效期"}','demo-kn-1','pending',0,NULL, now() - interval '10 minutes', NULL),
 (1,'feishu.notify','{"target":"group_webhook","level":"warn"}','demo-fs-1','failed',2,'对端 502（上游飞书网关）', now() - interval '1 hours', NULL),
 (1,'report.export','{"scope":"analytics","rows":220}','demo-rpt-1','dead',3,'导出载荷超限，已转人工', now() - interval '2 days', NULL);

-- =============================================================================
-- 21. 通道许可（GDPR/CAN-SPAM，发件 100% 门控依据）
-- =============================================================================
INSERT INTO consent_record (org_id, customer_id, contact_id, channel, state, source, evidence, granted_at, withdrawn_at, created_at)
SELECT 1, c.id,
       (SELECT ct.id FROM contact ct WHERE ct.customer_id = c.id ORDER BY ct.id LIMIT 1),
       v.channel, v.state, v.src, v.evidence,
       CASE WHEN v.state='granted' THEN now() - (v.days_ago || ' days')::interval ELSE NULL END,
       CASE WHEN v.state='withdrawn' THEN now() - interval '2 days' ELSE NULL END,
       now() - (v.days_ago || ' days')::interval
  FROM (VALUES
    ('BrightSign Retail LLC','alibaba','granted','form','网站勾选订阅同意，存档号 CN-8801',3),
    ('Emirates Fixtures FZE','alibaba','granted','email','回信确认接受邮件与平台站内消息',5),
    ('Maple Retail Group Inc','website','granted','form','官网表单二次确认框已勾选',9),
    ('Nordic Display AB','email','granted','email','明确同意接收报价与样品信息',12),
    ('Hansa Ladenbau GmbH','globalsources','withdrawn','manual','客户退订，仅允许站内信联系',20),
    ('Siam Display Co Ltd','whatsapp','unknown','manual','未登记同意，发件前应补齐许可',7),
    ('Sakura Display K.K.','feishu_forward','granted','manual','飞书群内已确认接收',14)
  ) AS v(cname,channel,state,src,evidence,days_ago)
  JOIN customer c ON c.dedup_key = lower(v.cname || '|' || c.country);

-- =============================================================================
-- 22. 委托登记（M6-09 台账 approval_item：越归属发件例外 / 成交确认受托）
--     0071 起本表是发件放行与成交兜底确认的唯一事实源，委托行锚定内置行
--     enforcer_key='send.override' / 'won.confirm'；旧表 event_delegation 退役归档只读，
--     icap_user.delegated_confirmer_id 为 won.confirm 委托行联动写回的派生快照。
--     人员/客户一律按 username、company_name 子查询取名，不硬编码 id。
-- =============================================================================
INSERT INTO approval_item (org_id, kind, name, target_item_id, delegator_id, delegatee_id,
  reason, until_at, enabled, builtin, note, created_by, created_at, updated_at, ref_type, ref_id)
VALUES
 (1, 'delegation',
  (SELECT name FROM approval_item WHERE org_id=1 AND enforcer_key='send.override' AND deleted_at IS NULL),
  (SELECT id FROM approval_item WHERE org_id=1 AND enforcer_key='send.override' AND deleted_at IS NULL),
  (SELECT id FROM icap_user WHERE username='liushi'),
  (SELECT id FROM icap_user WHERE username='ailing'),
  '原责任人休假期间由市场部经理代行跟进，限定 14 天',
  now() + interval '14 days', true, false, '演示委托（0071 并台账，取代原事件委托 send_auth）',
  (SELECT id FROM icap_user WHERE username='admin'), now() - interval '1 days', now() - interval '1 days',
  'customer', (SELECT id FROM customer WHERE company_name='Siam Display Co Ltd')),
 (1, 'delegation',
  (SELECT name FROM approval_item WHERE org_id=1 AND enforcer_key='send.override' AND deleted_at IS NULL),
  (SELECT id FROM approval_item WHERE org_id=1 AND enforcer_key='send.override' AND deleted_at IS NULL),
  (SELECT id FROM icap_user WHERE username='demo'),
  (SELECT id FROM icap_user WHERE username='zhangsan'),
  '大客户紧急询价，临时授权跨区发件',
  now() + interval '7 days', true, false, '演示委托（0071 并台账，取代原事件委托 send_auth）',
  (SELECT id FROM icap_user WHERE username='admin'), now() - interval '3 days', now() - interval '3 days',
  'customer', (SELECT id FROM customer WHERE company_name='Delta Merchandising SA'));

-- 成交确认受托：委托人取 owner 角色账号（层级顶端无上级），受托人取 demo；
-- 同一委托人只允许一条生效中的该事项委托（与服务层 won.confirm dup 校验同口径），故加 NOT EXISTS 守卫。
INSERT INTO approval_item (org_id, kind, name, target_item_id, delegator_id, delegatee_id,
  reason, until_at, enabled, builtin, note, created_by, created_at, updated_at)
SELECT 1, 'delegation', t.name, t.id, o.id, g.id,
       '老板无上级，成交凭证兜底确认人预先指定为总经理', NULL, true, false, '演示委托（0071 并台账，取代原事件委托 deal_confirm）', a.id,
       now() - interval '2 days', now() - interval '2 days'
  FROM approval_item t
 CROSS JOIN LATERAL (SELECT id FROM icap_user WHERE deleted_at IS NULL
         AND id IN (SELECT user_id FROM icap_user_role WHERE role_code = 'owner') LIMIT 1) o
 CROSS JOIN LATERAL (SELECT id FROM icap_user WHERE username = 'demo' AND deleted_at IS NULL) g
 CROSS JOIN LATERAL (SELECT id FROM icap_user WHERE username = 'admin' AND deleted_at IS NULL) a
 WHERE t.org_id = 1 AND t.enforcer_key = 'won.confirm' AND t.deleted_at IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM approval_item d
      WHERE d.org_id = 1 AND d.kind = 'delegation' AND d.enabled AND d.deleted_at IS NULL
        AND d.target_item_id = t.id AND d.delegator_id = o.id
   );

-- 22.1 派生快照回填：won.confirm 委托行同步写回 icap_user.delegated_confirmer_id
--      （生产上由 ApprovalService 登记时写入；本脚本重建 icap_user 会换新 id，故按台账委托行回填一次）
UPDATE icap_user u
   SET delegated_confirmer_id = d.delegatee_id
  FROM approval_item d
  JOIN approval_item t ON t.org_id = d.org_id AND t.id = d.target_item_id AND t.deleted_at IS NULL
 WHERE d.org_id = u.org_id AND d.kind = 'delegation' AND t.enforcer_key = 'won.confirm'
   AND d.delegator_id = u.id AND d.enabled AND d.deleted_at IS NULL AND u.deleted_at IS NULL
   AND d.delegatee_id <> u.id;

-- =============================================================================
-- 23. 数据快照（护栏回滚基础：待审 / 已提交 / 已回滚 / 已驳回）
-- =============================================================================
INSERT INTO data_snapshot (org_id, scope, actor_type, actor_id, affected_count, destructive, requires_approval, status, refs, payload, trace_id, approved_by, approved_at, rolled_back_at, expires_at, created_at)
VALUES
 (1,'bulk-assign','user',(SELECT id FROM icap_user WHERE username='ailing'),24,true,true,'pending_approval',
  '["inquiry:1","inquiry:2","inquiry:3"]'::jsonb,'{"from_person":14,"to_person":13}'::jsonb,gen_random_uuid(),NULL,NULL,NULL, now()+interval '3 days', now()-interval '2 hours'),
 (1,'customer-merge','user',(SELECT id FROM icap_user WHERE username='demo'),2,true,true,'committed',
  '["customer:3","customer:11"]'::jsonb,'{"keep_id":3,"merge_id":11}'::jsonb,gen_random_uuid(),
  (SELECT id FROM icap_user WHERE username='admin'), now()-interval '2 days',NULL, now()+interval '5 days', now()-interval '2 days'),
 (1,'knowledge-batch-edit','agent',(SELECT id FROM icap_user WHERE username='ailing'),6,false,false,'rolled_back',
  '["knowledge_entry:1","knowledge_entry:2"]'::jsonb,'{"reason":"用户取消批量改标签"}'::jsonb,gen_random_uuid(),NULL,NULL, now()-interval '4 hours',NULL, now()-interval '1 days'),
 (1,'public-recycle','user',(SELECT id FROM icap_user WHERE username='zhangsan'),18,true,true,'rejected',
  '["ownership:1","ownership:2"]'::jsonb,'{"reason":"回收范度过大，需改为分批"}'::jsonb,gen_random_uuid(),NULL,NULL,NULL, now()+interval '1 days', now()-interval '3 days');

-- =============================================================================
-- 24. 风险闸门配置 + 知识引用/核验轨迹
-- =============================================================================
INSERT INTO risk_gate_config (org_id, code, config, suite_result, active, version, updated_by, created_at, updated_at)
VALUES
 (1,'default',
  '{"discount":{"autoMax":0.05,"supervisorMax":0.1},"largeAmountUsd":50000,"veryLargeAmountUsd":200000,"paymentRiskAsk":["medium","high"],"paymentRiskDeny":["extreme"],"redlines":["sanctioned","embargo","denied_party","制裁","禁运","出口管制"],"highRiskClauses":["O/A","D/A","open_account","consignment","100%_credit"],"batchApprovalThreshold":500}'::jsonb,
  '{"passed":true,"cases":42,"ranAt":"2026-12-01T09:00:00+08:00"}'::jsonb, true, 3,
  (SELECT id FROM icap_user WHERE username='admin'), now()-interval '30 days', now()-interval '5 days'),
 (1,'peak-season',
  '{"discount":{"autoMax":0.03,"supervisorMax":0.08},"largeAmountUsd":40000,"veryLargeAmountUsd":150000,"paymentRiskAsk":["medium","high"],"paymentRiskDeny":["extreme"],"redlines":["sanctioned","embargo","制裁"],"highRiskClauses":["O/A","D/A","consignment"],"batchApprovalThreshold":300}'::jsonb,
  NULL::jsonb, false, 1,
  (SELECT id FROM icap_user WHERE username='admin'), now()-interval '10 days', now()-interval '10 days');

INSERT INTO knowledge_reference (org_id, entry_id, entry_version, evidence_tier, commitment, request_id, context_type, context_id, requested_by, created_at)
SELECT 1, k.id, 1, k.evidence_tier, (k.type IN ('value_point','clause_template','rebate')), gen_random_uuid(), v.ctype, v.cid,
       (SELECT id FROM icap_user WHERE username='ailing'), now() - (v.days_ago || ' days')::interval
  FROM (VALUES
    ('cert','quotation',(SELECT id FROM quotation ORDER BY id LIMIT 1),10),
    ('tariff','quotation',(SELECT id FROM quotation ORDER BY id LIMIT 1),9),
    ('faq','draft',(SELECT id FROM inquiry_draft ORDER BY id LIMIT 1),6),
    ('talking_point','search',NULL,1),
    ('clause_template','quotation',(SELECT id FROM quotation ORDER BY id DESC LIMIT 1),3)
  ) AS v(ktype, ctype, cid, days_ago)
  JOIN knowledge_entry k ON k.type = v.ktype AND k.deleted_at IS NULL;

INSERT INTO knowledge_verification (org_id, entry_id, from_tier, to_tier, action, actor_user_id, reason, created_at)
VALUES
 (1, (SELECT id FROM knowledge_entry WHERE type='faq'), 'unverified','pending','submit',
     (SELECT id FROM icap_user WHERE username='ailing'),'补充 MOQ 来源：产品部规格书 V2.1', now()-interval '9 days'),
 (1, (SELECT id FROM knowledge_entry WHERE type='faq'), 'pending','verified','approve',
     (SELECT id FROM icap_user WHERE username='lisi'),'已比对报价模板与 MOQ 一致', now()-interval '7 days'),
 (1, (SELECT id FROM knowledge_entry WHERE type='rebate'), 'pending','unverified','reject',
     (SELECT id FROM icap_user WHERE username='lisi'),'返点比例未得到商务部正式发文确认，退回补充证据', now()-interval '5 days'),
 (1, (SELECT id FROM knowledge_entry WHERE type='value_point'), 'unverified','pending','submit',
     (SELECT id FROM icap_user WHERE username='ailing'),'挂接质量月报作为证据链', now()-interval '2 days');

-- =============================================================================
-- 24.9 预警与建议卡（M4-06）：预置五类待确认卡，覆盖全部建议动作类型。
--     仅预提示：采纳前不产生任何业务动作；标题/证据与 generate() 规则扫描同口径。
--     person 引用均为 person(id) 体系（zhangsan=5 张三、liushi=13 刘十、zhengshiyi=14 郑十一）。
-- =============================================================================
INSERT INTO advisory (org_id, kind, ref_type, ref_id, ref_key, ref_label, title, detail, confidence, suggested_action, action_payload, status, created_at)
SELECT 1, v.kind, v.ref_type, r.ref_id, r.ref_key,
       v.ref_label, v.title, v.detail::jsonb, v.conf, v.action,
       replace(v.payload, '{inq}', coalesce((SELECT id FROM inquiry WHERE external_ref = split_part(v.anchor,'|',2))::text, 'null'))::jsonb,
       'pending', now() - (v.hours_ago || ' hours')::interval
  FROM (VALUES
 ('sla_breach','inquiry','DEMO-4007|DEMO-4007',
  '询盘（WhatsApp 商务号 · C 级 · 归属 郑十一）',
  '询盘 首响已超时（归属人未发出首响），建议催办跟进',
  '{"overdueWorkHours":6,"threshold":"24 工作小时（M6-06 分档）","source":"inquiry.sla_due_at × 工作日历（M6-06）"}',
  0.90,'followup_prompt','{"inquiryId":{inq}}',2),
 ('stage_stall','inquiry','DEMO-4014|DEMO-4014',
  '询盘（S5 线索跟进·三次跟进 · 归属 郑十一）',
  '询盘 在 S5-3 三次跟进 停滞超阈值，建议改派轻负载候选',
  '{"stage":"S5","subStage":"S5-3","elapsedWorkHours":90,"warningWorkHours":63,"criticalWorkHours":126,"source":"inquiry.stage_entered_at × 停滞阈值（PRD 4.2）","note":"演示预置：展示改派建议形态"}',
  0.80,'reassign','{"inquiryId":{inq},"targetPersonId":13,"targetName":"刘十"}',5),
 ('load_imbalance','person','liushi|DEMO-4002',
  '刘十（私海负载偏高）',
  '刘十 私海负载接近上限，建议将其最久未推进的询盘回收公海',
  '{"currentLoad":5,"loadCap":6,"ratio":0.83,"threshold":"≥0.85（M6-05 上限）","source":"ownership 私海计数 × assign_profile.load_cap","note":"演示预置：展示回收建议形态"}',
  0.75,'recall','{"inquiryId":{inq}}',9),
 ('win_rate_drop','org','win-rate|DEMO-4013',
  '全公司（近 30 天）',
  '近 30 天赢单率偏低，建议对定价与竞品情报做价格评审',
  '{"won":1,"lost":4,"winRate":0.2,"threshold":"赢单率 ≥0.3（PRD 4.3 预警口径）","source":"funnel_event 阶段事件（近 30 天）"}',
  0.60,'price_review','{"inquiryId":{inq}}',26),
 ('channel_quality','channel','linkedin|DEMO-4012',
  'LinkedIn 私信（近 14 天）',
  'LinkedIn 私信 近 14 天拦截率偏高，建议评审该渠道采集/过滤规则',
  '{"total":5,"rejected":3,"ratio":0.6,"threshold":"rejected 占比 ≥0.5（PRD 4.3）","source":"inquiry.status 按渠道聚合（近 14 天）"}',
  0.65,'rule_review','{"inquiryId":{inq}}',30)
  ) AS v(kind, ref_type, anchor, ref_label, title, detail, conf, action, payload, hours_ago)
 CROSS JOIN LATERAL (
   SELECT CASE v.ref_type
            WHEN 'inquiry'  THEN (SELECT id FROM inquiry WHERE external_ref = split_part(v.anchor,'|',1))
            WHEN 'person'   THEN (SELECT person_id FROM icap_user WHERE username = split_part(v.anchor,'|',1))
            ELSE NULL
          END AS ref_id,
          CASE WHEN v.ref_type IN ('channel','org') THEN split_part(v.anchor,'|',1) ELSE NULL END AS ref_key
     ) r
 WHERE NOT EXISTS (
   SELECT 1 FROM advisory a
    WHERE a.org_id=1 AND a.kind=v.kind AND a.ref_type=v.ref_type
      AND coalesce(a.ref_id,0)=coalesce(r.ref_id,0)
      AND coalesce(a.ref_key,'')=coalesce(r.ref_key,'')
      AND a.status='pending' AND a.deleted_at IS NULL
 );

COMMIT;

-- =============================================================================
-- 25. 派生：重建用户闭包 + 刷新漏斗物化视图（需在事务外，以 owner 身份）
-- =============================================================================
SELECT build_user_closure(1);
REFRESH MATERIALIZED VIEW mv_funnel_stage;

-- 输出核对
SELECT 'icap_user' AS t, count(*) FROM icap_user WHERE deleted_at IS NULL
UNION ALL SELECT 'icap_user_role', count(*) FROM icap_user_role
UNION ALL SELECT 'collection_source', count(*) FROM collection_source
UNION ALL SELECT 'assign_profile', count(*) FROM assign_profile
UNION ALL SELECT 'customer', count(*) FROM customer WHERE deleted_at IS NULL
UNION ALL SELECT 'contact', count(*) FROM contact WHERE deleted_at IS NULL
UNION ALL SELECT 'ownership', count(*) FROM ownership WHERE deleted_at IS NULL
UNION ALL SELECT 'inquiry', count(*) FROM inquiry WHERE deleted_at IS NULL
UNION ALL SELECT 'funnel_event', count(*) FROM funnel_event
UNION ALL SELECT 'quotation', count(*) FROM quotation WHERE deleted_at IS NULL
UNION ALL SELECT 'sample_record', count(*) FROM sample_record WHERE deleted_at IS NULL
UNION ALL SELECT 'knowledge_entry', count(*) FROM knowledge_entry WHERE deleted_at IS NULL
UNION ALL SELECT 'background_report', count(*) FROM background_report
UNION ALL SELECT 'inquiry_draft', count(*) FROM inquiry_draft WHERE deleted_at IS NULL
UNION ALL SELECT 'review_queue(open)', count(*) FROM review_queue WHERE closed_at IS NULL
UNION ALL SELECT 'work_calendar', count(*) FROM work_calendar WHERE deleted_at IS NULL
UNION ALL SELECT 'inquiry_raw', count(*) FROM inquiry_raw
UNION ALL SELECT 'inquiry_with_raw', count(*) FROM inquiry WHERE raw_id IS NOT NULL AND deleted_at IS NULL
UNION ALL SELECT 'approval_node', count(*) FROM approval_node
UNION ALL SELECT 'assign_rule', count(*) FROM assign_rule
UNION ALL SELECT 'feishu_event', count(*) FROM feishu_event
UNION ALL SELECT 'ferry_task', count(*) FROM ferry_task
UNION ALL SELECT 'outbox_event', count(*) FROM outbox_event
UNION ALL SELECT 'consent_record', count(*) FROM consent_record
UNION ALL SELECT 'send_exception', count(*) FROM send_exception
UNION ALL SELECT 'data_snapshot', count(*) FROM data_snapshot
UNION ALL SELECT 'risk_gate_config', count(*) FROM risk_gate_config
UNION ALL SELECT 'knowledge_reference', count(*) FROM knowledge_reference
UNION ALL SELECT 'knowledge_verification', count(*) FROM knowledge_verification
UNION ALL SELECT 'advisory(pending)', count(*) FROM advisory WHERE status='pending' AND deleted_at IS NULL
UNION ALL SELECT 'mv_funnel_stage', count(*) FROM mv_funnel_stage
ORDER BY 1;

-- 一致性自检：投影与事件流必须一致（下面两句应各返回 0 行，否则 /funnel/reconcile 会重改数据）
SELECT i.id, i.funnel_stage, e.to_stage AS latest_event_stage
  FROM inquiry i
  JOIN LATERAL (SELECT to_stage FROM funnel_event WHERE inquiry_id = i.id ORDER BY created_at DESC, id DESC LIMIT 1) e ON true
 WHERE i.deleted_at IS NULL AND i.funnel_stage IS DISTINCT FROM e.to_stage;

SELECT i.id AS inquiry_without_raw
  FROM inquiry i WHERE i.deleted_at IS NULL AND i.raw_id IS NULL;

-- 阶段跃迁前置门一致性自检（2026-12）：到达 SN = SN 上一环节凭证已齐（与 domain evaluateStageGate 同户口径）。
-- 应返回 0 行：S5+ 缺 approved 背调报告或已发出的首响，S6+ 缺已批准报价单，S7+ 缺寄样登记。
SELECT i.external_ref, i.funnel_stage, x.missing AS stage_gate_missing
  FROM inquiry i
  CROSS JOIN LATERAL (
    SELECT btrim(
        (CASE WHEN EXISTS (SELECT 1 FROM background_report b
                        WHERE b.org_id=i.org_id AND b.inquiry_id=i.id AND b.review_status IN ('approved','overridden'))
              THEN '' ELSE 'diligence,' END)
      || (CASE WHEN EXISTS (SELECT 1 FROM inquiry_draft d
                        WHERE d.org_id=i.org_id AND d.inquiry_id=i.id AND d.deleted_at IS NULL
                          AND d.kind='first_response' AND d.sent_at IS NOT NULL)
              THEN '' ELSE 'firstResponse,' END)
      || (CASE WHEN i.funnel_stage IN ('S6','S7','S8')
                AND NOT EXISTS (SELECT 1 FROM quotation q
                             WHERE q.org_id=i.org_id AND q.inquiry_id=i.id AND q.deleted_at IS NULL AND q.status='approved')
              THEN 'quotation,' ELSE '' END)
      || (CASE WHEN i.funnel_stage IN ('S7','S8')
                AND NOT EXISTS (SELECT 1 FROM sample_record s
                             WHERE s.org_id=i.org_id AND s.inquiry_id=i.id AND s.deleted_at IS NULL)
              THEN 'sample,' ELSE '' END),
      ',') AS missing
  ) x
 WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.funnel_stage IN ('S5','S6','S7','S8') AND x.missing <> ''
 ORDER BY 1;

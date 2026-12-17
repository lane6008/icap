// 跨模块复用的操作/列表定义：枚举取值一律对齐后端 domain 常量，避免前端自造口径。
import type { ActionDef, ColumnDef, ListDef } from '../../pages/ops/types.js';

export const CHANNELS = [
  'alibaba', 'mic', 'globalsources', 'email', 'website', 'whatsapp', 'facebook', 'instagram', 'linkedin', 'card', 'manual', 'feishu_forward',
];
// 数据源登记候选 = 可触达/可采集渠道 + 背调取证专用源（gemini_search 不作为询盘来源或触达通道）。
export const SOURCE_CHANNELS = [...CHANNELS, 'gemini_search'];
// 摆渡业务场景（对齐 domain collection/scenario.ts）：询盘数据采集可定时自动 + 单次手动；背调采集只允许单次手动（后端硬拦）。
export const FERRY_SCENARIOS = ['inquiry_collect', 'background_check'];
export const SCENARIO_LABELS: Record<string, string> = { inquiry_collect: '询盘数据采集', background_check: '背调采集' };
export const TRIGGER_MODE_LABELS: Record<string, string> = { auto: '定时自动', manual: '单次手动' };
export const ACCESS_MODES = ['api', 'imap', 'webhook', 'playwright'];
export const REGIONS = ['cn', 'sg'];
export const HEALTH = ['ok', 'degraded', 'down'];
export const STAGES = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'lost'];
/** S5 商机跟进的三档跟进环节（与后端 domain 口径一致）；仅目标阶段为 S5 时可选。 */
export const SUB_STAGES = ['S5-1', 'S5-2', 'S5-3'];
/** 跟进环节字段：目标阶段选「S5 商机跟进」时必填，其余阶段留空。 */
const SUB_STAGE_FIELD = {
  name: 'toSubStage',
  label: '跟进环节',
  type: 'select' as const,
  options: SUB_STAGES,
  optionsFor: (values: Record<string, unknown>): string[] => (values.toStage === 'S5' ? SUB_STAGES : []),
  hint: '目标阶段选「S5 商机跟进」时必填：首响 / 二次跟进 / 三次跟进（环节间只能相邻推进）；其余阶段留空',
};
export const KNOWLEDGE_TYPES = [
  'product', 'cert', 'faq', 'talking_point', 'value_point', 'clause_template', 'tariff', 'rebate',
];
export const DRAFT_KINDS = ['first_response', 'followup_2', 'followup_3', 'receipt'];
export const PAYMENT_TYPES = ['tt_100_prepay', 'tt_30_70', 'lc_sight', 'lc_usance', 'dp', 'da', 'oa'];
export const PAYMENT_RISKS = ['low', 'low_medium', 'medium', 'high', 'extreme'];
export const DAY_TYPES = ['work', 'rest', 'holiday', 'makeup'];
export const ROLES = [
  'owner', 'gm', 'system_admin', 'ops_specialist', 'ops_supervisor', 'marketing_manager', 'sales_rep', 'sales_supervisor', 'sales_manager',
];
// 角色层级与兼任候选（与 @icap/domain 的 rbac/roles.ts 同源；前端不依赖 domain，故此处镜像，改动须与 domain 同步）：
// 一人 = 1 个主角色 + 至多 2 个兼任；兼任只能取「同部门线且层级更低」的下属角色（全部层级，不限直接下级）。
const ROLE_LEVEL: Record<string, number> = {
  owner: 0, system_admin: 0, gm: 1, marketing_manager: 2, sales_manager: 2, ops_supervisor: 3, sales_supervisor: 3, sales_rep: 4, ops_specialist: 4,
};
const ROLE_LINE: Record<string, 'marketing' | 'sales'> = {
  marketing_manager: 'marketing', ops_supervisor: 'marketing', ops_specialist: 'marketing',
  sales_manager: 'sales', sales_supervisor: 'sales', sales_rep: 'sales',
};
export const MAX_CONCURRENT_ROLES = 2;
/** 主角色可兼任的下属角色清单（高层三角色 owner/gm/system_admin 不限部门线）；键序即层级序。 */
export function concurrentRoleOptions(role: unknown): string[] {
  const base = typeof role === 'string' ? ROLE_LEVEL[role] : undefined;
  if (base === undefined) return [];
  const line = typeof role === 'string' ? ROLE_LINE[role] : undefined;
  return Object.keys(ROLE_LEVEL).filter((x) => ROLE_LEVEL[x]! > base && (line === undefined || ROLE_LINE[x] === line));
}
const CONCURRENT_HINT = `可兼任主角色管辖线内的下属角色（全部层级），最多 ${MAX_CONCURRENT_ROLES} 个，如市场部经理兼运营主管+运营专员；兼任角色自带的 deny 护栏会按「deny 优先」收紧该能力`;
export const DUTY_TAGS = ['finance', 'legal', 'tech'];
export const CONSENT_STATES = ['granted', 'withdrawn', 'unknown'];
export const AUTHZ = ['allow', 'ask', 'deny'];
export const TIERS = ['info', 'commit'];
export const LEVELS = ['A', 'B', 'C', 'D'];

/**
 * 有效询盘审核方式三态（M2-01），列值只写这三个词，不加任何多余后缀：
 * ai=AI判定 / pending=转人工（待审核状态：存在未闭环人工判断队列项）/
 * manual=改判（人工判定后的状态，权威信号 = inquiry.triage.adjudication）。
 */
export const REVIEW_MODE_LABELS: Record<string, string> = {
  ai: 'AI判定',
  pending: '转人工',
  manual: '改判',
};

/**
 * 有效询盘列表列：只留主要字段 + 当前进行状态 + 审核/分派责任人。
 * 「当前状态」列显示结果值（与阶段名一一对应：S1已采集 / S2待审核 / S3待分派 / S4背调未通过 /
 * S5已二次跟进 / S6已报价 / S7已寄样 / S8已成交 / S5已丢单 …），由后端按阶段 + 三道关状态 + 归属 +
 * 背调结论 + 丢单前阶段派生；「超时预警」列显示还没执行的下一步环节（阶段名），两列分工不重复。
 * 宽度纪律：表格是固定布局（列宽按声明值分配，总宽恒等于容器宽度），**每一列都必须给 width**——
 * 未给 width 的列会吃掉「容器宽 − 其余列宽之和」，一旦其余列预算超过容器宽度就被压成 0，
 * 文字逐字竖排（曾导致 M2 列表「主题」列错乱）。新增列时须同步复核总预算。
 */
export const INQUIRY_COLUMNS: ColumnDef[] = [
  { key: 'id', label: '询盘编号', width: 70 },
  { key: 'channel', label: '渠道', width: 90 },
  // eslint-disable-next-line icap/no-raw-time-constants -- 60 为表格列宽（px），非时间常量
  { key: 'level', label: '等级', status: true, width: 60 },
  { key: 'current_status', label: '当前状态', status: true, width: 130 },
  // 超时预警：文案写明还没执行的下一步环节（阶段名）将超时或已超时（M6 超时规则配置口径）；配色取自同行的等级字段
  { key: 'stage_timeout', label: '超时预警', toneKey: 'stage_timeout_level', width: 180 },
  { key: 'review_mode', label: '审核方式', status: true, width: 90, labels: REVIEW_MODE_LABELS },
  { key: 'reviewer', label: '审核人', width: 90 },
  { key: 'assigner', label: '分派人', width: 80 },
  { key: 'owner_name', label: '归属人', width: 80 },
  { key: 'created_at', label: '入库时间', width: 120 },
];

// ── 询盘 / 漏斗 / 分派 ─────────────────────────────
/** 全量阶段推进/回退（销售转化 M3 用）；M2 市场部不提供阶段推进行操作，只做三道关与分派。 */
export const ACT_ADVANCE_STAGE: ActionDef = {
  key: 'advance',
  label: '推进/回退阶段',
  when: '唯一改阶段路径：提交带原因的事件后自动投影，阶段不可直写',
  path: '/funnel/event/:id',
  fields: [
    { name: 'toStage', label: '目标阶段', type: 'select', options: STAGES, required: true },
    SUB_STAGE_FIELD,
    { name: 'reason', label: '原因', type: 'textarea', required: true, hint: '写入事件流留痕；跳级/回退须说明理由' },
  ],
  submitText: '提交事件',
};

/**
 * 销售线阶段推进/退回（M3 转化漏斗线索列表用）：候选覆盖 S1-S8，丢单仍走「赢单」页的「标记丢单」。
 * 后端口径：只允许相邻推进 + 跳级 S6→S8 / S5→S8，回退仅 S6→S5（落 S5-3 三次跟进）、S7→S6，其余回退会被拒并提示。
 * S5 商机跟进内三档跟进环节（首响 / 二次跟进 / 三次跟进）只能相邻推进。
 */
export const ACT_ADVANCE_STAGE_SALES: ActionDef = {
  key: 'advance',
  label: '阶段推进/退回',
  when: '唯一改阶段路径：提交带原因的事件后自动投影，阶段不可直写；丢单请到「赢单」页标记',
  path: '/funnel/event/:id',
  fields: [
    { name: 'toStage', label: '目标阶段', type: 'select', options: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'], required: true },
    SUB_STAGE_FIELD,
    {
      name: 'reason',
      label: '原因',
      type: 'textarea',
      required: true,
      hint: '写入事件流留痕；跳级须说明理由；回退仅允许 S6→S5、S7→S6，其余回退会被拒',
    },
  ],
  submitText: '提交事件',
};

export const ACT_ASSIGN_ROW: ActionDef = {
  key: 'assign',
  label: '分派',
  when: '按区域/产品线/语言智能分派；无可用候选人自动入公海',
  path: '/assign/inquiry/:id',
  submitText: '执行分派',
};

export const ACT_REASSIGN_ROW: ActionDef = {
  key: 'reassign',
  label: '改派',
  when: '主管把询盘改派给指定人员（归属与投影同事务同步）',
  path: '/assign/reassign/:id',
  fields: [{ name: 'toPersonId', label: '目标人员编号', type: 'number', required: true }],
  submitText: '改派',
};

export const ACT_RELEASE_ROW: ActionDef = {
  key: 'release',
  label: '释放回公海',
  path: '/assign/release/:id',
  danger: true,
  confirm: '释放后该询盘回到公海，可被他人认领。确认释放？',
  submitText: '释放',
};

export const ACT_CLAIM_ROW: ActionDef = {
  key: 'claim',
  label: '认领',
  when: '受负载上限约束；撞单（他人私海）会被拦截',
  path: '/assign/claim/:id',
  submitText: '认领',
};

export const ACT_MANUAL_INQUIRY: ActionDef = {
  key: 'manual',
  label: '手动新增询盘',
  when: '线下渠道（电话/展会）录入，同样强制过过滤/识别/查重三道关',
  path: '/triplegate/manual',
  fields: [
    { name: 'subject', label: '主题' },
    { name: 'body', label: '正文', type: 'textarea', required: true },
    { name: 'lang', label: '语言', placeholder: '语种代码，如 en / zh' },
  ],
  submitText: '录入并过三道关',
};

export const ACT_RECONCILE: ActionDef = {
  key: 'reconcile',
  label: '漏斗对账修复',
  when: '投影与事件流不一致时，按事件流重放修复（幂等）。默认只修最近 5 天内仍有漏斗事件的差异；一条事件都没有的询盘不在扫描范围。',
  path: '/funnel/reconcile',
  fields: [
    {
      name: 'sinceDays',
      label: '修复时间窗（天，默认 5）',
      type: 'number',
      defaultValue: 5,
      hint: '只重放该窗口内仍有漏斗事件的差异询盘；填 0 表示不限时间窗（历史漂移一并修）',
    },
    { name: 'limit', label: '最多修复条数（默认 2000）', type: 'number', hint: '按事件时间倒序取前 N 条差异' },
  ],
  submitText: '执行对账',
};

// ── 采集源 / 台账 ─────────────────────────────
export const ACT_PULL_CHANNEL: ActionDef = {
  key: 'pull',
  label: '主动拉取渠道',
  when: '按渠道拉取一次；未配凭据会明确降级，不静默成功',
  path: '/ingest/pull/:channel',
  queryFields: ['sourceId'],
  fields: [
    { name: 'channel', label: '渠道', type: 'select', options: CHANNELS, required: true },
    { name: 'sourceId', label: '数据源编号（可选）', type: 'number' },
  ],
  submitText: '拉取',
};

export const ACT_REGISTER_SOURCE: ActionDef = {
  key: 'register',
  label: '新增数据源',
  when: '登记采集渠道与接入方式，凭据只存密钥服务引用',
  path: '/ingest/sources',
  fields: [
    { name: 'channelType', label: '渠道', type: 'select', options: SOURCE_CHANNELS, required: true },
    { name: 'label', label: '名称', required: true },
    { name: 'region', label: '区域', type: 'select', options: REGIONS },
    { name: 'accessMode', label: '接入方式', type: 'select', options: ACCESS_MODES, required: true },
    {
      name: 'scenarios',
      label: '业务场景',
      type: 'multiselect',
      options: FERRY_SCENARIOS,
      optionLabels: SCENARIO_LABELS,
      defaultValue: ['inquiry_collect'],
      hint: '勾选该数据源服务的业务场景：询盘数据采集（可定时自动 + 单次手动）/ 背调采集（仅单次手动）；单源可同时属于两个场景',
    },
    { name: 'credentialRef', label: '凭据引用', hint: '仅填密钥服务引用，禁止填明文密钥' },
    { name: 'termsNote', label: '平台条款备注', type: 'textarea' },
  ],
  submitText: '登记数据源',
};

export const ACT_SOURCE_HEALTH_ROW: ActionDef = {
  key: 'health',
  label: '更新健康度',
  path: '/ingest/sources/:id/health',
  fields: [{ name: 'health', label: '健康度', type: 'select', options: HEALTH, required: true }],
  submitText: '保存',
};

// 行内：修改数据源配置（弹窗表单，渠道类型不可改）
export const ACT_EDIT_SOURCE_ROW: ActionDef = {
  key: 'edit',
  label: '修改配置',
  method: 'PATCH',
  path: '/ingest/sources/:id',
  when: '调整名称、区域、接入方式、业务场景、自动采集间隔、凭据引用、合规备注与启用状态（渠道类型不可改）',
  fields: [
    { name: 'label', label: '名称', required: true },
    { name: 'region', label: '区域', type: 'select', options: REGIONS },
    { name: 'accessMode', label: '接入方式', type: 'select', options: ACCESS_MODES },
    {
      name: 'scenarios',
      label: '业务场景',
      type: 'multiselect',
      options: FERRY_SCENARIOS,
      optionLabels: SCENARIO_LABELS,
      hint: '背调采集场景仅允许单次手动发起（在 M3 背调页选源），不会被定时调度自动采集',
    },
    { name: 'pullIntervalMin', label: '自动采集间隔时长（分）', type: 'number', hint: '定时自动采集的间隔时长（每两次采集之间隔多久）；每个渠道单独设置' },
    { name: 'timeoutSec', label: '连接超时（秒）', type: 'number', hint: '调用渠道 API 建立连接的超时时长；超时未响应即判定失败/降级' },
    { name: 'credentialRef', label: '凭据引用', hint: '仅填密钥服务引用，禁止填明文密钥' },
    { name: 'termsNote', label: '平台条款备注', type: 'textarea' },
    { name: 'enabled', label: '启用', type: 'switch' },
  ],
  configFields: ['pullIntervalMin', 'timeoutSec'],
  rowDefaults: {
    label: 'label',
    region: 'region',
    accessMode: 'access_mode',
    termsNote: 'terms_note',
    scenarios: 'scenarios',
    pullIntervalMin: 'config.pullIntervalMin',
    timeoutSec: 'config.timeoutSec',
    enabled: 'enabled',
  },
  submitText: '保存配置',
  // 阿里国际站走专属参数表单（见 ACT_EDIT_SOURCE_ALIBABA）、展会名片走提取字段表单（见 ACT_EDIT_SOURCE_CARD）、
  // 企业邮箱 / Facebook / Instagram / LinkedIn / WhatsApp 走自定义弹窗组件（见 ACT_EDIT_SOURCE_EMAIL / ACT_EDIT_SOURCE_FACEBOOK / ACT_EDIT_SOURCE_INSTAGRAM / ACT_EDIT_SOURCE_LINKEDIN / ACT_EDIT_SOURCE_WHATSAPP）、
  // Gemini 联网搜索走模型/检索参数专属弹窗（见 ACT_EDIT_SOURCE_GEMINI），本通用表单对它们隐藏。
  rowVisible: (row) =>
    row.channel_type !== 'alibaba' &&
    row.channel_type !== 'card' &&
    row.channel_type !== 'email' &&
    row.channel_type !== 'facebook' &&
    row.channel_type !== 'instagram' &&
    row.channel_type !== 'linkedin' &&
    row.channel_type !== 'whatsapp' &&
    row.channel_type !== 'gemini_search',
};

// 阿里国际站开放平台参数选项
const ALIBABA_SIGN_METHODS = ['hmac-sha256', 'sha256', 'md5'];
const ALIBABA_INQUIRY_TYPES = ['tm', 'inquiry', 'rfq'];
const ALIBABA_LANGUAGES = ['en', 'zh', 'es', 'ru', 'pt', 'ja', 'de', 'fr', 'ar'];

// 行内（阿里国际站专属）：修改采集配置——OAuth 凭据 + 接口 + 采集范围，均拆为独立表单框。
export const ACT_EDIT_SOURCE_ALIBABA: ActionDef = {
  key: 'edit-alibaba',
  label: '修改配置',
  method: 'PATCH',
  path: '/ingest/sources/:id',
  when: '阿里国际站开放平台（OAuth 2.0）询盘采集参数；App Secret / Access Token / Refresh Token 为敏感项，保存后不回显，留空即不修改',
  fields: [
    { name: 'label', label: '数据源名称', required: true },
    { name: 'appKey', label: 'App Key', hint: '应用级 client_id，可在开放平台控制台查看' },
    { name: 'appSecret', label: 'App Secret', placeholder: '••••••  已配置则留空不改', hint: '应用级 client_secret，参与签名/换令牌，敏感不回显' },
    { name: 'accessToken', label: 'Access Token', placeholder: '••••••  已配置则留空不改', hint: '卖家授权后的访问令牌（有效期约 2 小时），敏感不回显' },
    { name: 'refreshToken', label: 'Refresh Token', placeholder: '••••••  已配置则留空不改', hint: '用于到期前自动续期，敏感不回显' },
    { name: 'tokenExpireAt', label: 'Token 过期时间', placeholder: '2026-12-11T12:00:00Z', hint: 'ISO 时间，用于提示何时需重新授权/续期' },
    { name: 'sellerAccount', label: '卖家账号（aliId / memberSeq / 子账号）', hint: '多店铺时指定拉取哪个卖家主体的询盘' },
    { name: 'scope', label: 'scope 权限范围', placeholder: '如 en.read,rfq.read', hint: '开放平台已审批的询盘读取权限点' },
    { name: 'apiEndpoint', label: 'API 网关地址', placeholder: 'https://api.alibaba.com/...' },
    { name: 'apiMethod', label: '接口方法名', placeholder: '如 alibaba.enquiry.list' },
    { name: 'signMethod', label: '签名算法', type: 'select', options: ALIBABA_SIGN_METHODS },
    { name: 'inquiryTypes', label: '询盘类型', type: 'multiselect', options: ALIBABA_INQUIRY_TYPES, optionLabels: { tm: 'TM 咨询', inquiry: '站内询盘', rfq: 'RFQ 报价请求' } },
    { name: 'sinceCursor', label: '增量起始时间 / 游标', placeholder: 'ISO 时间或游标值', hint: '只拉该时间之后的新询盘，避免重复' },
    { name: 'site', label: '站点', placeholder: '如 www.alibaba.com' },
    { name: 'language', label: '语言', type: 'select', options: ALIBABA_LANGUAGES },
    { name: 'pullIntervalMin', label: '自动采集间隔时长（分）', type: 'number', hint: '定时自动采集的间隔时长；每个渠道单独设置' },
    { name: 'pageSize', label: '每次拉取条数', type: 'number' },
    { name: 'timeoutSec', label: '连接超时（秒）', type: 'number', hint: '调用开放平台 API 建立连接的超时时长' },
    { name: 'enabled', label: '启用', type: 'switch' },
  ],
  configFields: [
    'appKey', 'appSecret', 'accessToken', 'refreshToken', 'tokenExpireAt', 'sellerAccount', 'scope',
    'apiEndpoint', 'apiMethod', 'signMethod', 'inquiryTypes', 'sinceCursor', 'site', 'language', 'pullIntervalMin', 'pageSize', 'timeoutSec',
  ],
  rowDefaults: {
    label: 'label',
    enabled: 'enabled',
    appKey: 'config.appKey',
    tokenExpireAt: 'config.tokenExpireAt',
    sellerAccount: 'config.sellerAccount',
    scope: 'config.scope',
    apiEndpoint: 'config.apiEndpoint',
    apiMethod: 'config.apiMethod',
    signMethod: 'config.signMethod',
    inquiryTypes: 'config.inquiryTypes',
    sinceCursor: 'config.sinceCursor',
    site: 'config.site',
    language: 'config.language',
    pullIntervalMin: 'config.pullIntervalMin',
    pageSize: 'config.pageSize',
    timeoutSec: 'config.timeoutSec',
  },
  submitText: '保存配置',
  rowVisible: (row) => row.channel_type === 'alibaba',
};

// 行内（企业邮箱专属）：修改配置 = 自定义弹窗组件（统一 IMAP + 密码/授权码，可在弹框内增删多个邮箱；
// 邮箱代收渠道一览为只读，实际识别条件到对应渠道数据源行修改）。
export const ACT_EDIT_SOURCE_EMAIL: ActionDef = {
  key: 'edit-email',
  label: '修改配置',
  path: '/ingest/sources/:id',
  component: 'email-config',
  when: '企业邮箱统一按 IMAP + 密码/授权码 连接；在弹框内可添加/删除多个邮箱账号，并设置自动采集间隔、每次拉取条数、收件文件夹与连接超时（密码为敏感项，保存后不回显，留空即不改）；LinkedIn 等邮箱代收渠道的登记情况在本弹框只读展示',
  rowVisible: (row) => row.channel_type === 'email',
};

// 行内（Facebook 主页私信专属）：修改配置 = 自定义弹窗组件（Webhook 实时接收 + Graph API 主动拉取双配，可增删多个主页）。
export const ACT_EDIT_SOURCE_FACEBOOK: ActionDef = {
  key: 'edit-facebook',
  label: '修改配置',
  path: '/ingest/sources/:id',
  component: 'facebook-config',
  when: 'Facebook 主页私信双配：Webhook 被动实时接收（不参与定时采集）+ Graph API 主动拉取（自动采集间隔与手动拉取时生效）；可添加/删除多个主页（App Secret / Verify Token / Page Access Token 为敏感项，保存后不回显，留空即不改）',
  rowVisible: (row) => row.channel_type === 'facebook',
};

// 行内（Instagram 商务私信专属）：修改配置 = 自定义弹窗组件（Webhook 实时接收 + Graph API 主动拉取双配，可增删多个 IG 专业账号）。
export const ACT_EDIT_SOURCE_INSTAGRAM: ActionDef = {
  key: 'edit-instagram',
  label: '修改配置',
  path: '/ingest/sources/:id',
  component: 'instagram-config',
  when: 'Instagram 商务私信双配：Webhook 被动实时接收（不参与定时采集）+ Graph API 主动拉取（自动采集间隔与手动拉取时生效）；可添加/删除多个 Instagram 专业账号（App Secret / Verify Token / 访问令牌为敏感项，保存后不回显，留空即不改）',
  rowVisible: (row) => row.channel_type === 'instagram',
};

// 行内（LinkedIn 站内沟通专属）：修改配置 = 自定义弹窗组件（采集方式四选一，默认「消息通知邮件转发」）。
// 口径：LinkedIn 与其他渠道一样在数据源列表单列一行，但选「邮件转发」时它只登记通知邮箱与识别条件，
// 不自己连 IMAP（同一邮箱被两个源各拉一次会因幂等键含 channel 而重复入库），实际拉取由企业邮箱源统一执行；
// 企业邮箱弹窗内的「邮箱代收渠道一览」即按本源派生，只读展示。
export const ACT_EDIT_SOURCE_LINKEDIN: ActionDef = {
  key: 'edit-linkedin',
  label: '修改配置',
  path: '/ingest/sources/:id',
  component: 'linkedin-config',
  when: 'LinkedIn 站内沟通按「采集方式」四选一：消息通知邮件转发（推荐，只登记通知邮箱与识别条件，由企业邮箱源代拉）/ 官方 Lead Sync / 第三方消息 API / 浏览器自动化（Client Secret / 邮箱密码 / 访问令牌为敏感项，保存后不回显，留空即不改）',
  rowVisible: (row) => row.channel_type === 'linkedin',
};

// 行内（WhatsApp 商务号专属）：修改配置 = 自定义弹窗组件（Cloud API 真实字段：Meta 应用 + WABA + 号码池 + Webhook）。
// 口径：Cloud API 不提供读取收件箱的接口，客户来信只能由 Meta Webhook 推送入站，故 Webhook 为唯一入站通道；
// 「主动补拉」仅用于回补媒体/送达状态与漏收，不参与常规定时采集。一个数据源行可挂多个号码（config.numbers，号码池轮换）。
export const ACT_EDIT_SOURCE_WHATSAPP: ActionDef = {
  key: 'edit-whatsapp',
  label: '修改配置',
  path: '/ingest/sources/:id',
  component: 'whatsapp-config',
  when: 'WhatsApp Business Platform（Cloud API）配置：Meta 应用凭据 + WhatsApp 商业账号（WABA）+ Webhook 实时接收（唯一入站通道）+ 客服窗口/媒体下载 + 号码池；可添加/删除多个号码（App Secret / 访问令牌 / Verify Token 为敏感项，保存后不回显，留空即不改）',
  rowVisible: (row) => row.channel_type === 'whatsapp',
};


// 行内（展会名片专属）：修改配置 = 设置名片提取字段（决定解析/展示/可编辑的字段集）。
const CARD_FIELDS = ['姓名', '公司', '职位', '电话', '手机', '邮箱', '微信', '地址', '网站', '国家/地区', '部门', '传真'];
export const ACT_EDIT_SOURCE_CARD: ActionDef = {
  key: 'edit-card',
  label: '修改配置',
  method: 'PATCH',
  path: '/ingest/sources/:id',
  when: '设置展会名片需提取的字段（手动拉取解析时会按此生成可编辑表单）；名称与启用状态一并维护',
  fields: [
    { name: 'label', label: '数据源名称', required: true },
    { name: 'extractFields', label: '名片提取字段', type: 'multiselect', options: CARD_FIELDS, hint: '选中的字段将作为名片解析与可编辑表单的字段集' },
    { name: 'maxImages', label: '单次最多图片数', type: 'number', hint: '手动拉取一次可添加的名片图片上限' },
    { name: 'enabled', label: '启用', type: 'switch' },
  ],
  configFields: ['extractFields', 'maxImages'],
  rowDefaults: {
    label: 'label',
    enabled: 'enabled',
    extractFields: 'config.extractFields',
    maxImages: 'config.maxImages',
  },
  submitText: '保存配置',
  rowVisible: (row) => row.channel_type === 'card',
};

// 行内（展会名片专属）：手动拉取 = 拖拉本地图片→解析→可编辑→确认采集（自定义弹窗组件，非通用表单/直执）。
export const ACT_CARD_PULL_ROW: ActionDef = {
  key: 'pull-card',
  label: '手动拉取',
  path: '/ingest/card/ingest',
  component: 'card-pull',
  when: '添加本地名片图片（可拖拉），解析提取字段后可修改，确认采集入库',
  rowVisible: (row) => row.channel_type === 'card',
};

// 行内（背调新增数据源专属）：Gemini 联网搜索模型与检索参数（敏感项 apiKey 不回显、留空即不改）。
export const ACT_EDIT_SOURCE_GEMINI: ActionDef = {
  key: 'edit-gemini',
  label: '修改配置',
  path: '/ingest/sources/:id',
  component: 'gemini-config',
  when: 'Google Gemini + Google Search grounding 联网检索参数：模型 / 端点 / API Key / 检索接地 / 超时 / 最大输出 / 语种，并在此维护业务场景',
  rowVisible: (row) => row.channel_type === 'gemini_search',
};

// 行内（测试摆渡）：不弹窗，直接对已配好的境外源做一次通道自测。
// 口径：业务用户与管理员都不人工发起摆渡 —— 询盘采集由定时调度自动入队，背调取证由「发起背调」自动联动；
// 本按钮只验证通道配置能否跑通：后端先做硬口径校验，再入队一条 tasks/probe/ 样本探测任务（出境清单为空）。
// 境内（region='cn'）源本地直连、不涉及跨境摆渡，不显示本入口（后端同口径硬拦）。
export const ACT_FERRY_PROBE_ROW: ActionDef = {
  key: 'ferry-probe',
  label: '测试摆渡',
  method: 'POST',
  path: '/ferry/probe/:id',
  direct: true,
  adminOnly: true,
  confirmText: '确认用该数据源做一次摆渡通道自测？只下发探测任务，不会采集或出境任何真实客户数据。',
  rowVisible: (row) => row.region === 'sg',
  resultToast: (d) => {
    const r = (d ?? {}) as { taskId?: string; ready?: boolean; warnings?: string[]; code?: string; message?: string };
    if (!r.taskId) return { type: 'error', text: r.message ? `自测未发起：${r.message}` : '自测未发起：未返回任务编号' };
    const miss = Array.isArray(r.warnings) ? r.warnings.filter(Boolean).slice(0, 3).join('；') : '';
    if (!r.ready) return { type: 'warning', text: `已入队自测任务 ${r.taskId}；通道尚未就绪（${miss || '存在未录入项'}），仅登记口径不会投递真实数据` };
    return { type: 'success', text: `已入队自测任务 ${r.taskId}（通道配置校验通过）` };
  },
};

// 行内：手动拉取（不弹窗，直接执行 + 成功/失败提示）
export const ACT_PULL_SOURCE_ROW: ActionDef = {
  key: 'pullrow',
  label: '手动拉取',
  method: 'POST',
  path: '/ingest/pull/:channel_type',
  direct: true,
  confirmText: '确认对该渠道立即拉取一次？',
  directQuery: { sourceId: 'id' },
  // 展会名片走专属多步采集弹窗（ACT_CARD_PULL_ROW）；Gemini 联网搜索为背调取证源，不参与询盘采集，
  // 本行内直执对它们隐藏。
  rowVisible: (row) => row.channel_type !== 'card' && row.channel_type !== 'gemini_search',
  resultToast: (d) => {
    const r = (d ?? {}) as { ingested?: number; degraded?: boolean };
    return r.degraded
      ? { type: 'error', text: '拉取失败：渠道异常或未配置凭据，已降级待重试' }
      : { type: 'success', text: `拉取成功：本次入库 ${r.ingested ?? 0} 条` };
  },
};

export const LIST_SOURCES: ListDef = {
  title: '采集数据源',
  note: '渠道配置、采集间隔与健康度；LinkedIn 等仅以通知邮件形式到达的渠道同样单列一行（「邮箱代收登记型」：只登记通知邮箱与识别条件），实际由企业邮箱源代拉并在入库前按条件改写渠道。采集不需人工发起：境外源按此处配置的间隔定时自动摆渡，背调取证在 M3 发起时自动联动；行内「测试摆渡」仅用于通道配置自测（不产生真实数据出境），境内（广州）源本地直连无需该入口',
  path: '/ingest/sources',
  columns: [
    // eslint-disable-next-line icap/no-raw-time-constants -- 60 为表格列宽（px），非时间常量
    { key: 'id', label: '编号', width: 60 },
    { key: 'channel_type', label: '渠道', width: 110 },
    { key: 'label', label: '名称' },
    { key: 'region', label: '区域', width: 70 },
    { key: 'access_mode', label: '接入方式', width: 100 },
    { key: 'scenario_labels', label: '业务场景', width: 170 },
    { key: 'health', label: '健康度', status: true, width: 90 },
    { key: 'pull_interval_min', label: '自动采集间隔时长（分）', width: 130 },
    { key: 'last_pull_at', label: '上次拉取', width: 150 },
    { key: 'enabled', label: '启用', status: true, width: 70 },
  ],
  rowActions: [
    ACT_EDIT_SOURCE_ROW,
    ACT_EDIT_SOURCE_ALIBABA,
    ACT_EDIT_SOURCE_EMAIL,
    ACT_EDIT_SOURCE_FACEBOOK,
    ACT_EDIT_SOURCE_INSTAGRAM,
    ACT_EDIT_SOURCE_LINKEDIN,
    ACT_EDIT_SOURCE_WHATSAPP,
    ACT_EDIT_SOURCE_CARD,
    ACT_EDIT_SOURCE_GEMINI,
    ACT_PULL_SOURCE_ROW,
    ACT_CARD_PULL_ROW,
    ACT_FERRY_PROBE_ROW,
    ACT_SOURCE_HEALTH_ROW,
  ],
};

// ── 采集台账（M2-03）：原始件仅追加不可删除，但三关结论可人工修正 ───────────
/** 三道关最终结果（列与弹窗摘要行共用，避免两处文案漂移）。 */
const GATE_STATE_LABELS: Record<string, string> = {
  unprocessed: '未过三关',
  passed: '已入有效询盘',
  review: '待人工复核',
  rejected: '废单（可申诉）',
};

// 台账行操作按当前口径只开放「详情」+「改判」，故本常量未挂到 rowActions；
// 若需按新规则重算三关结论，把 ACT_TRIPGATE_ROW 加回 LIST_LEDGER.rowActions 即可。
export const ACT_TRIPGATE_ROW: ActionDef = {
  key: 'process',
  label: '重跑三道关',
  when: '按当前规则重算过滤/识别/查重并回写结论（原始件留痕不变，同渠道原始编号复用既有询盘）',
  path: '/triplegate/process/:rawId',
  submitText: '执行三道关',
  resultTitle: '三道关结果',
};

// 台账行改判：每行都出按钮；已入有效询盘（gate_state=passed）的件虚化不可点，
// 其余状态（未过三关 / 待人工复核 / 废单）可操作。
export const ACT_ADJUDICATE_ROW: ActionDef = {
  key: 'adjudicate',
  label: '改判',
  when: '可分别更正三道关结论（①过滤 / ②识别 / ③查重）并给出最终结论；自己无法判定时选「提交上级判定」，由上级在 4 工作小时内判定',
  path: '/triplegate/raw/:rawId/adjudicate',
  // 改判前先把单子读完：同一弹窗内直接展示原始件正文与三道关结论（只读，不关弹窗）
  detailPath: '/ingest/raw/:rawId',
  detailTitle: '询盘单详情（原文与三关结论只读）',
  rowLabel: [
    { key: 'id', label: '台账编号' },
    { key: 'channel', label: '渠道' },
    { key: 'raw_subject', label: '主题', ellipsis: true },
    { key: 'gate_state', label: '当前结果', status: true, labels: GATE_STATE_LABELS },
  ],
  fields: [
    {
      name: 'gateFilter',
      label: '① 过滤关结论（可不改）',
      type: 'select',
      options: ['pass', 'block'],
      optionLabels: { pass: '放行（未见噪声）', block: '拦截（判为废单）' },
      placeholder: '留空 = 不改',
      hint: '只更正当前结论并留痕；原文与历史判定不会被改写',
    },
    {
      name: 'gateIdentify',
      label: '② 识别关结论（可不改）',
      type: 'select',
      options: ['complete', 'incomplete'],
      optionLabels: { complete: '要素齐备', incomplete: '关键要素缺失' },
      placeholder: '留空 = 不改',
    },
    {
      name: 'gateDedup',
      label: '③ 查重关结论（可不改）',
      type: 'select',
      options: ['new', 'merge', 'review'],
      optionLabels: { new: '新客户（不合并）', merge: '同一客户（合并）', review: '疑似重复（待仲裁）' },
      placeholder: '留空 = 不改',
      hint: '只更正结论并留痕，不触发客户合并动作；需实际合并请走查重复核',
    },
    {
      name: 'to',
      label: '最终结论',
      type: 'select',
      options: ['active', 'rejected', 'escalate'],
      optionLabels: {
        active: '放行入有效询盘',
        rejected: '判为废单（可申诉）',
        escalate: '自己无法判定，提交上级判定',
      },
      required: true,
      hint: '本弹框是「人工判断 → 改判」：提交后该单审核方式变「改判」并记录审核人；挂起等人工判断由 Agent 在判定不了时自动转人工（自动落人工判断队列），无需人工发起',
    },
    {
      name: 'reason',
      label: '修改原因 / 提交说明',
      type: 'textarea',
      required: true,
      placeholder: '例：正文含明确采购量与目的港，①过滤误判为套价，予以放行',
      hint: '必填；改判会追加一条人工审定记录并写入审计事件，原文与历史结论不会被覆写',
    },
  ],
  confirm: '改判会覆盖该询盘当前的三道关结论并留痕（原始件仍不可修改、不可删除）；选「提交上级判定」则不改结论，只落待处理队列。确认提交？',
  submitText: '提交改判',
  resultTitle: '改判结果',
  // 每行都显示；已入有效询盘的件不再允许在台账改判（更正结论走 M2-01 有效询盘列表）
  rowDisabled: (row) => row.gate_state === 'passed',
  disabledHint: '该件已入有效询盘，不能在台账改判；如需更正结论请到 M2-01 有效询盘列表',
};

/**
 * 行内改判（有效询盘行口径）：写接口与弹窗内详情都按该行的原始件编号 raw_id 取值。
 * 转人工（待审核）行必须可改判——待审核即结论未定，本就等人工判别；
 * 其余已分派线索一律不能改判（后端 409 ALREADY_ASSIGNED），按钮仍显示但虚化不可点。
 */
export const ACT_ADJUDICATE_INQUIRY: ActionDef = {
  key: 'adjudicate',
  label: '改判',
  when: '可分别更正三道关结论（①过滤 / ②识别 / ③查重）并给出最终结论（点「确认改判」）；自己无法判定时点「提交上级审核」，由上级在 4 工作小时内判定',
  path: '/triplegate/raw/:raw_id/adjudicate',
  rowIdKey: 'raw_id',
  // 改判前先把单子读完：同一弹窗内直接展示原始件正文与三道关结论（只读，不关弹窗）
  detailPath: '/ingest/raw/:raw_id',
  detailTitle: '询盘单详情（原文与三关结论只读）',
  rowLabel: [
    { key: 'id', label: '询盘编号' },
    { key: 'channel', label: '渠道' },
    { key: 'level', label: '等级', status: true },
    { key: 'funnel_stage', label: '当前阶段', status: true },
    { key: 'owner_name', label: '归属人' },
  ],
  fields: [
    {
      name: 'gateFilter',
      label: '① 过滤关结论（可不改）',
      type: 'select',
      options: ['pass', 'block'],
      optionLabels: { pass: '放行（未见噪声）', block: '拦截（判为废单）' },
      placeholder: '留空 = 不改',
      hint: '只更正当前结论并留痕；原文与历史判定不会被改写',
    },
    {
      name: 'gateIdentify',
      label: '② 识别关结论（可不改）',
      type: 'select',
      options: ['complete', 'incomplete'],
      optionLabels: { complete: '要素齐备', incomplete: '关键要素缺失' },
      placeholder: '留空 = 不改',
    },
    {
      name: 'gateDedup',
      label: '③ 查重关结论（可不改）',
      type: 'select',
      options: ['new', 'merge', 'review'],
      optionLabels: { new: '新客户（不合并）', merge: '同一客户（合并）', review: '疑似重复（待仲裁）' },
      placeholder: '留空 = 不改',
      hint: '只更正结论并留痕，不触发客户合并动作；需实际合并请走查重复核',
    },
    {
      name: 'to',
      label: '最终结论',
      type: 'select',
      options: ['active', 'rejected'],
      optionLabels: {
        active: '放行入有效询盘',
        rejected: '判为废单（可申诉）',
      },
      required: true,
      hint: '本弹框是「人工判断 → 改判」：点「确认改判」后该单审核方式变「改判」并记录审核人（此时本项必选）；自己无法判定请点「提交上级审核」——此时本项可不选，不改当前结论与等级，只落待处理队列；挂起等人工判断由 Agent 在判定不了时自动转人工，无需人工发起',
    },
    { name: 'level', label: '同时调整等级（可不填）', type: 'select', options: LEVELS, placeholder: '留空 = 不改等级' },
    {
      name: 'reason',
      label: '修改原因 / 提交说明',
      type: 'textarea',
      required: true,
      placeholder: '例：正文含明确采购量与目的港，①过滤误判为套价，予以放行',
      hint: '必填；改判会追加一条人工审定记录并写入审计事件，原文与历史结论不会被覆写',
    },
  ],
  confirm: '点「确认改判」会覆盖该询盘当前的三道关结论并留痕（原始件仍不可修改、不可删除）；点「提交上级审核」不改当前结论与等级，只把该单落「提交上级」待处理队列。',
  submitText: '确认改判',
  resultTitle: '改判结果',
  /** 第二提交按钮：不改结论，只把该单提交上级审核（落待处理队列，由上级在 4 工作小时内判定）。 */
  altSubmit: {
    text: '提交上级审核',
    overrides: { to: 'escalate' },
    successText: '已提交上级审核',
    resultTitle: '提交上级审核结果',
  },
  // 改判按原始件编号定位；个别历史行没有原始件（raw_id 为空）时不渲染该按钮，避免打错对象；
  // 转人工（待审核，review_mode=pending）行一律可操作——待审核就要人工判别；
  // 其余已分派线索按钮仍显示但虚化不可点（后端同口径 409 ALREADY_ASSIGNED）
  rowVisible: (row) => row.raw_id != null,
  rowDisabled: (row) => row.owner_person_id != null && row.review_mode !== 'pending',
  disabledHint: '该线索已分派且已判定，不能改判；改判仅限未分派线索或转人工（待审核）线索',
};

export const LIST_LEDGER: ListDef = {
  title: '采集台账 · 原始件与三道关结果',
  note: '只列原始信息主要字段与三道关的最终结果；台账是原始数据（仅追加留痕，不可改不可删），行操作：详情（看全字段与三道关结论）/ 改判（已入有效询盘的件虚化不可点；未过三关的件改判 = 人工直接放行入有效询盘，不重跑三道关；待人工复核 / 废单可改判）；「采集地域」标明该件是经广州本地直连还是新加坡前置区回传（两者入库后走同一套采集与三道关流程，使用上无差别；人工录入与内部转发没有采集源，该列显示 –）',
  path: '/ingest/raw',
  query: { limit: 50 },
  columns: [
    { key: 'id', label: '台账编号', width: 80 },
    { key: 'channel', label: '渠道', width: 100 },
    { key: 'region', label: '采集地域', status: true, width: 90, labels: { cn: '广州本地', sg: '新加坡前置区' } },
    { key: 'external_ref', label: '渠道原始编号', width: 160, ellipsis: true },
    { key: 'raw_subject', label: '主题', ellipsis: true },
    { key: 'lang', label: '语种', width: 70 },
    { key: 'received_at', label: '客户发出', width: 150 },
    { key: 'ingested_at', label: '入库时间', width: 150 },
    {
      key: 'gate_state',
      label: '三道关结果',
      status: true,
      width: 140,
      labels: GATE_STATE_LABELS,
    },
    { key: 'inquiry_id', label: '关联询盘', width: 90 },
  ],
  detail: { label: '详情', path: '/ingest/raw/:id' },
  // 台账是原始数据：行操作只有「详情」+「改判」；已入有效询盘的件改判虚化不可点
  rowActions: [ACT_ADJUDICATE_ROW],
};

// ── 人员主数据 ─────────────────────────────
/** 账号写能力 identity:user:manage 的持有者（后端另按部门线守卫跨线操作）；职能标签与受托确认人仅 system_admin（adminOnly）。 */
const IDENTITY_MANAGE_ROLES = ['system_admin', 'marketing_manager', 'sales_manager'];

export const LIST_USERS: ListDef = {
  title: '人员列表',
  note: '角色、职能标签与在线状态',
  path: '/identity/users',
  idKey: 'userId',
  search: [
    { name: 'username', label: '账号（模糊）' },
    { name: 'displayName', label: '姓名（模糊）' },
    { name: 'email', label: '邮箱（模糊）' },
    { name: 'role', label: '角色', kind: 'select', options: ROLES },
    { name: 'status', label: '状态', kind: 'select', options: ['active', 'disabled', 'resigned'] },
    { name: 'dutyTag', label: '职能标签', kind: 'select', options: DUTY_TAGS },
  ],
  columns: [
    { key: 'userId', label: '用户编号', width: 70 },
    { key: 'username', label: '账号', width: 120 },
    { key: 'displayName', label: '姓名', width: 120 },
    { key: 'status', label: '状态', status: true, width: 90 },
    { key: 'roles', label: '角色（主＋兼任）' },
    { key: 'dutyTag', label: '职能标签', status: true, width: 90 },
    { key: 'online', label: '在线', status: true, width: 70 },
    { key: 'lastLoginAt', label: '最近登录', width: 150 },
  ],
  detail: { label: '工作统计', path: '/identity/users/:userId/stats' },
  rowActions: [
    {
      key: 'edit',
      label: '修改',
      when: '基本信息（姓名/邮箱/电话）以 person 表为唯一来源不可改；此处只改角色（主 + 兼任）/直属上级（留空=不改）',
      path: '/identity/users/:userId',
      method: 'PATCH',
      roles: IDENTITY_MANAGE_ROLES,
      noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
      rowDefaults: { role: 'primaryRole', concurrentRoles: 'concurrentRoles', managerUserId: 'managerUserId' },
      rowLabel: [
        { key: 'userId', label: '用户编号' },
        { key: 'username', label: '账号' },
        { key: 'displayName', label: '姓名' },
      ],
      fields: [
        { name: 'role', label: '主角色', type: 'select', options: ROLES, hint: '一人一主角色；选定后兼任候选随之收窄' },
        {
          name: 'concurrentRoles',
          label: '兼任角色',
          type: 'multiselect',
          maxSelected: MAX_CONCURRENT_ROLES,
          optionsFor: (v) => concurrentRoleOptions(v.role),
          placeholder: '留空 = 不兼任',
          hint: CONCURRENT_HINT,
        },
        { name: 'managerUserId', label: '直属上级用户编号', type: 'number' },
      ],
      submitText: '保存修改',
    },
    {
      key: 'status',
      label: '启停/离职',
      when: '置为停用状态会立即撤销该账号在途会话',
      path: '/identity/users/:userId/status',
      method: 'PATCH',
      roles: IDENTITY_MANAGE_ROLES,
      noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
      fields: [{ name: 'status', label: '状态', type: 'select', options: ['active', 'disabled', 'resigned'], required: true }],
      submitText: '保存',
    },
    {
      key: 'duty',
      label: '设置职能标签',
      when: '仅系统管理员可写并留痕；清空即撤销',
      path: '/identity/users/:userId/duty-tag',
      method: 'PATCH',
      adminOnly: true, // identity:duty_tag:manage 仅授 system_admin
      fields: [{ name: 'dutyTag', label: '职能标签', type: 'select', options: DUTY_TAGS, placeholder: '留空 = 撤销', emptyAsNull: true }],
      submitText: '保存',
    },
    {
      key: 'delegate',
      label: '登记受托确认人',
      path: '/identity/users/:userId/delegated-confirmer',
      method: 'PATCH',
      adminOnly: true, // identity:delegate:manage 仅授 system_admin
      fields: [{ name: 'delegatedConfirmerId', label: '受托确认人用户编号', type: 'number', emptyAsNull: true, hint: '须 ≠ 本人；清空即撤销' }],
      submitText: '保存',
    },
    {
      key: 'delete',
      label: '删除',
      method: 'DELETE',
      path: '/identity/users/:userId',
      roles: IDENTITY_MANAGE_ROLES,
      noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
      danger: true,
      confirm: '删除为软删（置离职并留痕可审），会立即撤销该账号在途会话。确认删除？',
      submitText: '删除',
    },
  ],
};

export const ACT_CREATE_USER: ActionDef = {
  key: 'create-user',
  label: '开通账号',
  when: '生成一次性临时密码并强制首登改密；明文不落日志',
  path: '/identity/users',
  roles: IDENTITY_MANAGE_ROLES,
  noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
  fields: [
    { name: 'username', label: '账号', required: true },
    { name: 'displayName', label: '姓名', required: true },
    { name: 'email', label: '邮箱' },
    { name: 'role', label: '主角色', type: 'select', options: ROLES, hint: '一人一主角色；如需兼任请在下方选' },
    {
      name: 'concurrentRoles',
      label: '兼任角色',
      type: 'multiselect',
      maxSelected: MAX_CONCURRENT_ROLES,
      optionsFor: (v) => concurrentRoleOptions(v.role),
      placeholder: '留空 = 不兼任',
      hint: CONCURRENT_HINT,
    },
    { name: 'managerUserId', label: '直属上级用户编号', type: 'number' },
  ],
  submitText: '开通',
};

// ── 人员花名册（只读 person 表，按部门线过滤）+ 添加到系统 ───────────
const ENROLL_ROLES_HINT = '主角色默认按 person.job 岗位推导并预填，可改；可再兼同线下属角色（最多 2 个）；仅可授予本部门线内角色';
const ACT_ENROLL_ROW: ActionDef = {
  key: 'enroll',
  label: '添加到系统',
  when: `以 person 为基本信息唯一来源生成账号（username/姓名/邮箱/电话均取自 person），写 icap_user+role；生成一次性临时密码。${ENROLL_ROLES_HINT}`,
  path: '/identity/persons/:personId/enroll',
  method: 'POST',
  rowIdKey: 'personId',
  roles: IDENTITY_MANAGE_ROLES,
  noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
  // 仅未入系统的行显示此按钮（已入系统的在下方“人员列表”管理）
  rowVisible: (row) => row.enrolled !== true,
  rowLabel: [
    { key: 'personId', label: '人员编号' },
    { key: 'realName', label: '姓名' },
    { key: 'username', label: '账号' },
    { key: 'job', label: '岗位' },
    { key: 'deptName', label: '部门' },
  ],
  rowDefaults: { role: 'derivedRole', managerUserId: 'superUserId' },
  fields: [
    { name: 'role', label: '主角色', type: 'select', options: ROLES, required: true, hint: '默认取 person.job 推导，可改' },
    {
      name: 'concurrentRoles',
      label: '兼任角色',
      type: 'multiselect',
      maxSelected: MAX_CONCURRENT_ROLES,
      optionsFor: (v) => concurrentRoleOptions(v.role),
      placeholder: '留空 = 不兼任',
      hint: CONCURRENT_HINT,
    },
    { name: 'managerUserId', label: '直属上级用户编号', type: 'number', hint: '留空=自动取 person.super_id 对应账号（若有）' },
  ],
  submitText: '添加到系统',
  resultTitle: '开通结果（一次性临时密码，仅此次展示）',
};

const PERSON_COLUMNS: ColumnDef[] = [
  { key: 'personId', label: '人员编号', width: 80 },
  { key: 'realName', label: '姓名', width: 110 },
  { key: 'username', label: '账号', width: 120 },
  { key: 'job', label: '岗位', width: 120 },
  { key: 'deptName', label: '部门', width: 110 },
  { key: 'phone', label: '手机', width: 130 },
  { key: 'email', label: '邮箱', ellipsis: true },
  { key: 'accountRoles', label: '已授角色', width: 130 },
  {
    key: 'enrolled',
    label: '入系统',
    status: true,
    width: 90,
    labels: { true: '已入系统', false: '待添加' },
  },
];

/** 花名册列表工厂：line=marketing/sales，后端按部门线过滤 person。仅“待添加”行有「添加到系统」。 */
export function makeListPersons(line: 'marketing' | 'sales'): ListDef {
  return {
    title: line === 'sales' ? '销售部花名册（person 主数据 · 按部门）' : '市场部花名册（person 主数据 · 按部门）',
    note: '仅显示本部门（含下属组）的人员；基本信息只能从只读 person 表查询，未入系统者可点「添加到系统」生成账号（写入 icap_user/role）。',
    path: '/identity/persons',
    query: { line },
    idKey: 'personId',
    columns: PERSON_COLUMNS,
    rowActions: [ACT_ENROLL_ROW],
    emptyText: '该部门线内暂无可添加的人员（或均已入系统）',
  };
}

/**
 * 账号人员列表工厂：line=marketing/sales，后端按部门线过滤 icap_user（角色落在本线内）。
 * M5 市场/销售部人员页用本工厂只显示本部门线人员；系统管理/账号页仍用全局 LIST_USERS。
 */
export function makeListUsers(line: 'marketing' | 'sales'): ListDef {
  return {
    ...LIST_USERS,
    title: line === 'sales' ? '销售部人员列表' : '市场部人员列表',
    note: `仅显示本部门（${line === 'sales' ? '销售' : '市场'}，含下属组）内的账号；角色、职能标签与在线状态。`,
    query: { ...(LIST_USERS.query ?? {}), line },
  };
}

// ── 飞书 / 工作日历 ─────────────────────────────
export const LIST_FEISHU_EVENTS: ListDef = {
  title: '飞书事件留痕',
  note: '仅存摘要 + 回链，不落明文与个人信息',
  path: '/feishu/events',
  query: { limit: 50 },
  columns: [
    { key: 'id', label: '编号', width: 70 },
    { key: 'direction', label: '方向', status: true, width: 80 },
    { key: 'channel', label: '通道', status: true, width: 110 },
    { key: 'kind', label: '类型', status: true, width: 110 },
    { key: 'status', label: '状态', status: true, width: 90 },
    { key: 'content_digest', label: '摘要', ellipsis: true },
    { key: 'error', label: '错误', ellipsis: true },
    { key: 'created_at', label: '时间', width: 150 },
  ],
};

export const LIST_CALENDAR: ListDef = {
  title: '工作日历（SLA 唯一计时基准）',
  note: '逐日维护的具体日期（节假日 / 调休 / 单日时段）优先于「每周工作日」规则；未单独维护的日期一律按每周工作日规则判定工作日 / 休息日与工作时段。',
  path: '/calendar',
  columns: [
    { key: 'date', label: '日期', width: 120 },
    { key: 'dayType', label: '日类型', status: true, width: 100 },
    { key: 'tz', label: '时区', width: 130 },
    { key: 'teamScope', label: '团队范围', width: 110 },
    { key: 'workStart', label: '开始', width: 80 },
    { key: 'workEnd', label: '结束', width: 80 },
  ],
  rowActions: [
    {
      key: 'remove',
      label: '删除',
      path: '/calendar/:date',
      method: 'DELETE',
      rowIdKey: 'date',
      danger: true,
      confirm: '删除后该日不再单独维护，按「每周工作日」规则计时。确认删除？',
      submitText: '删除',
    },
  ],
};

export const ACT_CALENDAR_UPSERT: ActionDef = {
  key: 'calendar-upsert',
  label: '维护日历日',
  when: '节假日/调休/工作时段：SLA 计时、预警与对账全部依赖此基准',
  path: '/calendar',
  fields: [
    { name: 'day', label: '日期', required: true, placeholder: '2026-12-25' },
    { name: 'dayType', label: '日类型', type: 'select', options: DAY_TYPES, required: true },
    { name: 'tz', label: '时区', defaultValue: 'Asia/Shanghai' },
    { name: 'teamScope', label: '团队范围', defaultValue: 'all' },
    { name: 'workStart', label: '工作开始', placeholder: '09:00' },
    { name: 'workEnd', label: '工作结束', placeholder: '18:00' },
    { name: 'note', label: '备注' },
  ],
  submitText: '保存',
};

/**
 * 每周工作日规则（M6-08）：未单独维护的日期按本规则判定工作日 / 休息日与工作时段。
 * 逐日维护的具体日期（节假日 / 调休 / 单日时段）优先；保存即生效（calendar:edit）。
 * 星期序号与后端 week-rule.ts 同源：0=周日 … 6=周六。
 */
const WEEKDAY_OPTIONS = ['1', '2', '3', '4', '5', '6', '0'];
const WEEKDAY_OPTION_LABELS: Record<string, string> = {
  '1': '周一', '2': '周二', '3': '周三', '4': '周四', '5': '周五', '6': '周六', '0': '周日',
};
/** calendar:edit 能力持有者（两经理 + 系统管理员）；老板 / 总经理只有查看权，故不走全开旁路。 */
const CALENDAR_EDIT_ROLES = ['marketing_manager', 'sales_manager', 'system_admin'];

export const ACT_WEEK_RULE: ActionDef = {
  key: 'week-rule',
  label: '设置每周工作日',
  when: '勾选每周哪几天为工作日、其余为休息日，并设上下班时间；未单独维护的日期一律按本规则计时',
  method: 'PATCH',
  path: '/calendar/week-rule',
  defaultsFrom: '/calendar/week-rule',
  roles: CALENDAR_EDIT_ROLES,
  noFullAccess: true,
  fields: [
    {
      name: 'workdays',
      label: '每周工作日',
      type: 'multiselect',
      options: WEEKDAY_OPTIONS,
      optionLabels: WEEKDAY_OPTION_LABELS,
      required: true,
      hint: '勾选＝工作日，未勾选＝休息日；至少保留一个工作日',
    },
    { name: 'workStart', label: '上班时刻', required: true, placeholder: '09:00', hint: '格式 HH:mm，如 09:00' },
    { name: 'workEnd', label: '下班时刻', required: true, placeholder: '18:00', hint: '格式 HH:mm，须晚于上班时刻' },
    { name: 'tz', label: '计时时区', required: true, placeholder: 'Asia/Shanghai', hint: '时区名，如 Asia/Shanghai' },
  ],
  submitText: '保存并生效',
  successText: '每周工作日规则已保存并生效',
  resultTitle: '保存结果（当前每周工作日规则）',
};

export const ACT_SLA_DEADLINE: ActionDef = {
  key: 'deadline',
  label: 'SLA 截止试算',
  when: '验证跨节假日 / 调休的截止时间；未维护年份会返回缺失年份告警',
  path: '/calendar/deadline',
  fields: [
    { name: 'anchor', label: '锚点时间', required: true, placeholder: '2026-12-10T09:00:00+08:00' },
    { name: 'workHours', label: '工作小时数', type: 'number', required: true },
    { name: 'teamScope', label: '团队范围', defaultValue: 'all' },
  ],
  submitText: '试算',
};

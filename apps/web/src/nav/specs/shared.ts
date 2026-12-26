// 跨模块复用的操作/列表定义：枚举取值一律对齐后端 domain 常量，避免前端自造口径。
import type { ActionDef, ColumnDef, FieldDef, ListDef } from '../../pages/ops/types.js';
import { COUNTRIES } from '../countries.js';

const COUNTRY_SELECT_CODES = COUNTRIES.map((c) => c.code);
const COUNTRY_SELECT_LABELS: Record<string, string> = Object.fromEntries(COUNTRIES.map((c) => [c.code, c.name]));
const LANG_SELECT_OPTS = ['zh', 'en', 'de', 'es', 'fr', 'ru', 'pt', 'ja', 'ar'];
const LANG_SELECT_LABELS: Record<string, string> = {
  zh: '中文', en: '英语', de: '德语', es: '西班牙语', fr: '法语', ru: '俄语', pt: '葡萄牙语', ja: '日语', ar: '阿拉伯语',
};

export const CHANNELS = [
  'alibaba', 'mic', 'globalsources', 'email', 'website', 'whatsapp', 'facebook', 'instagram', 'linkedin', 'card', 'manual', 'feishu_forward',
];
// 数据源登记候选 = 可触达/可采集渠道 + 背调取证专用源（gemini_search / customs_data 不作为询盘来源或触达通道）。
export const SOURCE_CHANNELS = [...CHANNELS, 'gemini_search', 'customs_data'];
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
// 角色清单（一人一角色；角色兼任已全面取消，identity 表单不再提供兼任项）：9 角色与 @icap/domain 的 rbac/roles.ts 同源。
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
 * S5已二次跟进 / S6已报价 / S7已寄样 / S8已成交 / S5已输单 …），由后端按阶段 + 三道关状态 + 归属 +
 * 背调结论 + 输单前阶段派生；「超时预警」列显示还没执行的下一步环节（阶段名），两列分工不重复。
 * 宽度纪律：表格是固定布局（列宽按声明值分配，总宽恒等于容器宽度），**每一列都必须给 width**——
 * 未给 width 的列会吃掉「容器宽 − 其余列宽之和」，一旦其余列预算超过容器宽度就被压成 0，
 * 文字逐字竖排（曾导致 M2 列表「主题」列错乱）。新增列时须同步复核总预算。
 */
export const INQUIRY_COLUMNS: ColumnDef[] = [
  { key: 'id', label: '询盘编号', width: 70 },
  { key: 'channel', label: '渠道', width: 90 },
  // eslint-disable-next-line icap/no-raw-time-constants -- 60 为表格列宽（px），非时间常量
  { key: 'level', label: '等级', status: true, width: 60 },
  // 标品/非标：取该询盘最新一版报价单的 product_type（后端 listValid 输出 quotation_product_type），无报价单时为空（–）
  { key: 'quotation_product_type', label: '标品/非标', status: true, width: 90, labels: { standard: '标准品', non_standard: '非标' } },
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
 * 销售线阶段推进/退回（M3 转化漏斗线索列表用）：候选覆盖 S1-S8，输单仍走「赢单」页的「标记输单」。
 * 后端口径：只允许相邻推进 + 跳级 S6→S8 / S5→S8，回退仅 S6→S5（落 S5-3 三次跟进）、S7→S6，其余回退会被拒并提示。
 * S5 商机跟进内三档跟进环节（首响 / 二次跟进 / 三次跟进）只能相邻推进。
 */
export const ACT_ADVANCE_STAGE_SALES: ActionDef = {
  key: 'advance',
  label: '阶段推进/退回',
  when: '唯一改阶段路径：提交带原因的事件后自动投影，阶段不可直写；输单请到「赢单」页标记',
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

/** 启用系统账号下拉（含 deptId 部门去重）：供「先选部门再选人员」通用复用，登录态即可读。 */
export const USER_OPTIONS = { path: '/system/signers/user-options', valueKey: 'value', labelKey: 'name' };
export const USER_DEPT_OPTIONS = { path: '/system/signers/user-options', valueKey: 'deptId', labelKey: 'department', dedupe: true };
const ASSIGN_DEPT_OPTIONS = { path: '/assign/candidates', valueKey: 'dept_id', labelKey: 'dept_name', dedupe: true };

export const ACT_REASSIGN_ROW: ActionDef = {
  key: 'reassign',
  label: '改派',
  when: '主管先选部门再选人员改派询盘（归属与投影同事务同步）',
  path: '/assign/reassign/:id',
  closeOnSuccess: true, // 改派即终态：回体只有「主管改派」理由串，无回读价值，归属人看列表刷新即可
  fields: [
    { name: 'toDeptId', label: '目标部门', type: 'select', required: true, noSubmit: true, optionsFrom: ASSIGN_DEPT_OPTIONS, placeholder: '请先选择部门' },
    { name: 'toPersonId', label: '目标人员', type: 'select', required: true, valueAsNumber: true, optionsFrom: { path: '/assign/candidates', valueKey: 'person_id', label: (r) => String(r.real_name ?? r.person_id), deptField: 'toDeptId', deptKey: 'dept_id' }, placeholder: '请先选择部门，再选目标人员' },
  ],
  submitText: '改派',
};

/** 「先选部门再选上级」字段组：部门字段仅前端筛选（noSubmit），上级字段提交数值型 icap_user.id。 */
function managerCascadeFields(hint: string, clearAsNull: boolean): FieldDef[] {
  return [
    { name: 'managerDeptId', label: '上级所在部门', type: 'select', noSubmit: true, optionsFrom: USER_DEPT_OPTIONS, placeholder: '请先选择上级所在部门', hint: '切换或清空部门会同步清空已选上级，需在新部门下重新选择' },
    { name: 'managerUserId', label: '直属上级', type: 'select', valueAsNumber: true, emptyAsNull: clearAsNull || undefined, optionsFrom: { ...USER_OPTIONS, deptField: 'managerDeptId' }, placeholder: '先选部门，再选直属上级', hint },
  ];
}

export const ACT_RELEASE_ROW: ActionDef = {
  key: 'release',
  label: '回收到公海',
  path: '/assign/release/:id',
  danger: true,
  closeOnSuccess: true, // 后端只返 {ok:true}：回收完成即刷列表，不需留在弹窗看结果
  confirm: '回收后该询盘回到公海，可被他人认领。确认回收？',
  submitText: '回收',
};

export const ACT_CLAIM_ROW: ActionDef = {
  key: 'claim',
  label: '认领',
  when: '受负载上限约束；撞单（他人私海）会被拦截',
  path: '/assign/claim/:id',
  closeOnSuccess: true, // 认领成功即入本人私海，回体无新信息，确认后直接关窗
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
    { name: 'lang', label: '语言', type: 'select', options: LANG_SELECT_OPTS, optionLabels: LANG_SELECT_LABELS, placeholder: '请选择询盘语种（默认按正文识别）' },
    {
      name: 'country',
      label: '国家/地区',
      type: 'select',
      options: COUNTRY_SELECT_CODES,
      optionLabels: COUNTRY_SELECT_LABELS,
      placeholder: '请选择国家或地区（可输入中文搜索）',
      hint: '参与采集过滤的销售地区判定（命中剔除国家则判废单，目标清单非空且不符则转人工）；留空时改按正文中的国家写法与邮箱国家后缀识别',
    },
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
  closeOnSuccess: true, // 后端只回 {id}：新源登记后列表刷新即可见，随后的凭据/参数配置走行内「修改配置」（那个保留弹窗看 warnings）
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
  closeOnSuccess: true, // 后端只返 {ok:true}：健康度是人工标注，保存后看列表健度列刷新即可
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
  // Gemini 联网搜索走模型/检索参数专属弹窗（见 ACT_EDIT_SOURCE_GEMINI），
  // 海关数据走接口接入与提单过滤专属弹窗（见 ACT_EDIT_SOURCE_CUSTOMS），本通用表单对它们隐藏。
  rowVisible: (row) =>
    row.channel_type !== 'alibaba' &&
    row.channel_type !== 'card' &&
    row.channel_type !== 'email' &&
    row.channel_type !== 'facebook' &&
    row.channel_type !== 'instagram' &&
    row.channel_type !== 'linkedin' &&
    row.channel_type !== 'whatsapp' &&
    row.channel_type !== 'gemini_search' &&
    row.channel_type !== 'customs_data',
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
  when: '阿里国际站开放平台授权询盘采集参数；应用密钥、访问令牌、刷新令牌为敏感项，保存后不回显，留空即不修改',
  fields: [
    { name: 'label', label: '数据源名称', required: true },
    { name: 'appKey', label: '应用编号', placeholder: '请输入开放平台应用编号', hint: '在阿里开放平台控制台的应用信息页查看' },
    { name: 'appSecret', label: '应用密钥', placeholder: '••••••  已配置则留空不改', hint: '参与接口签名与令牌换取，敏感信息不回显' },
    { name: 'accessToken', label: '访问令牌', placeholder: '••••••  已配置则留空不改', hint: '卖家授权后的访问凭证（有效期约 2 小时），敏感信息不回显' },
    { name: 'refreshToken', label: '刷新令牌', placeholder: '••••••  已配置则留空不改', hint: '用于访问令牌到期前自动续期，敏感信息不回显' },
    { name: 'tokenExpireAt', label: '令牌过期时间', placeholder: '2026-12-11T12:00:00Z', hint: '标准时间格式示例，用于提示何时需重新授权或续期' },
    { name: 'sellerAccount', label: '卖家账号', hint: '多店铺时指定拉取哪个卖家主体的询盘（可填卖家编号或子账号）' },
    { name: 'scope', label: '接口权限范围', placeholder: '如 en.read,rfq.read', hint: '开放平台固定权限点标识，按平台后台已审批的权限点原样填写，多个用英文逗号分隔' },
    { name: 'apiEndpoint', label: '接口网关地址', placeholder: 'https://api.alibaba.com/...' },
    { name: 'apiMethod', label: '接口方法名', placeholder: '如 alibaba.enquiry.list', hint: '阿里开放平台固定的接口方法标识，按平台文档原样填写' },
    {
      name: 'signMethod',
      label: '签名算法',
      type: 'select',
      options: ALIBABA_SIGN_METHODS,
      optionLabels: { 'hmac-sha256': '安全哈希签名（推荐）', sha256: '哈希摘要签名', md5: '消息摘要签名（旧版）' },
    },
    { name: 'inquiryTypes', label: '询盘类型', type: 'multiselect', options: ALIBABA_INQUIRY_TYPES, optionLabels: { tm: 'TM 咨询', inquiry: '站内询盘', rfq: 'RFQ 报价请求' } },
    { name: 'sinceCursor', label: '增量起始时间 / 游标', placeholder: '如 2026-12-11T00:00:00Z 或平台游标值', hint: '只拉该时间之后的新询盘，避免重复' },
    { name: 'site', label: '站点', placeholder: '如 www.alibaba.com' },
    {
      name: 'language',
      label: '语言',
      type: 'select',
      options: ALIBABA_LANGUAGES,
      optionLabels: { en: '英语', zh: '中文', es: '西班牙语', ru: '俄语', pt: '葡萄牙语', ja: '日语', de: '德语', fr: '法语', ar: '阿拉伯语' },
    },
    { name: 'pullIntervalMin', label: '自动采集间隔时长（分）', type: 'number', hint: '定时自动采集的间隔时长；每个渠道单独设置' },
    { name: 'pageSize', label: '每次拉取条数', type: 'number' },
    { name: 'timeoutSec', label: '连接超时（秒）', type: 'number', hint: '调用开放平台接口建立连接的超时时长' },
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
  when: 'Facebook 主页私信双配：实时回调被动接收（不参与定时采集）+ 平台接口主动拉取（自动采集间隔与手动拉取时生效）；可添加/删除多个主页（应用密钥、回调校验令牌、主页访问令牌为敏感项，保存后不回显，留空即不改）',
  rowVisible: (row) => row.channel_type === 'facebook',
};

// 行内（Instagram 商务私信专属）：修改配置 = 自定义弹窗组件（Webhook 实时接收 + Graph API 主动拉取双配，可增删多个 IG 专业账号）。
export const ACT_EDIT_SOURCE_INSTAGRAM: ActionDef = {
  key: 'edit-instagram',
  label: '修改配置',
  path: '/ingest/sources/:id',
  component: 'instagram-config',
  when: 'Instagram 商务私信双配：实时回调被动接收（不参与定时采集）+ 平台接口主动拉取（自动采集间隔与手动拉取时生效）；可添加/删除多个 Instagram 专业账号（应用密钥、回调校验令牌、访问令牌为敏感项，保存后不回显，留空即不改）',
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
  when: 'LinkedIn 站内沟通按「采集方式」四选一：消息通知邮件转发（推荐，只登记通知邮箱与识别条件，由企业邮箱源代拉）/ 官方线索同步 / 第三方消息接口 / 浏览器自动化（应用密钥、邮箱密码、访问令牌为敏感项，保存后不回显，留空即不改）',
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
  when: 'WhatsApp 商业平台云接口配置：Meta 应用凭据 + WhatsApp 商业账号 + 实时回调接收（唯一入站通道）+ 客服窗口/媒体下载 + 号码池；可添加/删除多个号码（应用密钥、访问令牌、回调校验令牌为敏感项，保存后不回显，留空即不改）',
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
  when: 'Gemini 联网检索参数：模型 / 接口地址 / 接口密钥 / 联网检索接地 / 超时 / 最大输出 / 语种，并在此维护业务场景',
  rowVisible: (row) => row.channel_type === 'gemini_search',
};

// 行内（背调专用数据源专属）：海关提单/关单 API 接入与查询过滤参数（敏感项 apiKey 不回显、留空即不改）。
export const ACT_EDIT_SOURCE_CUSTOMS: ActionDef = {
  key: 'edit-customs',
  label: '修改配置',
  path: '/ingest/sources/:id',
  component: 'customs-config',
  when: '海关数据接口参数：服务商预设（ImportYeti / 腾道 / 通用 REST）/ 接口地址与路径 / 鉴权与密钥 / catalog / 贸易方向与回溯时间窗 / HS 与货代过滤 / 连接超时',
  rowVisible: (row) => row.channel_type === 'customs_data',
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
  rowVisible: (row) => row.region === 'sg' && row.channel_type !== 'customs_data',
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
  // 展会名片走专属多步采集弹窗（ACT_CARD_PULL_ROW）；Gemini 联网搜索与海关数据为背调取证源，不参与询盘采集，
  // 本行内直执对它们隐藏。
  rowVisible: (row) =>
    row.channel_type !== 'card' && row.channel_type !== 'gemini_search' && row.channel_type !== 'customs_data',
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
    { key: 'label', label: '名称', width: 140 },
    { key: 'region', label: '区域', width: 90 },
    { key: 'access_mode', label: '接入方式', width: 110 },
    { key: 'scenario_labels', label: '业务场景', width: 150 },
    { key: 'health', label: '健康度', status: true, width: 90 },
    { key: 'pull_interval_min', label: '自动采集间隔时长（分）', width: 130 },
    { key: 'last_pull_at', label: '上次拉取', width: 140 },
    { key: 'enabled', label: '启用', status: true, width: 90 },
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
        ACT_EDIT_SOURCE_CUSTOMS,
    ACT_PULL_SOURCE_ROW,
    ACT_CARD_PULL_ROW,
    ACT_FERRY_PROBE_ROW,
    ACT_SOURCE_HEALTH_ROW,
  ],
};

// ── 采集台账（M2-02）：原始件仅追加不可删除，但三关结论可人工修正 ───────────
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
  disabledHint: '该件已入有效询盘，不能在台账改判；如需更正结论请到「市场询盘 → 有效询盘列表」',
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
/** 账号写能力 identity:user:manage 的持有者（后端另按部门线守卫跨线操作）；受托确认人仅 system_admin（adminOnly）。 */
const IDENTITY_MANAGE_ROLES = ['system_admin', 'marketing_manager', 'sales_manager'];

/**
 * 行级「详情」：只读弹窗展示该账号全部字段（账号 icap_user / 角色层级 / 只读 person 花名册 / 业务分派画像 / 登录与安全）。
 * 读接口仅需 identity:user:view（9 角色均持有），密码散列属机密列不返回。
 */
export const ACT_USER_DETAIL: ActionDef = {
  key: 'detail',
  label: '详情',
  when: '只读查看该账号全部字段（含只读人员档案基本信息、分派画像与登录安全信息）',
  path: '/identity/users/:userId/detail',
  openDetail: { title: '人员详情（全部字段）', path: '/identity/users/:userId/detail' },
};

/**
 * 「修改」动作工厂：基本信息（姓名/账号/岗位/部门/手机/邮箱）以只读 person 为唯一来源，不进本表单；
 * 其余可改字段全覆盖——角色 / 直属上级 / 状态 / 受托确认人（仅 system_admin 可见可改）/（销售线）业务分派画像。
 * 当前值由 rowDefaults 从列表行预填；数组类画像字段（产品线/语言/候选组）无标量预填源，留空即不改、填写即整体覆盖（现值看「详情」）。
 * line=sales 才开放画像项（市场/运营线不参与分派候选池）；line=any 用于系统管理的全局账号页。
 */
const SALES_REGION_OPTS = ['EMEA', 'NA', 'LATAM', 'APAC', 'CN', 'GLOBAL'];
const SALES_REGION_LABELS: Record<string, string> = { EMEA: '欧洲中东非洲', NA: '北美', LATAM: '拉美', APAC: '亚太', CN: '中国', GLOBAL: '全球' };
const PRODUCT_LINE_OPTS = ['perfume_bottle', 'cosmetic_bottle', 'essential_oil_bottle', 'serum_lotion_bottle', 'airless_bottle', 'shampoo_bottle', 'foam_bottle'];
const PRODUCT_LINE_LABELS: Record<string, string> = {
  perfume_bottle: '香水瓶', cosmetic_bottle: '化妆品瓶', essential_oil_bottle: '精油瓶',
  serum_lotion_bottle: '精华乳液瓶', airless_bottle: '无气瓶', shampoo_bottle: '洗发水瓶', foam_bottle: '泡沫瓶',
};
const GROUP_TAG_OPTS = ['sales1', 'senior', 'junior', 'marketing', 'lead', 'ops'];
const GROUP_TAG_LABELS: Record<string, string> = { sales1: '销售一组', senior: '资深组', junior: '初级组', marketing: '市场部', lead: '组长', ops: '运营组' };

export function makeEditUserAction(line: 'marketing' | 'sales' | 'any'): ActionDef {
  const profileFields: FieldDef[] =
    line === 'sales'
      ? [
          { name: 'region', label: '负责区域', type: 'select', options: SALES_REGION_OPTS, optionLabels: SALES_REGION_LABELS, placeholder: '请选择负责区域', hint: '与分派规则的地域匹配；尚无画像时首次补录必填，不可清空' },
          { name: 'productLines', label: '可承接产品线', type: 'multiselect', options: PRODUCT_LINE_OPTS, optionLabels: PRODUCT_LINE_LABELS, skipEmptyArray: true, placeholder: '请选择产品线（可多选）', hint: '留空=不修改；选择后即整体覆盖现有清单（现值可在「详情」查看）' },
          { name: 'languages', label: '沟通语言', type: 'multiselect', options: LANG_SELECT_OPTS, optionLabels: LANG_SELECT_LABELS, skipEmptyArray: true, placeholder: '请选择沟通语言（可多选）', hint: '留空=不修改；选择后即整体覆盖现有语言清单' },
          { name: 'seniority', label: '资深级', type: 'number', hint: '1 初级 … 5 资深；同负载下高级优先接高价值询盘' },
          { name: 'loadCap', label: '私海负载上限', type: 'number', hint: '活跃询盘上限；需为正整数' },
          { name: 'groupTags', label: '候选组标签', type: 'multiselect', options: GROUP_TAG_OPTS, optionLabels: GROUP_TAG_LABELS, skipEmptyArray: true, placeholder: '请选择候选组（可多选）', hint: '留空=不修改；供定向分派规则按组圈定候选人' },
          { name: 'assignEnabled', label: '参与分派', type: 'switch', hint: '关闭即从候选池剔除（休假/转岗），已持私海不受影响' },
        ]
      : [];
  const rowDefaults: Record<string, string> = {
    role: 'primaryRole',
    managerUserId: 'managerUserId',
    status: 'status',
    ...(line === 'sales' ? { region: 'region', seniority: 'seniority', loadCap: 'loadCap', assignEnabled: 'profileEnabled' } : {}),
  };
  return {
    key: 'edit',
    label: '修改',
    when:
      '基本信息（姓名/账号/岗位/部门/手机/邮箱）以只读人员档案为唯一来源，不在本表单内；以下为本系统可维护的全部字段，已预填当前值。' +
      (line === 'sales' ? '画像类数组字段（产品线/语言/候选组）留空=不改，填写即整体覆盖。' : ''),
    path: '/identity/users/:userId',
    method: 'PATCH',
    closeOnSuccess: true, // 后端只返 {ok:true}：字段由 rowDefaults 从列表行预填，关窗刷新后重开即是最新值（不靠弹窗回显）
    roles: IDENTITY_MANAGE_ROLES,
    noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
    rowDefaults,
    rowLabel: [
      { key: 'userId', label: '用户编号' },
      { key: 'username', label: '账号' },
      { key: 'displayName', label: '姓名' },
    ],
    fields: [
      { name: 'role', label: '角色', type: 'select', options: ROLES, hint: '一人一角色；仅可授予本部门线内角色' },
      ...managerCascadeFields('留空=无直属上级（清空后会重建下级可见范围）', true),
      { name: 'status', label: '状态', type: 'select', options: ['active', 'disabled', 'resigned'], hint: '置为停用/离职会立即撤销该账号在途会话' },
      // 受托确认人不在此维护：0063 起属委托登记后的派生快照（0071 起写源＝M6-09「审批与委托规则」的 won.confirm 委托行），
      //   本页「详情」只读展示，写入口统一收到台账，避免两处写同一语义。
      ...profileFields,
    ],
    submitText: '保存修改',
  };
}

/** 行内启停：无框文字「启/停」即点即切（当前启用点变停用、当前停用点变启用）；离职仍在「修改」表单设置，已离职行虚化。 */
export const ACT_USER_STATUS: ActionDef = {
  key: 'status',
  label: '启/停',
  when: '当前启用时点击改为停用（立即撤销该账号在途会话），当前停用时点击改为启用',
  path: '/identity/users/:userId/status',
  method: 'PATCH',
  direct: true,
  directNoConfirm: true,
  roles: IDENTITY_MANAGE_ROLES,
  noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
  rowDisabled: (row) => row.status === 'resigned',
  disabledHint: '已离职账号不参与启停（如需调整请用「修改」）',
  directBody: (row) => ({ status: row.status === 'disabled' ? 'active' : 'disabled' }),
  resultToast: (_d, row) =>
    row?.status === 'disabled'
      ? { type: 'success', text: '已启用：该账号已恢复启用' }
      : { type: 'success', text: '已停用：已撤销该账号在途会话' },
};

// 原「登记受托确认人」行内入口已迁委托登记（0063 入事件委托页，0071 起再并入 M6-09 台账）：旧路由 /identity/users/:id/delegated-confirmer 下线。

/** 删除账号（软删）。 */
export const ACT_USER_DELETE: ActionDef = {
  key: 'delete',
  label: '删除',
  method: 'DELETE',
  path: '/identity/users/:userId',
  roles: IDENTITY_MANAGE_ROLES,
  noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
  danger: true,
  closeOnSuccess: true, // 删除是终态、返回体无回读价值：确认后立即关窗并刷新列表，不挂「执行结果」
  confirm: '删除为软删（置离职并留痕可审），会立即撤销该账号在途会话。确认删除？',
  submitText: '删除',
};

export const LIST_USERS: ListDef = {
  title: '人员列表',
  note: '角色与在线状态',
  path: '/identity/users',
  idKey: 'userId',
  search: [
    { name: 'username', label: '账号（模糊）' },
    { name: 'displayName', label: '姓名（模糊）' },
    { name: 'email', label: '邮箱（模糊）' },
    { name: 'role', label: '角色', kind: 'select', options: ROLES },
    { name: 'status', label: '状态', kind: 'select', options: ['active', 'disabled', 'resigned'] },
  ],
  columns: [
    { key: 'userId', label: '用户编号', width: 80 },
    { key: 'username', label: '账号', width: 120 },
    { key: 'displayName', label: '姓名', width: 120 },
    { key: 'status', label: '状态', status: true, width: 90 },
    { key: 'roles', label: '角色', width: 130 },
    { key: 'online', label: '在线', status: true, width: 80 },
    { key: 'lastLoginAt', label: '最近登录', width: 160 },
  ],
  detail: { label: '工作统计', path: '/identity/users/:userId/stats' },
  rowActions: [ACT_USER_DETAIL, makeEditUserAction('any'), ACT_USER_STATUS, ACT_USER_DELETE],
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
    { name: 'role', label: '角色', type: 'select', options: ROLES, hint: '一人一角色' },
    ...managerCascadeFields('可选：先选部门再选直属上级，留空=暂不设置', false),
  ],
  submitText: '开通',
};

// ── 人员花名册（只读 person 表，按部门线过滤）+ 添加到系统 ───────────
const ENROLL_ROLES_HINT = '一人一角色；默认按人员岗位自动推导并预填，可改；仅可授予本部门线内角色';

/** 添加到系统动作工厂：line=sales 时追加「业务画像」必填项（区域/产品线/语言/资深级/负载上限），与 M6-05 分派候选池联动；market 不含画像项。 */
export function makeEnrollAction(line: 'marketing' | 'sales'): ActionDef {
  const profileFields: FieldDef[] =
    line === 'sales'
      ? [
          { name: 'region', label: '负责区域', type: 'select', options: SALES_REGION_OPTS, optionLabels: SALES_REGION_LABELS, required: true, placeholder: '请选择负责区域', hint: '与分派规则的地域匹配' },
          { name: 'productLines', label: '可承接产品线', type: 'multiselect', options: PRODUCT_LINE_OPTS, optionLabels: PRODUCT_LINE_LABELS, placeholder: '请选择产品线（可多选）', hint: '可多选，供分派规则按产品线匹配；留空=不限' },
          { name: 'languages', label: '沟通语言', type: 'multiselect', options: LANG_SELECT_OPTS, optionLabels: LANG_SELECT_LABELS, placeholder: '请选择沟通语言（可多选）', hint: '可多选，小语种询盘优先匹配；留空=不限' },
          { name: 'seniority', label: '资深级', type: 'number', required: true, hint: '1 初级 … 5 资深；同负载下高级优先接高价值询盘' },
          { name: 'loadCap', label: '私海负载上限', type: 'number', required: true, hint: '活跃询盘数量上限' },
        ]
      : [];
  return {
    key: 'enroll',
    label: '添加到系统',
    when: `以人员档案为基本信息唯一来源生成账号（登录名、姓名、邮箱、电话均取自人员档案）；生成一次性临时密码。${ENROLL_ROLES_HINT}${line === 'sales' ? '销售岗需同步手动填写业务画像（区域/产品线/语言/资深级/负载上限）。' : ''}`,
    path: '/identity/persons/:personId/enroll',
    method: 'POST',
    rowIdKey: 'personId',
    roles: IDENTITY_MANAGE_ROLES,
    noFullAccess: true, // gm/owner 无 identity:user:manage，不走全开旁路
    // 已入系统的行仍展示按钮但置为虚键不可点（改到下方“人员列表”维护）
    rowDisabled: (row) => row.enrolled === true,
    disabledHint: '该人员已入系统，请在下方人员列表维护',
    rowLabel: [
      { key: 'personId', label: '人员编号' },
      { key: 'realName', label: '姓名' },
      { key: 'username', label: '账号' },
      { key: 'job', label: '岗位' },
      { key: 'deptName', label: '部门' },
    ],
    rowDefaults: { role: 'derivedRole', managerUserId: 'superUserId' },
    fields: [
      { name: 'role', label: '角色', type: 'select', options: ROLES, required: true, hint: '一人一角色；默认按人员岗位自动推导，可改' },
      ...managerCascadeFields('默认带出人员档案直属上级；留空=自动取人员档案中直属上级对应的账号（若有）', false),
      ...profileFields,
    ],
    submitText: '添加到系统',
    resultTitle: '开通结果（一次性临时密码，仅此次展示）',
  };
}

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

/** 花名册列表工厂：line=marketing/sales，后端按部门线过滤 person。仅“待添加”行有「添加到系统」（销售线附业务画像必填项）。 */
export function makeListPersons(line: 'marketing' | 'sales'): ListDef {
  return {
    title: line === 'sales' ? '销售部花名册（person 主数据 · 按部门）' : '市场部花名册（person 主数据 · 按部门）',
    note: '仅显示本部门（含下属组）的人员；基本信息只能从只读 person 表查询，未入系统者可点「添加到系统」生成账号（写入 icap_user/role' + (line === 'sales' ? '，销售岗同步录入业务画像 assign_profile' : '') + '）。',
    path: '/identity/persons',
    query: { line },
    idKey: 'personId',
    columns: PERSON_COLUMNS,
    rowActions: [makeEnrollAction(line)],
    emptyText: '该部门线内暂无可添加的人员（或均已入系统）',
  };
}

/**
 * 账号人员列表工厂：line=marketing/sales，后端按部门线过滤 icap_user（角色落在本线内）。
 * M5 市场/销售部人员页用本工厂只显示本部门线人员；系统管理/账号页仍用全局 LIST_USERS。
 */
export function makeListUsers(line: 'marketing' | 'sales'): ListDef {
  // 角色列去括号；销售线在角色列后插入业务画像列（区域/产品线/语言/资深级/负载上限）。
  const columns: ColumnDef[] = [];
  for (const c of LIST_USERS.columns) {
    columns.push(c.key === 'roles' ? { ...c, label: '角色' } : c);
    if (c.key === 'roles' && line === 'sales') {
      columns.push(
        { key: 'region', label: '负责区域', width: 90 },
        { key: 'productLines', label: '产品线', width: 150 },
        { key: 'languages', label: '语言', width: 110 },
        { key: 'seniority', label: '资深级', width: 70 },
        { key: 'loadCap', label: '负载上限', width: 80 },
      );
    }
  }
  return {
    ...LIST_USERS,
    title: line === 'sales' ? '销售部人员列表' : '市场部人员列表',
    note: `仅显示本部门（${line === 'sales' ? '销售' : '市场'}，含下属组）内的账号；角色与在线状态${line === 'sales' ? '，并展示分派用业务画像' : ''}。行内「详情」看全部字段、「修改」维护本系统可改字段（基本信息以只读 person 为准）。`,
    // M5-01/02 不开放行内「工作统计」入口（工作考评口径不在部门人员页做）；该入口仍保留在 M9-03「权限设置」与 M11-01「应用与身份映射」（两页直接用全局 LIST_USERS）。
    detail: undefined,
    query: { ...(LIST_USERS.query ?? {}), line },
    columns,
    rowActions: [ACT_USER_DETAIL, makeEditUserAction(line), ACT_USER_STATUS, ACT_USER_DELETE],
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

/**
 * 行内「删除」（M6-06-05）：软删该日单独维护记录，回到按「每周工作日」规则计时。
 */
const ACT_CALENDAR_REMOVE: ActionDef = {
  key: 'remove',
  label: '删除',
  path: '/calendar/:date',
  method: 'DELETE',
  rowIdKey: 'date',
  danger: true,
  closeOnSuccess: true, // 删除即终态，成功后直接关窗刷新日历列表
  confirm: '删除后该日不再单独维护，按「每周工作日」规则计时。确认删除？',
  submitText: '删除',
};

/**
 * 行内「修改」（M6-06-05）：除日期外全字段可改。日期 + 团队范围是主键，
 * 改日期等同于「换一天」，故只读锁定（要换日走「标定节假日」新建 + 本行删除）；
 * 提交仍走 POST /calendar 的按日 upsert，同一天重复提交即覆盖（source=manual）。
 */
export const ACT_CALENDAR_EDIT: ActionDef = {
  key: 'calendar-edit',
  label: '修改',
  when: '调整该日的日类型 / 时区 / 团队范围 / 工作时段 / 备注（日期为主键，不可改）',
  method: 'POST',
  path: '/calendar',
  rowIdKey: 'date',
  closeOnSuccess: true,
  rowDefaults: {
    day: 'date',
    dayType: 'dayType',
    tz: 'tz',
    teamScope: 'teamScope',
    workStart: 'workStart',
    workEnd: 'workEnd',
    note: 'note',
  },
  fields: [
    { name: 'day', label: '日期', type: 'date', required: true, readOnly: true, hint: '日期为主键，不可修改；需挪日期请删除本行后重新标定' },
    { name: 'dayType', label: '日类型', type: 'select', options: DAY_TYPES, required: true },
    { name: 'tz', label: '时区', placeholder: 'Asia/Shanghai' },
    { name: 'teamScope', label: '团队范围', placeholder: 'all' },
    { name: 'workStart', label: '工作开始', placeholder: '09:00' },
    { name: 'workEnd', label: '工作结束', placeholder: '18:00' },
    { name: 'note', label: '备注' },
  ],
  submitText: '保存修改',
};

/**
 * 节假日标定（M6-06-01）：选日期标定该日的日类型（节假日 / 调休上班 / 工作日 / 休息日）与单日工作时段。
 * 具体日期优先于每周工作日规则，是全系统 SLA 计时的数据侧基准。
 */
export const ACT_CALENDAR_UPSERT: ActionDef = {
  key: 'calendar-upsert',
  label: '标定节假日',
  when: '选日期标定节假日 / 调休上班 / 单日工作时段：SLA 计时、预警与对账全部依赖此基准',
  path: '/calendar',
  closeOnSuccess: true, // 后端 service 返回 void（回体只有 {ok:true}）：不关窗就会挂一块空的「执行结果」；日历表刷新即见该日
  fields: [
    { name: 'day', label: '日期', type: 'date', required: true, placeholder: '选择日期', hint: '点选日期（YYYY-MM-DD）；已标定过的日期再选同日提交即覆盖' },
    { name: 'dayType', label: '日类型', type: 'select', options: DAY_TYPES, required: true },
    { name: 'tz', label: '时区', defaultValue: 'Asia/Shanghai' },
    { name: 'teamScope', label: '团队范围', defaultValue: 'all' },
    { name: 'workStart', label: '工作开始', placeholder: '09:00' },
    { name: 'workEnd', label: '工作结束', placeholder: '18:00' },
    { name: 'note', label: '备注' },
  ],
  submitText: '保存',
};

export const LIST_CALENDAR: ListDef = {
  title: '工作日历（SLA 唯一计时基准）',
  note: '逐日维护的具体日期（节假日 / 调休 / 单日时段）优先于「每周工作日」规则；未单独维护的日期一律按每周工作日规则判定工作日 / 休息日与工作时段。',
  path: '/calendar',
  // 业务列不声明 width：tableLayout="fixed" 下由 7 个业务列均分扣除「操作」列后的剩余宽度，避免单列吃满剩余空间
  columns: [
    { key: 'date', label: '日期' },
    { key: 'dayType', label: '日类型', status: true },
    { key: 'tz', label: '时区' },
    { key: 'teamScope', label: '团队范围' },
    { key: 'workStart', label: '开始' },
    { key: 'workEnd', label: '结束' },
    { key: 'note', label: '备注' },
  ],
  rowActions: [ACT_CALENDAR_EDIT, ACT_CALENDAR_REMOVE],
};

/**
 * 每周工作日规则（M6-06-02）：未单独维护的日期按本规则判定工作日 / 休息日与工作时段。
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

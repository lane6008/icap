// M5 信息管理：人员主数据（花名册只读 person + 账号/角色/分派画像）+ 客户主数据（导入查重 / 增删改 / 合并仲裁 / 行内 360°）。
import type { ActionDef, FieldDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import { CHANNELS, LEVELS, makeListPersons, makeListUsers } from './shared.js';
import { COUNTRIES } from '../countries.js';

const VALUE_TIERS = ['strategic', 'key', 'normal', 'watch'];
const VALUE_TIER_LABELS: Record<string, string> = { strategic: '战略', key: '重点', normal: '常规', watch: '观察' };

/** 以下枚举与后端 customer.service.ts / 迁移 0067 DB CHECK 一一对应（存码显中，页面不直推码值）。 */
const TRADE_ROLES = ['manufacturer', 'brand', 'trader', 'retail', 'wholesale', 'distributor', 'ecommerce', 'contractor', 'agent', 'end_user', 'other'];
const TRADE_ROLE_LABELS: Record<string, string> = {
  manufacturer: '制造商', brand: '品牌商', trader: '贸易商', retail: '零售商', wholesale: '批发商',
  distributor: '分销/代理', ecommerce: '电商', contractor: '工程商', agent: '代理商', end_user: '终端用户', other: '其他',
};
const EMPLOYEE_SCALES = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'];
const EMPLOYEE_SCALE_LABELS: Record<string, string> = {
  '1-10': '1-10 人', '11-50': '11-50 人', '51-200': '51-200 人', '201-500': '201-500 人', '501-1000': '501-1000 人', '1000+': '1000 人以上',
};
const ANNUAL_REVENUES = ['lt100k', '100k-500k', '500k-1m', '1m-10m', '10m-50m', 'gt50m'];
const ANNUAL_REVENUE_LABELS: Record<string, string> = {
  lt100k: '10 万美元以下', '100k-500k': '10-50 万美元', '500k-1m': '50-100 万美元',
  '1m-10m': '100-1000 万美元', '10m-50m': '1000-5000 万美元', gt50m: '5000 万美元以上',
};
const PURCHASE_CYCLES = ['spot', 'monthly', 'quarterly', 'semiannual', 'annual', 'project'];
const PURCHASE_CYCLE_LABELS: Record<string, string> = {
  spot: '现货即时', monthly: '月度', quarterly: '季度', semiannual: '半年', annual: '年度', project: '项目制',
};
const PAYMENT_TERMS = ['tt', 'lc', 'dp', 'da', 'oa', 'wu', 'paypal'];
const PAYMENT_TERM_LABELS: Record<string, string> = {
  tt: 'T/T 电汇', lc: 'L/C 信用证', dp: 'D/P 付款交单', da: 'D/A 承兑交单', oa: 'O/A 赊销', wu: '西联汇款', paypal: 'PayPal',
};
const INCOTERMS = ['exw', 'fca', 'fob', 'cfr', 'cif', 'dap', 'ddp'];
const INCOTERM_LABELS: Record<string, string> = {
  exw: 'EXW 工厂交货', fca: 'FCA 货交承运人', fob: 'FOB 船上交货', cfr: 'CFR 成本加运费',
  cif: 'CIF 成本保险加运费', dap: 'DAP 目的地交货', ddp: 'DDP 完税交货',
};
const LIFECYCLES = ['lead', 'contacted', 'quoted', 'sampled', 'first_order', 'repeat', 'dormant', 'lost'];
const LIFECYCLE_LABELS: Record<string, string> = {
  lead: '线索', contacted: '已联系', quoted: '已报价', sampled: '已寄样',
  first_order: '首单客户', repeat: '返单客户', dormant: '沉睡', lost: '流失',
};
const COUNTRY_CODES = COUNTRIES.map((c) => c.code);
const COUNTRY_NAME_LABELS: Record<string, string> = Object.fromEntries(COUNTRIES.map((c) => [c.code, c.name]));
/** M5-03 入册状态（迁移 0068）：默认只列已入册（背调通过 / 人工录入），待背调确认的三道关线索需显式筛选。 */
const ADMIT_LABELS: Record<string, string> = { admitted: '已入册', pending: '待背调确认' };

const SALES_REGION_OPTS = ['EMEA', 'NA', 'LATAM', 'APAC', 'CN', 'GLOBAL'];
const SALES_REGION_LABELS: Record<string, string> = { EMEA: '欧洲中东非洲', NA: '北美', LATAM: '拉美', APAC: '亚太', CN: '中国', GLOBAL: '全球' };

/** 完整客户画像表单字段集（新增/修改共用一份定义，避开两处重复维护；必填项由调用处另行限定）。 */
const PROFILE_FIELDS: FieldDef[] = [
  { name: 'industry', label: '行业', placeholder: '如 商超显示器材 / 建材五金', hint: '背调取证可回填；识别不出则留空，不要猜填' },
  { name: 'type', label: '贸易角色', type: 'select', options: TRADE_ROLES, optionLabels: TRADE_ROLE_LABELS, hint: '客户在供应链中的位置，决定报价策略与 MOQ 门槛' },
  { name: 'employeeScale', label: '员工规模', type: 'select', options: EMPLOYEE_SCALES, optionLabels: EMPLOYEE_SCALE_LABELS },
  { name: 'annualRevenue', label: '年营业额', type: 'select', options: ANNUAL_REVENUES, optionLabels: ANNUAL_REVENUE_LABELS, hint: '客户年营业额/年采购规模（美元区间），用于价值档判定' },
  { name: 'foundedYear', label: '成立年份', type: 'number', placeholder: '如 2005', hint: '取工商登记年份，与信用评估联动' },
  { name: 'lifecycleStage', label: '客户生命周期', type: 'select', options: LIFECYCLES, optionLabels: LIFECYCLE_LABELS, hint: '三道关放行自动建档时为「线索」；后续随成交/沉睡人工或系统推进' },
  { name: 'mainProducts', label: '主营产品', type: 'textarea', placeholder: '客户主营的产品线/品类', hint: '与询盘产品比对，用于分派与报价匹配' },
  { name: 'targetMarkets', label: '目标市场', type: 'multiselect', options: COUNTRY_CODES, optionLabels: COUNTRY_NAME_LABELS, hint: '客户自己的销售目的地（多选），与采集过滤规则口径一致' },
  { name: 'purchaseCycle', label: '采购周期', type: 'select', options: PURCHASE_CYCLES, optionLabels: PURCHASE_CYCLE_LABELS, hint: '决定跟进频率与沉睡判定起点' },
  { name: 'paymentTerms', label: '付款方式偏好', type: 'select', options: PAYMENT_TERMS, optionLabels: PAYMENT_TERM_LABELS, hint: '影响报价审批的付款风险档（赊销类需上级复核）' },
  { name: 'incotermPref', label: '贸易条款偏好', type: 'select', options: INCOTERMS, optionLabels: INCOTERM_LABELS },
  { name: 'country', label: '国家', type: 'select', options: COUNTRY_CODES, optionLabels: COUNTRY_NAME_LABELS, placeholder: '请选择国家（可输入中文搜索）' },
  { name: 'region', label: '区域', type: 'select', options: SALES_REGION_OPTS, optionLabels: SALES_REGION_LABELS, placeholder: '请选择所属销售区域' },
  { name: 'city', label: '城市' },
  { name: 'address', label: '公司地址', type: 'textarea' },
  { name: 'website', label: '官网' },
  {
    name: 'socialLinks',
    label: '社媒主页',
    type: 'json',
    jsonMode: 'fields',
    jsonFields: [
      { key: 'linkedin', label: '领英主页链接', placeholder: 'https://www.linkedin.com/company/...' },
      { key: 'facebook', label: '脸书主页链接', placeholder: 'https://www.facebook.com/...' },
      { key: 'instagram', label: '照片墙主页链接', placeholder: 'https://www.instagram.com/...' },
      { key: 'whatsapp', label: 'WhatsApp 联系链接', placeholder: 'https://wa.me/...' },
      { key: 'website', label: '社媒或店铺链接（补充）', placeholder: 'https://...' },
    ],
    hint: '逐项填写各平台主页链接（用于背调取证）；全部留空表示不修改现有社媒主页',
  },
  { name: 'taxNo', label: '税号 / 注册号' },
  { name: 'creditScore', label: '信用分', type: 'number', hint: '0-100；与背调风险灯、账期审批联动' },
  { name: 'sourceDetail', label: '来源明细', placeholder: '如 广交会 2026 春季 / 阿里国际站 XX 店铺', hint: '来源渠道只到渠道粒度，本字段记具体展会/店铺/转介绍人' },
  { name: 'tags', label: '标签', placeholder: '多个用逗号分隔，如 重点跟进,账期客户', hint: '自由标签，用于人工分层与检索' },
  { name: 'remark', label: '备注', type: 'textarea' },
];

const ACT_CREATE_CUSTOMER: ActionDef = {
  key: 'create',
  label: '新增客户',
  when: '手动录入单个客户主数据（批量导入走下方「批量导入客户」）；询盘过三道关只自动建为「待背调确认」的线索，背调通过后才自动入册本表，多数情况下无需手工新增',
  path: '/customer/create',
  closeOnSuccess: true, // 后端只回 {customerId}：建档成功即关窗刷新列表，新行就在表里，不必留在弹窗看 id
  roles: ['sales_rep', 'sales_supervisor', 'sales_manager'], // 客户归销售部：全员可新增（后端 customer:import）
  fields: [
    { name: 'companyName', label: '公司名', required: true },
    { name: 'country', label: '国家', type: 'select', options: COUNTRY_CODES, optionLabels: COUNTRY_NAME_LABELS, placeholder: '请选择国家（可输入中文搜索）' },
    { name: 'region', label: '区域', type: 'select', options: SALES_REGION_OPTS, optionLabels: SALES_REGION_LABELS, placeholder: '请选择所属销售区域' },
    { name: 'type', label: '贸易角色', type: 'select', options: TRADE_ROLES, optionLabels: TRADE_ROLE_LABELS },
    { name: 'industry', label: '行业', placeholder: '如 商超显示器材 / 建材五金' },
    { name: 'level', label: '等级', type: 'select', options: LEVELS },
    { name: 'valueTier', label: '价值档', type: 'select', options: VALUE_TIERS, optionLabels: VALUE_TIER_LABELS },
    { name: 'lifecycleStage', label: '客户生命周期', type: 'select', options: LIFECYCLES, optionLabels: LIFECYCLE_LABELS, defaultValue: 'lead' },
    { name: 'employeeScale', label: '员工规模', type: 'select', options: EMPLOYEE_SCALES, optionLabels: EMPLOYEE_SCALE_LABELS },
    { name: 'annualRevenue', label: '年营业额', type: 'select', options: ANNUAL_REVENUES, optionLabels: ANNUAL_REVENUE_LABELS },
    { name: 'mainProducts', label: '主营产品', placeholder: '客户主营的产品线/品类' },
    { name: 'sourceChannel', label: '来源渠道', type: 'select', options: CHANNELS, defaultValue: 'manual' },
    { name: 'sourceDetail', label: '来源明细', placeholder: '如 广交会 2026 春季 / 阿里国际站 XX 店铺' },
    { name: 'website', label: '官网' },
    { name: 'remark', label: '备注', type: 'textarea' },
  ],
  submitText: '建档',
};

const ACT_EDIT_CUSTOMER_ROW: ActionDef = {
  key: 'edit',
  label: '修改',
  when: '维护客户画像：仅改传入字段（留空=不改）；归属为派生只读不在此改',
  path: '/customer/:id',
  method: 'PATCH',
  closeOnSuccess: true, // 后端只返 {ok:true}：画像改动看列表刷新即可，弹窗里的「执行结果」无新信息
  roles: ['sales_manager'], // 仅销售部经理可改（后端 customer:merge）
  rowDefaults: {
    companyName: 'company_name', country: 'country', region: 'region', type: 'type', level: 'level', valueTier: 'value_tier',
    website: 'website', industry: 'industry', employeeScale: 'employee_scale', annualRevenue: 'annual_revenue',
    lifecycleStage: 'lifecycle_stage', mainProducts: 'main_products', remark: 'remark', socialLinks: 'social_links',
  },
  rowLabel: [
    { key: 'id', label: '客户编号' },
    { key: 'company_name', label: '公司名', ellipsis: true },
    { key: 'lifecycle_stage', label: '生命周期', status: true, width: 100, labels: LIFECYCLE_LABELS },
  ],
  fields: [
    { name: 'companyName', label: '公司名', required: true },
    { name: 'level', label: '等级', type: 'select', options: LEVELS },
    { name: 'valueTier', label: '价值档', type: 'select', options: VALUE_TIERS, optionLabels: VALUE_TIER_LABELS },
    ...PROFILE_FIELDS,
  ],
  submitText: '保存修改',
};

const ACT_DELETE_CUSTOMER_ROW: ActionDef = {
  key: 'delete',
  label: '删除',
  method: 'DELETE',
  path: '/customer/:id',
  roles: ['sales_manager'], // 仅销售部经理可删（后端 customer:merge）
  danger: true,
  closeOnSuccess: true, // 删除即终态、返回体无回读价值：确认后直接关窗刷新列表
  confirm: '删除为软删（列表不再展示，已有归属/询盘不受影响）；如需归并到其他客户请用「合并」。确认删除？',
  submitText: '删除',
};

const ACT_IMPORT_CUSTOMERS: ActionDef = {
  key: 'import',
  label: '批量导入客户',
  when: 'Excel/CSV/vCard 解析后统一行结构提交；逐行过查重并返回错误报告',
  path: '/customer/import',
  roles: ['sales_rep', 'sales_supervisor', 'sales_manager'], // 销售部全员可导入（后端 customer:import）
  fields: [
    {
      name: 'rows',
      label: '客户行列表',
      type: 'json',
      jsonMode: 'rows',
      required: true,
      jsonFields: [
        { key: 'companyName', label: '公司名称', required: true, placeholder: '如 柏林玻璃贸易公司' },
        { key: 'email', label: '联系邮箱', placeholder: '如 buyer@example.com' },
        { key: 'country', label: '国家', type: 'select', options: COUNTRY_CODES, optionLabels: COUNTRY_NAME_LABELS, placeholder: '请选择国家' },
        { key: 'phone', label: '联系电话', placeholder: '如 +49 30 123456' },
        { key: 'website', label: '官网地址', placeholder: '如 https://www.example.com' },
        { key: 'address', label: '公司地址', placeholder: '选填' },
      ],
      hint: '逐行添加要导入的客户：公司名称必填，国家从下拉选择；导入时系统会自动逐行查重',
    },
    { name: 'sourceChannel', label: '来源渠道', type: 'select', options: CHANNELS, defaultValue: 'manual' },
  ],
  submitText: '导入并查重',
  resultTitle: '导入报告（新增 / 重复 / 无效）',
};

const ACT_MERGE_ROW: ActionDef = {
  key: 'merge',
  label: '合并到其他客户',
  when: '指针式合并（可回滚、不物理删）；询盘与归属同步改指目标客户',
  path: '/customer/merge',
  roles: ['sales_manager'], // 仅销售部经理可合并（后端 customer:merge）
  rowDefaults: { sourceId: 'id' },
  danger: true,
  confirm: '合并后当前客户将并入目标客户，且不再出现在客户列表。确认合并？',
  fields: [
    { name: 'sourceId', label: '被合并客户编号（当前行）', type: 'number', required: true },
    { name: 'targetId', label: '目标客户编号', type: 'number', required: true, hint: '须 ≠ 被合并客户' },
  ],
  submitText: '执行合并',
};

/** 拉黑与解除拉黑共用同一组 labels（筛选下拉、行操作弹窗、360° 详情同源）；列表列上从未拉黑行不取值（NULL → 空值破折号）。 */
const BLACKLIST_LABELS: Record<string, string> = { none: '未拉黑', blacklisted: '已拉黑', released: '已解除' };

// 拉黑与解除拉黑在列表上只占**一颗按钮**：两个动作 label 统一为「拉黑/解除」、按行状态互斥 rowVisible，
// 所以按钮文字与配色不随状态变，变的是弹窗内容（字段名/提交接口/确认文案）：
//  未拉黑、已解除 → 弹「拉黑原因」写 /customer/:id/blacklist；已拉黑 → 弹「解除原因」写 /customer/:id/unblacklist。
const ACT_BLACKLIST_ROW: ActionDef = {
  key: 'blacklist',
  label: '拉黑/解除',
  when: '列入黑名单：此后该客户的新询盘在采集过滤①过滤关被拦为废单（可申诉），不建客户、不进有效询盘',
  path: '/customer/:id/blacklist',
  method: 'PATCH',
  roles: ['sales_manager', 'sales_supervisor'], // 后端 customer:blacklist（经理+主管，高层走全开旁路）
  danger: true,
  closeOnSuccess: true,
  rowVisible: (row) => row.blacklist_state !== 'blacklisted',
  rowLabel: [
    { key: 'id', label: '客户编号' },
    { key: 'company_name', label: '公司名', ellipsis: true },
  ],
  fields: [
    {
      name: 'reason',
      label: '拉黑原因',
      type: 'textarea',
      required: true,
      placeholder: '如：竞对套价 / 欺诈 / 已声明不再合作',
      hint: '必填留痕：写入客户台账，并作为询盘被拦时的拦截理由展示在采集台账与废单申诉里',
    },
  ],
  confirm: '拉黑后该客户的新询盘一律在①过滤关拦为废单（已有询盘、归属与跟进不受影响）。确认拉黑？',
  submitText: '确认拉黑',
};

const ACT_UNBLACKLIST_ROW: ActionDef = {
  key: 'unblacklist',
  label: '拉黑/解除',
  when: '当前已拉黑：恢复采集，解除后该客户的新询盘正常过三道关（已被拦的历史废单不回改）',
  path: '/customer/:id/unblacklist',
  method: 'PATCH',
  roles: ['sales_manager', 'sales_supervisor'],
  danger: true, // 与拉黑入口保持同一颗按钮的配色，不因状态而变色
  closeOnSuccess: true,
  rowVisible: (row) => row.blacklist_state === 'blacklisted',
  rowLabel: [
    { key: 'id', label: '客户编号' },
    { key: 'company_name', label: '公司名', ellipsis: true },
    { key: 'blacklist_state', label: '黑名单', status: true, width: 100, labels: BLACKLIST_LABELS },
  ],
  fields: [
    {
      name: 'reason',
      label: '解除原因',
      type: 'textarea',
      required: true,
      placeholder: '如：误拉 / 风险已排除 / 重新建立合作',
      hint: '必填留痕，可在 360° 数据与审计流水回溯',
    },
  ],
  submitText: '确认解除',
};

const ACT_CONTACT_VERIFY_ROW: ActionDef = {
  key: 'contactVerify',
  label: '联系方式核验',
  when: '查看联系人邮箱/电话/WhatsApp 验证状态与依据；核验结果也可由客户真实来信回复自动回流',
  path: '/customer/list',
  component: 'contact-verify',
  roles: ['sales_rep', 'sales_supervisor', 'sales_manager'],
};

const LIST_CUSTOMERS: ListDef = {
  title: '客户主数据',
  note: '入册闸门=背调通过（改判「确认可开发」或「红线人工放行」）；三道关放行的新客先作为线索挂账、不入本表（改用「入册状态=待背调确认」查看）。只展示主要画像字段与等级；完整信息（地址/目标市场/社媒/联系人/归属/询盘/报价/背调/许可）走「360° 数据」弹窗，画像字段在行内「修改」维护',
  path: '/customer/list',
  query: { limit: 50 },
  search: [
    { name: 'q', label: '公司名（模糊）' },
    { name: 'country', label: '国家（模糊）' },
    { name: 'region', label: '区域（模糊）' },
    { name: 'level', label: '等级', kind: 'select', options: LEVELS },
    { name: 'valueTier', label: '价值档', kind: 'select', options: VALUE_TIERS, optionLabels: VALUE_TIER_LABELS },
    { name: 'tradeRole', label: '贸易角色', kind: 'select', options: TRADE_ROLES, optionLabels: TRADE_ROLE_LABELS },
    { name: 'lifecycle', label: '生命周期', kind: 'select', options: LIFECYCLES, optionLabels: LIFECYCLE_LABELS },
    { name: 'sourceChannel', label: '来源', kind: 'select', options: CHANNELS },
    { name: 'blacklist', label: '黑名单', kind: 'select', options: ['none', 'blacklisted', 'released'], optionLabels: BLACKLIST_LABELS },
    { name: 'admitted', label: '入册状态', kind: 'select', options: ['admitted', 'pending'], optionLabels: ADMIT_LABELS },
  ],
  columns: [
    { key: 'id', label: '客户编号', width: 80 },
    { key: 'company_name', label: '公司名', ellipsis: true },
    { key: 'country', label: '国家', width: 90 },
    { key: 'type', label: '贸易角色', width: 100, status: true, labels: TRADE_ROLE_LABELS },
    { key: 'industry', label: '行业', width: 110 },
    { key: 'level', label: '等级', status: true, width: 80 },
    { key: 'value_tier', label: '价值档', status: true, width: 90 },
    { key: 'lifecycle_stage', label: '生命周期', status: true, width: 100, labels: LIFECYCLE_LABELS },
    { key: 'blacklist_state', label: '黑名单', status: true, width: 90, labels: BLACKLIST_LABELS },
    { key: 'source_channel', label: '来源', width: 110 },
    { key: 'owner_ref', label: '归属人', width: 90 },
    { key: 'admitted_at', label: '入册时间', width: 150 },
    { key: 'created_at', label: '建档时间', width: 150 },
  ],
  detail: { label: '360° 数据', path: '/customer/:id/detail' },
  rowActions: [ACT_CONTACT_VERIFY_ROW, ACT_EDIT_CUSTOMER_ROW, ACT_BLACKLIST_ROW, ACT_UNBLACKLIST_ROW, ACT_MERGE_ROW, ACT_DELETE_CUSTOMER_ROW],
  emptyText: '暂无已入册客户：询盘过三道关先建为「待背调确认」线索，背调改判为确认可开发后自动入册本表（将「入册状态」切为待背调确认可看线索），也可手动新增/导入',
};

const STAFF_NOTE =
  '人员基本信息以只读 person 表为唯一来源，本系统不录入也不修改姓名/邮箱/电话；下方“人员列表”维护账号在本系统侧的字段（角色、直属上级、启停状态、受托确认人，销售岗另有业务分派画像），行内「详情」可查看全部字段。未入系统的人员在上方花名册点「添加到系统」。';

// ── 其他管理人员（M5-04，原「会签人管理」纯人员池改造）─────
// 纯管理层人员池：统一「先选部门 → 再选人员」，人员从 person 表有效人员按部门下拉选择（飞书账号选填），不再分财务/法务/产品职能，也不再绑定会签事项。
// 本页启用人员即 M6-09「人员指定」（审批人 / 会签人）下拉候选池；列表仅展示本池登记行。
const ACT_SIGNER_CREATE: ActionDef = {
  key: 'create-signer',
  label: '添加管理层人员',
  when: '先选部门，再从人员档案（person 表）选择该部门下的人员；保存即进入 M6-09 人员指定的候选池（若无系统账号则自动开通）',
  path: '/system/signers',
  component: 'signer-registry',
  adminOnly: true,
};

const ACT_SIGNER_EDIT: ActionDef = {
  key: 'edit-signer',
  label: '修改',
  when: '修改池内人员 / 飞书账号 / 启停 / 备注',
  path: '/system/signers/:id',
  method: 'PATCH',
  component: 'signer-registry',
  adminOnly: true,
  rowVisible: (r) => r.source === 'registry',
};

const ACT_SIGNER_REMOVE: ActionDef = {
  key: 'remove-signer',
  label: '删除',
  path: '/system/signers/:id',
  method: 'DELETE',
  adminOnly: true,
  danger: true,
  rowVisible: (r) => r.source === 'registry',
  closeOnSuccess: true,
  confirm: '删除后该人员不再出现在 M6-09 人员指定候选池（已在事项上指定的人员台账不受影响）。确认删除？',
  submitText: '删除',
};

const ACT_SIGNER_TOGGLE: ActionDef = {
  key: 'toggle-signer',
  label: '启/停',
  when: '当前已启用时点击改为停用，不再进入人员指定候选池；当前已停用时点击改为启用，恢复进入候选池',
  method: 'PATCH',
  path: '/system/signers/:id',
  direct: true,
  directNoConfirm: true,
  directBody: (row) => ({ enabled: row.enabled !== true }),
  adminOnly: true,
  rowVisible: (r) => r.source === 'registry',
  resultToast: (_d, row) =>
    row?.enabled !== true
      ? { type: 'success', text: '已启用：该人员已进入人员指定候选池' }
      : { type: 'success', text: '已停用：该人员不再出现在人员指定候选池' },
};

const LIST_QUOTATION_SIGNERS: ListDef = {
  title: '其他管理人员列表',
  note: '本页为纯人员池，不再区分职能岗位；启用的成员自动成为「规则设置 → 审批会签规则」人员指定的下拉候选（候选按人自动去重）',
  path: '/system/signers',
  idKey: 'row_key',
  pageSize: 20,
  columns: [
    { key: 'department', label: '部门', width: 120 },
    { key: 'signer_name', label: '姓名', width: 110 },
    { key: 'feishu_account', label: '飞书账号', width: 160 },
    { key: 'enabled', label: '状态', status: true, width: 80, labels: { true: '启用', false: '停用' } },
    { key: 'note', label: '说明' },
  ],
  rowActions: [ACT_SIGNER_TOGGLE, ACT_SIGNER_EDIT, ACT_SIGNER_REMOVE],
  emptyText: '暂无管理人员（点击上方「添加管理层人员」从人员档案选择）',
};

export const M5_SPECS: Record<string, PageSpec> = {
  'M5/marketing-staff': {
    note: STAFF_NOTE,
    lists: [makeListPersons('marketing'), makeListUsers('marketing')],
  },
  'M5/sales-staff': {
    note: STAFF_NOTE,
    lists: [makeListPersons('sales'), makeListUsers('sales')],
  },
  'M5/customers': {
    actions: [ACT_CREATE_CUSTOMER, ACT_IMPORT_CUSTOMERS],
    lists: [LIST_CUSTOMERS],
  },
  'M5/signers': {
    actions: [ACT_SIGNER_CREATE],
    note: '其他管理人员：管理层人员池，不限于报价或某一岗位，不再按职能区分。从人员档案按「部门 → 姓名 → 飞书账号」添加管理层人员，添加后自动进入「规则设置 → 审批会签规则」人员指定（审批人 / 会签人）的可选人员下拉。',
    lists: [LIST_QUOTATION_SIGNERS],
  },
};

// M3 销售转化：转化漏斗（本人有权查看的询盘线索）→ 背调审核 → 跟单草稿审定发送 → 报价审批会签 → 赢单/丢单。
import type { ActionDef, ColumnDef, FieldDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import {
  ACT_ADVANCE_STAGE,
  ACT_ASSIGN_ROW,
  ACT_CLAIM_ROW,
  ACT_REASSIGN_ROW,
  ACT_RELEASE_ROW,
  INQUIRY_COLUMNS,
  PAYMENT_RISKS,
  STAGES,
} from './shared.js';

const ACT_WON: ActionDef = {
  key: 'won',
  label: '确认赢单',
  when: '凭证齐备后由严格上级确认；自确认会被拒',
  path: '/funnel/event/:id',
  fields: [
    { name: 'toStage', label: '目标阶段', type: 'select', options: ['S8'], required: true, defaultValue: 'S8' },
    { name: 'reason', label: '确认理由', type: 'textarea', required: true },
  ],
  submitText: '确认赢单',
};

const ACT_LOST: ActionDef = {
  key: 'lost',
  label: '标记丢单',
  when: '须填原因；主管复核后可唤醒',
  path: '/funnel/event/:id',
  danger: true,
  fields: [
    { name: 'toStage', label: '目标阶段', type: 'select', options: ['lost'], required: true, defaultValue: 'lost' },
    { name: 'reason', label: '丢单原因', type: 'textarea', required: true },
  ],
  submitText: '标记丢单',
};

/**
 * M3 线索列表列：在 M2 有效询盘列口径上，去掉「审核方式 / 审核人」（销售只关心分派与状态），
 * 编号后插入「主题」（与 M2-01 一致），末列由「入库时间」改为「分派时间」（后端 assigned_at）。
 * 「当前状态」列沿用通用列的结果值口径（S3已分派 / S4背调未通过 / S5已二次跟进 / S8已成交 …）；
 * 「当前状态」与「超时预警」按用户要求排在「分派时间」之后、操作列之前（操作列由列表组件追加在全部数据列之后）。
 * 「主题」必须显式给 width：固定布局下未给 width 的列会被其余列挤成 0（文字逐字竖排）。
 */
const M3_BASE_COLUMNS: ColumnDef[] = [
  ...INQUIRY_COLUMNS.slice(0, 1),
  { key: 'subject', label: '主题', width: 200 },
  ...INQUIRY_COLUMNS.slice(1)
    .filter((c) => c.key !== 'review_mode' && c.key !== 'reviewer')
    .map((c) => (c.key === 'created_at' ? { ...c, key: 'assigned_at', label: '分派时间' } : c)),
];
/** 排在数据列末尾（紧贴操作列之前）的列：当前状态、超时预警。 */
const M3_TAIL_KEYS = ['current_status', 'stage_timeout'];
const M3_LEAD_COLUMNS: ColumnDef[] = [
  ...M3_BASE_COLUMNS.filter((c) => !M3_TAIL_KEYS.includes(c.key)),
  ...M3_BASE_COLUMNS.filter((c) => M3_TAIL_KEYS.includes(c.key)),
];

// ── M3-06 分派与公海（原 M1-05，承接 M6-04 / M6-05 的执行入口）──────────────
// 口径（2026-12-15）：本页仅「销售部主管及以上」可见可操作（菜单 leaf roles 收窄 + 后端能力点收口）。
// 后端能力点持有者（0004b_assign / 0039_workbench_escalation / 0052_assign_sea_sales_only）：
//  assign:execute  → 销售主管（本组，0052 补授）/ 销售部经理（全公司）；市场/运营岗已撤销
//  ownership:manage→ 销售主管（本组）/ 销售部经理（全公司）
//  ownership:claim → 销售专员（本人）——认领入口在「转化漏斗」行内「认领」，不在本页
// 市场/运营线（marketing_manager / ops_supervisor / ops_specialist）不属 M3 模块（模块 roles＝销售线），
// 本就看不到本页；其历史遗留的分派能力已由 0052 撤销（M2「有效询盘列表」行内已无「分派」）。
const OWNERSHIP_MANAGE_ROLES = ['sales_supervisor', 'sales_manager'];

const ACT_ASSIGN_BY_ID: ActionDef = {
  key: 'assign-by-id',
  label: '按询盘编号分派',
  when: '按区域/产品线/语言智能匹配；无可用候选人自动入公海',
  path: '/assign/inquiry/:id',
  roles: OWNERSHIP_MANAGE_ROLES,
  fields: [{ name: 'id', label: '询盘编号', type: 'number', required: true }],
  submitText: '执行分派',
};

const ACT_REASSIGN_BY_ID: ActionDef = {
  key: 'reassign-by-id',
  label: '按询盘编号改派',
  when: '主管把询盘改派给指定人员；归属与投影同事务同步',
  path: '/assign/reassign/:id',
  roles: OWNERSHIP_MANAGE_ROLES,
  fields: [
    { name: 'id', label: '询盘编号', type: 'number', required: true },
    { name: 'toPersonId', label: '目标人员编号', type: 'number', required: true },
  ],
  submitText: '改派',
};

const ACT_RELEASE_BY_ID: ActionDef = {
  key: 'release-by-id',
  label: '按询盘编号释放回公海',
  path: '/assign/release/:id',
  roles: OWNERSHIP_MANAGE_ROLES,
  danger: true,
  confirm: '释放后该询盘回到公海，可被他人认领。确认释放？',
  fields: [{ name: 'id', label: '询盘编号', type: 'number', required: true }],
  submitText: '释放',
};

const ACT_RECYCLE_SWEEP: ActionDef = {
  key: 'recycle-sweep',
  label: '执行回收扫描',
  when: '按保护期与超时口径扫描应回收询盘；生产由定时任务触发，此处为手动入口',
  path: '/assign/recycle-sweep',
  roles: OWNERSHIP_MANAGE_ROLES,
  submitText: '执行扫描',
  resultTitle: '扫描结果（回收 / 提醒）',
};

// ── M3 转化漏斗行操作（顺序即用户口径：详情 → 认领 → 退单 → 事件时间轴 → 背调 → 跟进 → 报价 → 寄样 → 赢单）──────
/**
 * 行内「认领」：销售线都显示；已派单（已有归属人）的行按钮虚化不可点，
 * 未派单（公海 / 待分派）的行可点——实际只有持 ownership:claim 的销售专员能认领成功。
 */
const ACT_CLAIM_LEAD_ROW: ActionDef = {
  ...ACT_CLAIM_ROW,
  rowDisabled: (row) => row.owner_person_id != null,
  disabledHint: '该线索已派单，不能再认领；如需转给他人请用「退单」退回公海',
};

/**
 * 行内「退单」：已派单线索退回公海（待分派），阶段一并回 S3 线索分派；理由必填并写入事件时间轴。
 * 后端：POST /assign/return/:id（ownership:manage，先校验可退 → 写阶段事件 → 释放归属）。
 */
const ACT_RETURN_ROW: ActionDef = {
  key: 'return',
  label: '退单',
  when: '已派单线索退回公海（待分派），阶段一并回 S3 线索分派；理由必填并写入事件时间轴留痕',
  path: '/assign/return/:id',
  roles: OWNERSHIP_MANAGE_ROLES,
  danger: true,
  confirm: '退单后该线索回到公海（待分派）可被他人认领，阶段回退到 S3 线索分派，退单理由写入事件时间轴留痕。确认退单？',
  fields: [
    {
      name: 'reason',
      label: '退单理由',
      type: 'textarea',
      required: true,
      placeholder: '例：归属人长期无响应 / 客户需求与本人产品线不符',
      hint: '必填；理由写入归属备注与漏斗事件流（事件时间轴可查）',
    },
  ],
  submitText: '确认退单',
  rowVisible: (row) => row.owner_person_id != null,
  rowDisabled: (row) => row.funnel_stage === 'S8' || row.funnel_stage === 'lost',
  disabledHint: 'S8 已成交 / 已丢单为终态，不可退单',
};

/**
 * 行内「事件时间轴」：只读弹窗（与列表 detail 同源，排在行操作序列里以便控制按钮顺序）。
 * 弹窗列口径（2026-12-16 用户定）：只留业务列（原/新阶段、事件类型、操作人、原因、时间），
 * 不单列「原/新跟进环节」、「链路追踪号」与「事件编号」——跟进环节变动由后端 /funnel/events
 * 并入「原因」表述；「操作人」人工经办给真实姓名，自动行为（Agent 留痕 / 无操作人 / auto 前缀）给「AI」。
 */
const ACT_TIMELINE_ROW: ActionDef = {
  key: 'timeline',
  label: '事件时间轴',
  path: '/funnel/events/:id',
  openDetail: { title: '事件时间轴', path: '/funnel/events/:id' },
};

/**
 * 跳转到二级菜单对应阶段页面操作（带 focus 深链定位本行）。
 * 这类动作不弹窗、不调接口，ActionDef.path 仅作占位（不会发请求）。
 * 行内收口（2026-12 用户定）：只有「上一环节已完成」才给点，判定基准 = 列表「当前状态」结果值
 * （domain resolveFunnelStatus 的闭集），与后端阶段跃迁前置门（domain evaluateStageGate）同一户口径，
 * 杜绝「没背调也能点跟进、没报价也能点寄样」这类倒挂观感。
 * 丢单是终态（S5已丢单 / S8已丢单 / 已丢单），五个阶段动作整行不再出现。
 */
function gotoStage(label: string, key: string, itemKey: string, ready: string[], missing: string): ActionDef {
  return {
    key,
    label,
    path: `/app/M3/${itemKey}`,
    goto: { path: `/app/M3/${itemKey}`, focusKey: 'id' },
    rowVisible: (row) => !String(row.current_status ?? '').includes('丢单'),
    rowDisabled: (row) => !ready.includes(String(row.current_status ?? '')),
    disabledHint: missing,
  };
}

// 各阶段动作的「可点」状态集（含已完成本环节的更后续阶段，便于回看与补录）。
const READY_DILIGENCE = ['S3已分派', 'S4待背调', 'S4已背调', 'S4背调未通过', 'S5已首响', 'S5已二次跟进', 'S5已三次跟进', 'S6已报价', 'S7已寄样', 'S8已成交'];
const READY_FOLLOWUP = ['S4已背调', 'S5已首响', 'S5已二次跟进', 'S5已三次跟进', 'S6已报价', 'S7已寄样', 'S8已成交'];
const READY_QUOTATION = ['S5已首响', 'S5已二次跟进', 'S5已三次跟进', 'S6已报价', 'S7已寄样', 'S8已成交'];
// S6→S8 属合法跳级，故寄样与赢单同以「已报价」为前置（与后端凭证表一致）。
const READY_SAMPLE_WON = ['S6已报价', 'S7已寄样', 'S8已成交'];

const ACT_GOTO_DILIGENCE = gotoStage('背调', 'goto-diligence', 'diligence-detail', READY_DILIGENCE, '线索尚未分派归属人（S3 已分派后才有背调对象），请先认领或由主管分派');
const ACT_GOTO_FOLLOWUP = gotoStage('跟进', 'goto-followup', 'followup', READY_FOLLOWUP, '背调尚未改判为通过（待确认、上级审核中、不通过或命中红线），请先在「背调」页改判为通过');
const ACT_GOTO_QUOTATION = gotoStage('报价', 'goto-quotation', 'quotation', READY_QUOTATION, '尚未进入商机跟进（首响未发出），请先在「跟单」页完成首响');
const ACT_GOTO_SAMPLE = gotoStage('寄样', 'goto-sample', 'sample', READY_SAMPLE_WON, '尚无已批准的报价单，请先在「报价」页出单并走完审批');
const ACT_GOTO_WON = gotoStage('赢单', 'goto-won', 'won', READY_SAMPLE_WON, '尚无已批准的报价单，请先在「报价」页出单并走完审批');

// ── 背调 / 跟单：两页均由 nav/menu.ts 的 render 走专用组件 ──
//  - render='diligence' → pages/ops/DiligencePage.tsx（背调工作台）
//  - render='followup'  → pages/ops/FollowupPage.tsx（跟单工作台：AI 草稿弹窗 + 待跟进询盘列表 + 待审定草稿）
// 触达门属「主动触达」环节的发件前校验，不属背调阶段动作；2026-12-16 定稿口径：前端不再提供手动校验入口
//（与列表行 can_outreach、草稿弹窗回显重复），只在弹窗随草稿生成自动回显，发送时由服务端 send() 硬拦。
// 发件账号（2026-12-16 定稿）：一个渠道数据源行内可配多身份（email→config.mailboxes[]、whatsapp→numbers[]、
//  facebook→pages[]、instagram→accounts[]、alibaba→顶层 sellerAccount），故草稿弹窗「通道」下设二级「发件账号」；
//  清单由 GET /followup/draft-preview 一次回全（草稿弹窗内切通道只本地切换，不为它单开端点），
//  取数与 fail-closed 口径在 @icap/domain collection/accounts.ts（只读非敏感键，敏感凭据不出接口），
//  选中值落 inquiry_draft.sender_account（迁移 0054）供事后追溯；无账号概念的通道不显示该下拉、该列留空。
//  「发送自动回执」（d 区，走通用 ops 弹窗而非草稿弹窗）同一身份口径：候选改读 GET /followup/channel-accounts
//  （draft:view 只读，一行一账号带所属通道），由 ActionModal 的 optionsFrom.filter/dependsOn 按已选通道联动过滤，
//  并自动清掉切通道后残留的上一通道账号；未选则服务端按清单首个兜底，同样写 sender_account 留痕。

const LIST_ASSIGNABLE: ListDef = {
  title: '有效询盘（分派 / 改派 / 释放）',
  note: '归属与阶段以行内状态为准',
  path: '/triplegate/inquiries',
  query: { limit: 50 },
  columns: INQUIRY_COLUMNS,
  detail: { label: '事件时间轴', path: '/funnel/events/:id' },
  rowActions: [
    { ...ACT_ASSIGN_ROW, roles: OWNERSHIP_MANAGE_ROLES },
    { ...ACT_REASSIGN_ROW, roles: OWNERSHIP_MANAGE_ROLES },
    { ...ACT_RELEASE_ROW, roles: OWNERSHIP_MANAGE_ROLES },
  ],
};

const LIST_PUBLIC_SEA: ListDef = {
  title: '公海询盘（待分派）',
  note: '公海询盘队列：主管在此行内执行智能分派；销售专员自行领取公海请到「转化漏斗」行内「认领」（受负载上限约束，撞单会被拦截）',
  path: '/assign/public',
  query: { limit: 50 },
  columns: [
    { key: 'id', label: '询盘编号', width: 80 },
    { key: 'channel', label: '渠道', width: 110 },
    { key: 'level', label: '等级', status: true, width: 80 },
    { key: 'customer_id', label: '客户编号', width: 80 },
    { key: 'created_at', label: '入库时间', width: 150 },
  ],
  rowActions: [{ ...ACT_ASSIGN_ROW, label: '分派', roles: OWNERSHIP_MANAGE_ROLES }],
  emptyText: '公海暂无询盘',
};

// ── M3-03 报价：待报价询盘待办（一行一询盘）───────────────────────────────────
// 待办二态：待出单（尚无已批准报价单）/ 待会签（最新单挂着 pending 的职能会签节点），可同时命中。
// 列级中文映射不上全局字典（同名字段跨模块会被后定义者静默覆盖）。
const PENDING_TASK_LABELS: Record<string, string> = { quote: '待出单', countersign: '待会签', both: '待出单+待会签' };
const QUOT_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  pending_review: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  voided: '已作废',
};
const DUTY_TAG_LABELS: Record<string, string> = { finance: '财务', legal: '法务', tech: '技术' };

const QUOT_PENDING_COLUMNS: ColumnDef[] = [
  { key: 'inquiry_id', label: '询盘编号', width: 80 },
  { key: 'external_ref', label: '渠道编号', width: 100 },
  { key: 'company_name', label: '客户', width: 140 },
  { key: 'subject', label: '主题', width: 180 },
  { key: 'owner_name', label: '归属人', width: 80 },
  { key: 'pending_task', label: '待办', status: true, width: 110, labels: PENDING_TASK_LABELS },
  { key: 'current_status', label: '当前状态', status: true, width: 120 },
  { key: 'quotation_version', label: '报价版本', width: 80 },
  { key: 'quotation_status', label: '报价单状态', status: true, width: 100, labels: QUOT_STATUS_LABELS },
  { key: 'node_duty_tag', label: '待决会签', status: true, width: 90, labels: DUTY_TAG_LABELS },
];

/** 报价要素表单字段（页面级新建与行内新建同源；行内额外把询盘编号按行预填）。 */
const QUOT_CREATE_FIELDS: FieldDef[] = [
  { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
  {
    name: 'elements',
    label: '报价要素明细',
    type: 'json',
    required: true,
    hint: '15 项要素，缺项禁止提审；从待报价询盘行内新建时已按询盘要素自动带出，请按缺项提示补齐余下项',
  },
  { name: 'currency', label: '币种', defaultValue: 'USD' },
  { name: 'amountUsd', label: '金额（美元）', type: 'number' },
  { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
  { name: 'paymentRisk', label: '付款风险', type: 'select', options: PAYMENT_RISKS },
];

const ACT_QUOTE_CREATE_ROW: ActionDef = {
  // key 沿用原页面级动作名（create / decide）：工作台「去报价」深链与 workbench_task_config 内置行无需改动即可命中本行操作
  key: 'create',
  label: '新建报价单',
  when: '自动带出询盘已提取要素（品名 / 数量 / 币种）并按行预填询盘编号；客户目标价仅作参考，不预填为报价单价；缺成本项时报价不出现任何数字，含税 / 大额 / 高风险自动升审批档',
  path: '/quotation',
  // 初值与缺项提示走同一个只读接口：elements 直接进 json 文本框，详情区回显 filled / missing / notes
  defaultsFrom: '/quotation/draft-preview?inquiryId=:inquiry_id',
  detailPath: '/quotation/draft-preview?inquiryId=:inquiry_id',
  detailTitle: '要素预填与缺项提示',
  rowDefaults: { inquiryId: 'inquiry_id' },
  // 只在「有单正在审批中」时禁止并行开新单（避免同一询盘两张单同时在批）；草稿单没有编辑接口，
  // 缺要素时提交会被拦，故允许另起新版草稿接在版本链上取代旧稿（与后端 create 版本链同口径）。
  rowDisabled: (r) => r.quotation_status === 'pending_review',
  disabledHint: '该询盘已有报价单在审批中（待审批），不能并行开新单；请先在「报价单（按编号查询后操作）」列表批准 / 驳回该单，再另起新版本',
  fields: QUOT_CREATE_FIELDS,
  submitText: '创建草稿',
};

// 职能会签：后端 countersign:decide 仅授销售主管 / 经理 / gm / owner（销售业务无该能力），按钮按同一表项收口。
const COUNTERSIGN_ROLES = ['sales_supervisor', 'sales_manager', 'gm', 'owner'];
const COUNTERSIGN_FIELDS: FieldDef[] = [
  {
    name: 'to',
    label: '会签结论',
    type: 'select',
    options: ['approved', 'rejected'],
    required: true,
    optionLabels: { approved: '放行', rejected: '否决' },
  },
  { name: 'reason', label: '理由', type: 'textarea', hint: '否决必填（整单驳回并留痕）；放行可写成本 / 条款口径备注' },
];

const ACT_COUNTERSIGN_ROW: ActionDef = {
  key: 'decide',
  label: '会签决定',
  when: '对该询盘最新报价单的待决职能会签节点放行 / 否决；否决则整单驳回',
  path: '/quotation/nodes/:node_id/decide',
  rowIdKey: 'node_id',
  rowVisible: (r) => r.node_id != null,
  roles: COUNTERSIGN_ROLES,
  fields: COUNTERSIGN_FIELDS,
  submitText: '提交决定',
};

export const M3_SPECS: Record<string, PageSpec> = {
  'M3/diligence': {
    lists: [
      {
        title: '询盘线索列表',
        note: '只列你有权查看的询盘线索，包括公海数据，按每条线索执行各阶段工作。',
        path: '/triplegate/inquiries',
        query: { limit: 50, scope: 'mine' },
        columns: M3_LEAD_COLUMNS,
        detail: { label: '详情', path: '/ingest/raw/:raw_id', rowVisible: (row) => row.raw_id != null },
        // 操作列顺序：详情（list.detail）→ 认领 → 退单 → 事件时间轴 → 背调 → 跟进 → 报价 → 寄样 → 赢单；
        // 各阶段动作不在本行直接执行，而是跳到二级菜单对应阶段页面操作（带 focus 深链定位本行）；
        // 上一环节未完成的按钮虚化不可点（悬停给缺哪个凭证），与后端阶段跃迁前置门同户口径。
        rowActions: [
          ACT_CLAIM_LEAD_ROW,
          ACT_RETURN_ROW,
          ACT_TIMELINE_ROW,
          ACT_GOTO_DILIGENCE,
          ACT_GOTO_FOLLOWUP,
          ACT_GOTO_QUOTATION,
          ACT_GOTO_SAMPLE,
          ACT_GOTO_WON,
        ],
      },
    ],
  },

  'M3/assign-sea': {
    note: '本页是分派与公私海的业务操作入口，仅销售部主管及以上（销售主管 / 销售部经理）可见可操作：智能分派 / 改派 / 释放回公海 / 超时回收扫描；规则口径（匹配策略、保护期、认领上限）见「规则设置 → 分派规则」（M6-04 + M6-05 已合并）；销售专员的公海认领在「转化漏斗」行内「认领」。',
    actions: [ACT_ASSIGN_BY_ID, ACT_REASSIGN_BY_ID, ACT_RELEASE_BY_ID, ACT_RECYCLE_SWEEP],
    lists: [LIST_ASSIGNABLE, LIST_PUBLIC_SEA],
  },

  // 'M3/followup' 已改走专用组件 FollowupPage（menu.ts render='followup'）：AI 草稿弹窗、待跟进询盘列表、
  // 待审定草稿与 触达门/回执/许可/例外 均在页内实现，不再挂 PageSpec。

  'M3/quotation': {
    // 不再挂页面级「需要做什么操作」区块：新建报价单 / 会签决定 已收口到「待报价询盘」行内（同名 key：create / decide），
    // 上级批准 / 驳回 / 修订在下方「报价单（按编号查询后操作）」列表按单号处理。
    lists: [
      {
        title: '待报价询盘（报价环节全部待办）',
        note: '一行一询盘：待出单（尚无已批准报价单）与待会签（最新单挂着待决职能会签节点）；可见范围与转化漏斗线索列表同源',
        path: '/quotation/pending-inquiries',
        idKey: 'inquiry_id',
        columns: QUOT_PENDING_COLUMNS,
        detail: { label: '询盘详情', path: '/ingest/raw/:raw_id', rowVisible: (row) => row.raw_id != null },
        rowActions: [ACT_QUOTE_CREATE_ROW, ACT_COUNTERSIGN_ROW],
        emptyText: '当前没有处于报价环节的待办询盘（已出单并走完审批的询盘不在此列）',
      },
      {
        title: '报价单（按编号查询后操作）',
        note: '报价单本身无列表接口：输入报价单编号查询，再执行提交 / 批准 / 驳回 / 修订；待决会签节点随行带出，可在此兜底会签（上方待办列表未含该询盘时用这里）',
        path: '/quotation/:id',
        needsId: '报价单编号',
        columns: [],
        detail: { label: '成本链（脱敏）', path: '/quotation/:id/cost' },
        rowActions: [
          {
            key: 'submit',
            label: '提交审批',
            when: '缺要素禁止提审；自决档自动生成已批记录',
            path: '/quotation/:id/submit',
            submitText: '提交',
          },
          { key: 'approve', label: '批准', when: '非自决须严格上级；同级/自确认会被拒', path: '/quotation/:id/approve', submitText: '批准' },
          {
            key: 'reject',
            label: '驳回',
            when: '驳回回草稿，须填理由',
            path: '/quotation/:id/reject',
            danger: true,
            fields: [{ name: 'reason', label: '驳回理由', type: 'textarea', required: true }],
            submitText: '驳回',
          },
          {
            key: 'revise',
            label: '另起新版本',
            when: '已批准版本不可覆盖，另起新版本（版本号 +1）',
            path: '/quotation/:id/revise',
            fields: [
              { name: 'elements', label: '要素明细', type: 'json' },
              { name: 'amountUsd', label: '金额（美元）', type: 'number' },
              { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
            ],
            submitText: '生成新版本',
          },
          {
            // 兜底入口：详情接口已带出该单 seq 最小的待决职能会签节点（node_id），无待决节点时按钮不出现
            key: 'decide-node',
            label: '会签决定',
            when: '按单号兜底处理该单待决的职能会签节点（不受待办列表的询盘可见范围与阶段口径限制）；否决则整单驳回',
            path: '/quotation/nodes/:node_id/decide',
            rowIdKey: 'node_id',
            rowVisible: (r) => r.node_id != null,
            roles: COUNTERSIGN_ROLES,
            fields: COUNTERSIGN_FIELDS,
            submitText: '提交决定',
          },
        ],
      },
    ],
  },

  'M3/sample': {
    actions: [
      {
        key: 'create',
        label: '登记寄样',
        when: '按询盘登记寄样说明并上传寄样凭证；凭证随记录留档，可随时查看',
        path: '/sample',
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
          {
            name: 'note',
            label: '寄样说明',
            type: 'textarea',
            required: true,
            placeholder: '例：寄 2 套 30ml 玻璃瓶样品，顺丰 SF1234567890',
            hint: '必填；写明寄了什么、寄给谁、承运与单号等',
          },
          {
            name: 'voucher',
            label: '寄样凭证',
            type: 'file',
            hint: '支持图片（PNG / JPEG / WEBP / GIF）与 PDF，单个不超过 5MB；可先不传，后续补登记',
          },
        ],
        submitText: '登记寄样',
      },
    ],
    lists: [
      {
        title: '寄样记录',
        note: '按登记时间倒序；凭证内容不随列表返回，点行内「查看凭证」单独读取',
        path: '/sample',
        query: { limit: 50 },
        columns: [
          { key: 'id', label: '编号', width: 70 },
          { key: 'inquiry_id', label: '询盘编号', width: 90 },
          { key: 'customer_id', label: '客户编号', width: 90 },
          { key: 'note', label: '寄样说明', width: 260 },
          { key: 'voucher_name', label: '凭证文件', width: 180 },
          { key: 'has_voucher', label: '凭证', status: true, width: 90, labels: { true: '已上传', false: '未上传' } },
          { key: 'created_by_name', label: '登记人', width: 90 },
          { key: 'created_at', label: '登记时间', width: 150 },
        ],
        rowActions: [
          {
            key: 'voucher',
            label: '查看凭证',
            path: '/sample/:id/voucher',
            component: 'sample-voucher',
            rowVisible: (row) => row.has_voucher === true,
          },
        ],
        emptyText: '暂无寄样记录',
      },
    ],
  },

  'M3/won': {
    actions: [
      {
        key: 'checklist',
        label: '赢单门禁校验',
        when: '核对报价已批、背调已放行等凭证齐备情况',
        path: '/toolbox/won-checklist',
        fields: [{ name: 'inquiryId', label: '询盘编号', type: 'number', required: true }],
        submitText: '校验',
      },
      {
        key: 'won',
        label: '确认赢单（按询盘编号）',
        when: '凭证齐备后由严格上级确认',
        path: '/funnel/event/:inquiryId',
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
          { name: 'toStage', label: '目标阶段', type: 'select', options: ['S8'], required: true, defaultValue: 'S8' },
          { name: 'reason', label: '确认理由', type: 'textarea', required: true },
        ],
        submitText: '确认赢单',
      },
      {
        key: 'lost',
        label: '标记丢单（按询盘编号）',
        when: '须填原因，主管复核后可唤醒',
        path: '/funnel/event/:inquiryId',
        danger: true,
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
          { name: 'toStage', label: '目标阶段', type: 'select', options: ['lost'], required: true, defaultValue: 'lost' },
          { name: 'reason', label: '丢单原因', type: 'textarea', required: true },
        ],
        submitText: '标记丢单',
      },
    ],
    lists: [
      {
        title: '有效询盘（按阶段操作）',
        note: '赢单 / 丢单均通过漏斗事件提交，阶段不可直写',
        path: '/triplegate/inquiries',
        query: { limit: 50 },
        columns: INQUIRY_COLUMNS,
        detail: { label: '事件时间轴', path: '/funnel/events/:id' },
        rowActions: [ACT_WON, ACT_LOST, ACT_ADVANCE_STAGE],
      },
    ],
  },
};

export { STAGES };

// M3 销售转化：转化漏斗（本人有权查看的询盘线索）→ 背调审核 → 跟单草稿审定发送 → 报价审批会签 → 赢单/输单。
import type { ActionDef, ColumnDef, FieldDef, JsonSubFieldDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import {
  ACT_ADVANCE_STAGE,
  ACT_CLAIM_ROW,
  INQUIRY_COLUMNS,
  PAYMENT_RISKS,
  STAGES,
} from './shared.js';

const ACT_WON: ActionDef = {
  key: 'won',
  label: '确认赢单',
  when: '凭证齐备后由严格上级确认；表单内已并入赢单门禁校验，可打开即查、先归档 PI 刷新门禁再提交确认（自确认会被拒）',
  path: '/won/confirm',
  rowDefaults: { inquiryId: 'id' },
  wonGateCheck: true,
  fields: [
    { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
    { name: 'toStage', label: '目标阶段', type: 'select', options: ['S8'], required: true, defaultValue: 'S8' },
    { name: 'reason', label: '确认理由', type: 'textarea', required: true },
    { name: 'pi', label: 'PI / 合同凭证', type: 'file', required: true, maxSizeMB: 5, hint: '必传：销售合同 / PI（图片 PNG / JPEG / WEBP / GIF 或 PDF，单个 ≤5MB）；可先点下方「归档当前 PI 并校验」预归档并刷新门禁，直接点「确认赢单」也会一并归档' },
  ],
  submitText: '确认赢单',
};

const ACT_LOST: ActionDef = {
  key: 'lost',
  label: '标记输单',
  when: '须填原因；主管复核后可唤醒',
  path: '/funnel/event/:id',
  danger: true,
  fields: [
    { name: 'toStage', label: '目标阶段', type: 'select', options: ['lost'], required: true, defaultValue: 'lost' },
    { name: 'reason', label: '输单原因', type: 'textarea', required: true },
  ],
  submitText: '标记输单',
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

// ── M3-02 分派（承接 M6-05 分派与公私海规则的执行入口）────────────────────
// 口径（2026-12-15 收窄可见性；2026-12-25 操作落点调整）：本页仅「销售部主管及以上」可见可操作；
// 分派 / 改派 / 回收到公海不再做成页面级「按询盘编号填表」，全部落到列表行内（列表可切换公海 / 私海）。
// 后端能力点持有者（0004b_assign / 0039_workbench_escalation / 0052_assign_sea_sales_only）：
//  assign:execute  → 销售主管（本组，0052 补授）/ 销售部经理（全公司）；市场/运营岗已撤销
//  ownership:manage→ 销售主管（本组）/ 销售部经理（全公司）
//  ownership:claim → 销售专员（本人）——认领入口在「转化漏斗」行内「认领」，不在本页
// 市场/运营线（marketing_manager / ops_supervisor / ops_specialist）不属 M3 模块（模块 roles＝销售线），
// 本就看不到本页；其历史遗留的分派能力已由 0052 撤销（M2「有效询盘列表」行内已无「分派」）。
const OWNERSHIP_MANAGE_ROLES = ['sales_supervisor', 'sales_manager'];

/**
 * 行内「改派」（原页面级「按询盘编号改派」）：询盘编号取本行，弹窗只填「原归属人（只带出）→ 先选部门再选人」。
 * key 沿用 reassign-by-id，使「转化漏斗」行内「改派」的跨页深链（act=reassign-by-id）继续命中本行弹窗。
 */
const ACT_REASSIGN_SEA_ROW: ActionDef = {
  key: 'reassign-by-id',
  label: '改派',
  when: '把私海线索改派给他人：先选部门再选新归属人（候选含当前私海负载），归属与投影同事务同步并留痕',
  path: '/assign/reassign/:id',
  closeOnSuccess: true, // 回体只是刚选定的新归属人，无回读价值，关窗刷列表即显示
  roles: OWNERSHIP_MANAGE_ROLES,
  rowDefaults: { ownerName: 'owner_name' },
  fields: [
    { name: 'ownerName', label: '原归属人', type: 'text', noSubmit: true, hint: '本行当前归属人（只供核对，不参与提交）' },
    {
      name: 'toDeptId',
      label: '新归属人部门',
      type: 'select',
      required: true,
      noSubmit: true,
      optionsFrom: { path: '/assign/candidates', valueKey: 'dept_id', labelKey: 'dept_name', dedupe: true },
      placeholder: '请先选择部门',
    },
    {
      name: 'toPersonId',
      label: '选择新归属人',
      type: 'select',
      required: true,
      valueAsNumber: true,
      optionsFrom: { path: '/assign/candidates', valueKey: 'person_id', label: (r) => `${String(r.real_name ?? r.person_id)}（负载 ${String(r.current_load ?? 0)}）`, deptField: 'toDeptId', deptKey: 'dept_id' },
      placeholder: '先选部门，再选新归属人',
      hint: '候选取自分派候选池（含当前私海负载），按上方所选部门过滤',
    },
  ],
  submitText: '改派',
  rowVisible: (row) => row.sea === 'private',
};

/**
 * 公海行内「认领」：不选人、不填表，行内确认后直接把线索归入操作人本人私海。
 * 后端 POST /assign/claim-self/:id（ownership:manage）复用 claim() 同一套口径：
 * 撞单拦截（主管可越他人私海）+ 本人私海负载上限 + 保护期起算；账号未关联人员档案会被拒。
 */
const ACT_CLAIM_SEA_ROW: ActionDef = {
  key: 'claim-self',
  label: '认领',
  when: '行内确认即把该线索归入本人私海（不走弹窗选人）；受本人私海负载上限约束，账号须已关联人员档案',
  path: '/assign/claim-self/:id',
  direct: true, // 无待填字段：行内直接执行 + 行内提示 + 刷列表
  confirmText: '认领后该线索直接归入你的私海，确认？',
  roles: OWNERSHIP_MANAGE_ROLES,
  rowVisible: (row) => row.sea !== 'private',
  resultToast: () => ({ type: 'success', text: '已认领入本人私海' }),
};

/**
 * 公海行内「分派」：弹窗表单与「改派」完全一致（原归属人只带出 → 先选部门再选人），
 * 同样走 POST /assign/reassign/:id（公海行无归属人，后端留痕自动记为「主管分派」）。
 * 不用 POST /assign/manual/:id：那个端点只给「AI 未落到人」的线索且强填说明，对已带残留归属人的行会直接被拒。
 */
const ACT_ASSIGN_SEA_ROW: ActionDef = {
  ...ACT_REASSIGN_SEA_ROW,
  key: 'assign-by-id',
  label: '分派',
  when: '把公海线索分派给指定归属：先选部门再选归属人（候选含当前私海负载），归属与投影同事务同步并留痕',
  submitText: '分派',
  rowVisible: (row) => row.sea !== 'private',
};

/** 行内「回收到公海」（原页面级「按询盘编号回收到公海」）：只给私海行，确认即回公海待分派。 */
const ACT_RELEASE_SEA_ROW: ActionDef = {
  key: 'release-by-id',
  label: '回收到公海',
  when: '把私海线索收回公海（待分派），回收后可被他人认领',
  path: '/assign/release/:id',
  closeOnSuccess: true, // 后端只返 {ok:true}：确认后直接关窗刷列表
  roles: OWNERSHIP_MANAGE_ROLES,
  danger: true,
  confirm: '回收后该询盘回到公海，可被他人认领。确认回收？',
  submitText: '回收',
  rowVisible: (row) => row.sea === 'private',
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

// ── M3 转化漏斗行操作（顺序即用户口径：详情 → 认领 → 退单/回收 → 改派 → 事件时间轴 → 背调 → 跟进 → 报价 → 寄样 → 赢单）──────
/**
 * 行内「认领」：销售线都显示；已在私海（已派单）的行按钮虚化不可点，
 * 还在公海的行可点——实际只有持 ownership:claim 的销售专员能认领成功。
 * 判定一律用 row.sea（后端 claim() 的撞单也只看归属记录），不用 row.owner_person_id：
 * 那只是 inquiry 上的投影列，公海行也可能有历史残留值。
 */
const ACT_CLAIM_LEAD_ROW: ActionDef = {
  ...ACT_CLAIM_ROW,
  rowDisabled: (row) => row.sea === 'private',
  disabledHint: '该线索已派单，不能再认领；如需转给他人请用「改派」，或用「退单/回收」退回公海',
};

/**
 * 行内「退单/回收」：把已派单线索退回公海（待分派），阶段一并回 S3 线索分派；理由必填并写入事件时间轴。
 * 「退单」= 主动退回（本行入口），「回收」= 超时被动回应（走 M3-02 回收扫描）；两者结果相同（都回公海待分派）。
 * 后端：POST /assign/return/:id（ownership:manage，先校验可退 → 写阶段事件 → 释放归属）。
 */
const ACT_RETURN_ROW: ActionDef = {
  key: 'return',
  label: '退单/回收',
  when: '已派单线索退回公海（待分派），阶段一并回 S3 线索分派；理由必填并写入事件时间轴留痕（主动退单；被动回收走「分派」页回收扫描）',
  path: '/assign/return/:id',
  closeOnSuccess: true, // 退单即终态：回体的 stageEvent 属阶段事件流水（「事件时间轴」可回查），弹窗里无需再看一遍
  roles: OWNERSHIP_MANAGE_ROLES,
  danger: true,
  confirm: '退单/回收后该线索回到公海（待分派）可被他人认领，阶段回退到 S3 线索分派，理由写入事件时间轴留痕。确认？',
  fields: [
    {
      name: 'reason',
      label: '退单/回收理由',
      type: 'textarea',
      required: true,
      placeholder: '例：归属人长期无响应 / 客户需求与本人产品线不符',
      hint: '必填；理由写入归属备注与漏斗事件流（事件时间轴可查）',
    },
  ],
  submitText: '确认退回公海',
  // 只给私海行：公海行无归属人，不存在「退回公海」（按海别而非投影列判定）
  rowVisible: (row) => row.sea === 'private',
  rowDisabled: (row) => row.funnel_stage === 'S8' || row.funnel_stage === 'lost',
  disabledHint: 'S8 已成交 / 已输单为终态，不可退单/回收',
};

/**
 * 行内「改派」：不就地弹表单，跳到 M3-02「分派」页的私海列表，按本行询盘编号定位并自动弹开行内「改派」表单
 *（goto.fill 的 sea 会直接把列表切到私海页签）；仅持 ownership:manage 的主管及以上可见（与退单同权限）。
 */
const ACT_REASSIGN_LEAD_ROW: ActionDef = {
  key: 'goto-reassign',
  label: '改派',
  when: '把已派单线索改派给他人：跳到「分派」页私海列表定位本行并弹开「改派」表单，选新归属人后提交',
  // 站内 SPA 跳转占位路径（与 gotoStage 同款模板串写法，不发 API 请求，故不计入 routecheck 比对）
  path: `/app/M3/assign-sea`,
  goto: { path: `/app/M3/assign-sea`, focusKey: 'id', act: 'reassign-by-id', fill: { id: 'id', ownerName: 'owner_name', sea: 'sea' } },
  roles: OWNERSHIP_MANAGE_ROLES,
  // 只给私海行：公海行无归属人，应走「认领 / 分派」（按海别而非投影列判定）
  rowVisible: (row) => row.sea === 'private',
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
 * 可点判定基准 = 列表「当前状态」结果值（domain resolveFunnelStatus 的闭集），命中 ready 集才可点，否则虚化并给悬停提示。
 * 阶段按钮可操作集（2026-12-21 用户按状态重定，见下方 READY_* 表）：背调在 S3（已分派）与 S4 待背调做，S4待背调 不可跟进；
 * 输单不再整行隐藏，而是照常显示、按各自状态可唤醒（不可点者为虚）。
 */
function gotoStage(label: string, key: string, itemKey: string, ready: string[], missing: string, act?: string, fill?: Record<string, string>): ActionDef {
  return {
    key,
    label,
    path: `/app/M3/${itemKey}`,
    goto: { path: `/app/M3/${itemKey}`, focusKey: 'id', act, fill },
    rowDisabled: (row) => !ready.includes(String(row.current_status ?? '')),
    disabledHint: missing,
  };
}

// 各阶段动作的「可点」状态集（2026-12-21 用户按状态重定（覆盖 12-18 版），不能操作者虚化）：
//   背调：S3已分派 与 S4待背调 可点（S4 就是背调环节，背调尚未出终论时必须能做）；S4已背调 / S4背调未通过 及后续阶段虚化（无需再做）；
//   跟进：S4已背调 / S4*（未通过）/ S5*（含 S5已输单）/ S8已输单 / 已输单（输单可唤醒）；**S4待背调 不可点**（背调未完不得先跟进）；S6、S7、S8已成交不可点；
//   报价：S5*（含 S5已输单）/ S6 / S7 / S8已输单 / 已输单；S4、S8已成交不可点；
//   寄样 / 赢单：S6 / S7 / S8已输单；其余不可点（S6→S8 属合法跳级，故二者同集）；
//   S8已成交为赢单终态，四个推进按钮全部不可点。
const READY_DILIGENCE = ['S3已分派', 'S4待背调'];
const READY_FOLLOWUP = ['S4已背调', 'S4背调未通过', 'S5已首响', 'S5已二次跟进', 'S5已三次跟进', 'S5已输单', '已输单', 'S8已输单'];
const READY_QUOTATION = ['S5已首响', 'S5已二次跟进', 'S5已三次跟进', 'S5已输单', '已输单', 'S6已报价', 'S7已寄样', 'S8已输单'];
const READY_SAMPLE_WON = ['S6已报价', 'S7已寄样', 'S8已输单'];

// 「背调」与「报价 / 寄样」同理：跳 M3-03 背调页时带 act=run，除按本询盘 focus 定位外，页面自动弹开「背调」（选数据源 → 取证 → 生成报告）表单；
// 同时带 f_channel / f_customerId（漏斗行已有值），使表单弹出即按本询盘渠道与客户预填，不必再手选（渠道影响快/深调方案）。
const ACT_GOTO_DILIGENCE = gotoStage(
  '背调',
  'goto-diligence',
  'diligence-detail',
  READY_DILIGENCE,
  '背调在「S3 已分派」与「S4 待背调」环节执行：未分派请先认领/由主管分派，背调已出结果（S4已背调/S4背调未通过）及后续阶段无需再做',
  'run',
  { channel: 'channel', customerId: 'customer_id' },
);
const ACT_GOTO_FOLLOWUP = gotoStage('跟进', 'goto-followup', 'followup', READY_FOLLOWUP, '当前状态不可「跟进」：需背调环节出结果后（S4已背调/S4背调未通过）起、S5 全阶段，及可唤醒的输单可用（S4 待背调请先做背调）');
// 「报价」特殊：跳报价页同时带 act=create，使页面自动按本询盘定位并弹开「新建报价单」表单（而非仅定位）。
const ACT_GOTO_QUOTATION = gotoStage('报价', 'goto-quotation', 'quotation', READY_QUOTATION, '当前状态不可「报价」：仅 S5 起（S5/S6/S7）及可唤醒的输单可用', 'create');
// 「寄样」与「报价」同理：跳寄样页时带 act=create + fill（本行询盘编号 → 表单 inquiryId），
// 使页面级「登记寄样」表单自动弹开并按本询盘预填询盘编号（而非仅定位列表）。
const ACT_GOTO_SAMPLE = gotoStage('寄样', 'goto-sample', 'sample', READY_SAMPLE_WON, '当前状态不可「寄样」：仅 S6 已报价 / S7 已寄样 / S8已输单可用', 'create', { inquiryId: 'id' });
// 「赢单」：跳 M3-07 赢单页时带 act=pi-modify，使页面按本询盘 focus 定位并直接弹开 PI 制作表单（Agent 初稿 → 归属人审核提交会签）；
// 原「确认赢单」（act=won）仍保留在 M3-07 行内，待 PI 会签通过、签署件归档后由严格上级确认。
const ACT_GOTO_WON = gotoStage('赢单', 'goto-won', 'won', READY_SAMPLE_WON, '当前状态不可「赢单」：仅 S6 已报价 / S7 已寄样 / S8已输单可用（跳转后打开 PI 制作表单，提交会签）', 'pi-modify');

// ── M3-07 PI 制作与会签（Agent 初稿 → 归属人审核提交 → M6-09「PI会签」执行链）─────────────────
const PI_STATUS_LABELS: Record<string, string> = { draft: '草稿', pending_countersign: '待会签', approved: '会签通过', rejected: '已否决' };

/**
 * 「PI修改」打开专业 PI 与大货单制作工作台（component='pi-studio'）：
 * 多行明细同时驱动 PI 与大货单，支持大货生产/验货要素填写、同源纸面预览与标准 Word/Excel 下载；
 * 第一列表（询盘行）与第二列表（PI 记录行）使用不同 key，避免 M3-01「赢单」跳转深链（act=pi-modify）同时命中两个列表。
 * 弹窗内按 row.inquiry_id ?? row.id 解析询盘编号，并自行拉取 /won/pi-form/preview 回显初稿。
 */
const ACT_PI_MODIFY: ActionDef = {
  key: 'pi-modify',
  label: 'PI修改',
  when: '打开专业 PI 与大货单制作工作台：AI 初稿（含明细行与大货生产要素），归属人可保存草稿、下载标准 Word/Excel 文档或审核提交会签',
  method: 'POST',
  path: '/won/pi-form/submit',
  component: 'pi-studio',
};
const ACT_PI_EDIT: ActionDef = { ...ACT_PI_MODIFY, key: 'pi-edit' };

const ACT_PI_CS_DECIDE: ActionDef = {
  key: 'pi-cs-decide',
  label: '会签决定',
  when: '财务 / 法务 / 产品 / 总经理四方并行会签，由该职能会签节点被指人本人（或其已授权受托人）作出放行 / 否决结论；否决须填理由并整单退回（其余待决节点自动取消），四方全部放行后 PI 单据生效',
  path: '/won/pi-form/nodes/:node_id/decide',
  rowVisible: (r) => r.node_id != null && r.can_decide === true,
  closeOnSuccess: true,
  fields: [
    { name: 'to', label: '会签结论', type: 'select', options: ['approved', 'rejected'], optionLabels: { approved: '放行', rejected: '否决' }, required: true },
    { name: 'reason', label: '会签意见 / 否决理由', type: 'textarea', hint: '否决时必填理由，退回 PI 归属人修改；放行可不填' },
  ],
  submitText: '提交决定',
};

const LIST_PI_RECORDS: ListDef = {
  title: 'PI 制作与会签',
  note: 'PI 草稿 / 待会签 / 会签通过 / 已否决全程留痕（不写赢单归档门禁）；PI 按财务/法务/产品/总经理四方并行会签，全部放行生效、任一否决整单退回；触发门槛与会签人委托在「规则设置 → 审批会签规则」的「PI/合同会签」行维护；赢单确认请回上方列表操作',
  path: '/won/pi-form/list',
  query: { limit: 100 },
  search: [
    { name: 'inquiryId', label: '询盘编号', kind: 'text' },
    { name: 'status', label: 'PI 状态', kind: 'select', options: ['draft', 'pending_countersign', 'approved', 'rejected'], optionLabels: PI_STATUS_LABELS },
  ],
  columns: [
    { key: 'inquiry_id', label: '询盘编号', width: 80 },
    { key: 'pi_no', label: 'PI 编号', width: 160 },
    { key: 'pi_version', label: '版本', width: 64 },
    { key: 'buyer_name', label: '买方公司', width: 140 },
    { key: 'product_name', label: '品名', width: 130 },
    { key: 'amount_text', label: '总金额', width: 120 },
    { key: 'owner_name', label: '归属人', width: 90 },
    { key: 'status', label: 'PI 状态', status: true, width: 110, labels: PI_STATUS_LABELS },
    { key: 'assignee_text', label: '当前会签人', width: 130 },
    { key: 'cs_note', label: '会签 / 否决说明', width: 180 },
    { key: 'updated_text', label: '更新时间', width: 140 },
  ],
  rowActions: [ACT_PI_EDIT, ACT_PI_CS_DECIDE],
  emptyText: '暂无 PI 制作记录（可在上方可赢单询盘行内点「PI修改」开始制作）',
};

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

// M3-02 只列一个「询盘线索列表」，顶部卡片式页签切换公海 / 私海（GET /assign/sea?sea=）：
// 公海行内 询盘详情 / 事件时间轴 / 认领 / 分派；私海行内 询盘详情 / 事件时间轴 / 改派 / 回收到公海。
// 行级差异由 rowActions 的 rowVisible 按 row.sea 控制，两个页签共用同一套列与弹窗。
const LIST_SEA_LEADS: ListDef = {
  title: '询盘线索列表',
  note: '卡片式页签切换公海 / 私海（海别以归属记录为权威，公海线索无归属人：归属人列显示「未分配」、分派时间留空）：公海行内「认领」（行内确认即归入本人私海，受本人负载上限约束）与「分派」（先选部门再选归属人）；私海行内「改派」「回收到公海」；销售专员自行领取请到「转化漏斗」行内「认领」（撞单会被拦截）',
  path: '/assign/sea',
  query: { limit: 100 },
  segmented: {
    param: 'sea',
    options: [
      { value: 'public', label: '公海' },
      { value: 'private', label: '私海' },
    ],
    default: 'public',
  },
  columns: [
    { key: 'id', label: '询盘编号', width: 80 },
    { key: 'subject', label: '主题', width: 180 },
    { key: 'channel', label: '渠道', width: 100 },
    { key: 'level', label: '等级', status: true, width: 70 },
    { key: 'customer_id', label: '客户编号', width: 80 },
    { key: 'owner_name', label: '归属人', width: 90 },
    { key: 'assigned_at', label: '分派时间', width: 140 },
    { key: 'created_at', label: '入库时间', width: 140 },
  ],
  detail: { label: '询盘详情', path: '/ingest/raw/:raw_id', rowVisible: (row) => row.raw_id != null },
  rowActions: [
    ACT_TIMELINE_ROW,
    ACT_CLAIM_SEA_ROW,
    ACT_ASSIGN_SEA_ROW,
    ACT_REASSIGN_SEA_ROW,
    ACT_RELEASE_SEA_ROW,
  ],
  emptyText: '该页签暂无线索（可切换上方公海 / 私海页签查看）',
};

// ── M3-05 报价：待报价询盘待办（一行一询盘）───────────────────────────────────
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
const SIGNER_LABELS: Record<string, string> = { finance: '财务', product: '产品' };
const PRODUCT_TYPE_LABELS: Record<string, string> = { standard: '标准品', non_standard: '非标（需定制）' };

const QUOT_PENDING_COLUMNS: ColumnDef[] = [
  { key: 'inquiry_id', label: '询盘编号', width: 80 },
  { key: 'channel', label: '渠道', width: 110 },
  { key: 'company_name', label: '客户', width: 140 },
  { key: 'subject', label: '主题', width: 180 },
  { key: 'owner_name', label: '归属人', width: 80 },
  { key: 'pending_task', label: '待办', status: true, width: 110, labels: PENDING_TASK_LABELS },
  { key: 'current_status', label: '当前状态', status: true, width: 120 },
  { key: 'quotation_version', label: '报价版本', width: 80 },
  { key: 'quotation_status', label: '报价单状态', status: true, width: 100, labels: QUOT_STATUS_LABELS },
  { key: 'node_signer_function', label: '待决会签', status: true, width: 90, labels: SIGNER_LABELS },
];

/** 报价 15 要素结构化录入定义：界面只显示中文标签，提交给后端的仍是原英文要素键。 */
const QUOT_ELEMENT_JSON_FIELDS: JsonSubFieldDef[] = [
  { key: 'product_name', label: '品名', required: true, placeholder: '如 玻璃香水瓶 100ml' },
  { key: 'model', label: '型号', required: true, placeholder: '如 PB-100' },
  { key: 'hs_code', label: 'HS 编码', required: true, placeholder: '如 701090' },
  { key: 'spec', label: '规格', required: true, placeholder: '如 100ml 透明玻璃配喷雾泵' },
  { key: 'quantity', label: '采购数量', type: 'number', required: true, placeholder: '如 5000' },
  { key: 'unit_price', label: '单价', type: 'number', required: true, placeholder: '如 1.85' },
  {
    key: 'currency',
    label: '币种',
    type: 'select',
    required: true,
    options: ['USD', 'EUR', 'CNY', 'GBP', 'JPY'],
    optionLabels: { USD: '美元', EUR: '欧元', CNY: '人民币', GBP: '英镑', JPY: '日元' },
    placeholder: '请选择币种',
  },
  {
    key: 'incoterm',
    label: '贸易术语',
    type: 'select',
    required: true,
    options: ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DPU', 'DAP', 'DDP'],
    optionLabels: {
      EXW: '工厂交货（EXW）', FCA: '货交承运人（FCA）', FAS: '船边交货（FAS）', FOB: '船上交货（FOB）',
      CFR: '成本加运费（CFR）', CIF: '成本保险加运费（CIF）', CPT: '运费付至（CPT）', CIP: '运费保险付至（CIP）',
      DPU: '卸货地交货（DPU）', DAP: '目的地交货（DAP）', DDP: '完税后交货（DDP）',
    },
    placeholder: '请选择国际贸易术语',
  },
  { key: 'incoterm_place', label: '交货地点', required: true, placeholder: '如 汉堡港' },
  { key: 'payment_term', label: '付款条件', required: true, placeholder: '如 30% 定金，发货前付清尾款' },
  { key: 'lead_time', label: '交期', required: true, placeholder: '如 25 天' },
  { key: 'validity_days', label: '报价有效期（天）', type: 'number', required: true, placeholder: '如 30' },
  { key: 'moq', label: '起订量', type: 'number', required: true, placeholder: '如 1000' },
  { key: 'packing', label: '包装方式', required: true, placeholder: '如 纸箱加托盘' },
  { key: 'cert_requirement', label: '认证要求', required: true, placeholder: '如 CE、RoHS 或 无特殊要求' },
];

/** 报价要素表单字段（页面级新建与行内新建同源；行内额外把询盘编号按行预填）。 */
const QUOT_CREATE_FIELDS: FieldDef[] = [
  { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
  {
    name: 'elements',
    label: '报价要素明细',
    type: 'json',
    jsonMode: 'fields',
    jsonFields: QUOT_ELEMENT_JSON_FIELDS,
    required: true,
    hint: '共 15 项要素，缺项禁止提审；从待报价询盘行内新建时已按询盘要素自动带出，请按缺项提示补齐余下项',
  },
  { name: 'currency', label: '币种', defaultValue: 'USD' },
  { name: 'amountUsd', label: '金额（美元）', type: 'number' },
  { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
  { name: 'paymentRisk', label: '付款风险', type: 'select', options: PAYMENT_RISKS },
  {
    name: 'productType',
    label: '产品类型',
    type: 'select',
    options: ['standard', 'non_standard'],
    optionLabels: PRODUCT_TYPE_LABELS,
    defaultValue: 'standard',
    hint: '标准品仅需财务会签；非标（需定制）额外加产品会签（评估设计方案与核算成本）',
  },
];

const ACT_QUOTE_CREATE_ROW: ActionDef = {
  // key 沿用原页面级动作名（create / decide）：工作台「去报价」深链与 workbench_task_config 内置行无需改动即可命中本行操作
  key: 'create',
  label: '新建报价单',
  when: '自动带出询盘已提取要素（品名 / 数量 / 币种）并按行预填询盘编号；客户目标价仅作参考，不预填为报价单价；缺成本项时报价不出现任何数字，含税 / 大额 / 高风险自动升审批档',
  path: '/quotation',
  // 初值与缺项提示走同一个只读接口：elements 结构化预填，详情区以中文标签回显已带出与待补要素
  defaultsFrom: '/quotation/draft-preview?inquiryId=:inquiry_id',
  detailPath: '/quotation/draft-preview?inquiryId=:inquiry_id',
  detailTitle: '要素预填与缺项提示',
  rowDefaults: { inquiryId: 'inquiry_id' },
  // 与行内「修改」互斥：已有可就地修改的报价单（草稿 / 待审批 / 已驳回）时禁止并行新建，一律走「修改」调出原单改后重新提交会签
  //（修改已覆盖旧「另起新版草稿取代旧稿」的场景）；仅无单、或最新单已批准 / 已作废时才可新建（已批准更宜到「已报价询盘」重新报价）。
  rowDisabled: (r) => r.quotation_id != null && r.quotation_status !== 'approved' && r.quotation_status !== 'voided',
  disabledHint: '该询盘已有报价单（草稿 / 待审批 / 已驳回），不能并行新建；请用行内「修改」就地调整并重新提交会签（已批准的请到「已报价询盘」用「重新报价」另起新版）',
  fields: QUOT_CREATE_FIELDS,
  submitText: '创建草稿',
};

/** 修改表单字段：与新建同源但去掉询盘编号（按行 quotation_id 定位单）；defaultsFrom 按本单当前值预填。 */
const QUOT_MODIFY_FIELDS: FieldDef[] = [
  { name: 'elements', label: '报价要素明细', type: 'json', jsonMode: 'fields', jsonFields: QUOT_ELEMENT_JSON_FIELDS, required: true, hint: '共 15 项要素，缺项禁止提审；已按本单现有要素预填，请在此基础上修改后重新提交会签' },
  { name: 'currency', label: '币种', defaultValue: 'USD' },
  { name: 'amountUsd', label: '金额（美元）', type: 'number' },
  { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
  { name: 'paymentRisk', label: '付款风险', type: 'select', options: PAYMENT_RISKS },
  { name: 'productType', label: '产品类型', type: 'select', options: ['standard', 'non_standard'], optionLabels: PRODUCT_TYPE_LABELS, hint: '标准品仅需财务会签；非标（需定制）额外加产品会签' },
];

/**
 * 行内「修改」：调出该询盘已有报价单就地改要素/金额/折扣/产品类型，保存后清除旧会签节点并重新提交会签（回待审批）。
 * 仅对已出单行可见；已批准 / 已作废的单不可就地改（后者请到「已报价询盘」用「重新报价」另起新版）。
 */
const ACT_MODIFY_QUOT_ROW: ActionDef = {
  key: 'modify-quot',
  label: '修改',
  when: '调出已有报价单就地修改要素 / 金额 / 折扣 / 产品类型，保存后清除旧会签节点并重新提交会签（回待审批）；已批准的单请改用「重新报价」另起新版',
  path: '/quotation/:quotation_id/modify',
  rowIdKey: 'quotation_id',
  defaultsFrom: '/quotation/:quotation_id/edit-preview',
  rowVisible: (r) => r.quotation_id != null,
  rowDisabled: (r) => r.quotation_status === 'approved' || r.quotation_status === 'voided',
  disabledHint: '已批准 / 已作废的报价单不能就地修改；已批准请到「已报价询盘」用「重新报价」另起新版本',
  confirm: '修改后将清除该单当前未决的会签节点，并按新要素重新提交会签（回到待审批）。确认？',
  fields: QUOT_MODIFY_FIELDS,
  submitText: '保存并重新提交会签',
};

/**
 * 行内「取消」：作废该报价单并撤销其未决会签节点；若该询盘已进入 S6 已报价且无其它已批准报价单，一并退回 S5 线索跟进（回到前一状态）。
 */
const ACT_CANCEL_QUOT_ROW: ActionDef = {
  key: 'cancel-quot',
  label: '取消',
  when: '作废该报价单并撤销其未决会签节点；若该询盘已进入 S6 已报价且无其它已批准报价单，一并退回 S5 线索跟进',
  path: '/quotation/:quotation_id/cancel',
  rowIdKey: 'quotation_id',
  danger: true,
  rowVisible: (r) => r.quotation_id != null,
  rowDisabled: (r) => r.quotation_status === 'voided',
  disabledHint: '该报价单已取消（作废）',
  confirm: '取消后该报价单作废、未决会签节点撤销；符合条件时询盘退回前一状态（S6→S5）。确认？',
  closeOnSuccess: true,
  fields: [{ name: 'reason', label: '取消理由', type: 'textarea', required: true, hint: '必填；写入审计留痕' }],
  submitText: '确认取消',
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
  when: '对该询盘最新报价单的待决会签节点（财务/产品）放行 / 否决；否决则整单驳回',
  path: '/quotation/nodes/:node_id/decide',
  rowIdKey: 'node_id',
  rowVisible: (r) => r.node_id != null,
  roles: COUNTERSIGN_ROLES,
  fields: COUNTERSIGN_FIELDS,
  submitText: '提交决定',
};

// ── M3-05 报价：已报价商机列表（页面下部，一行一询盘：已出过报价单的商机）─────────────
// 与上方「待报价询盘」互补：这里给出标品/非标与报价单概况，行内「报价单」打开专业报价单工作台预览/下载、「重新报价」另起新版本。
const QUOT_LISTED_COLUMNS: ColumnDef[] = [
  { key: 'inquiry_id', label: '询盘编号', width: 80 },
  { key: 'channel', label: '渠道', width: 110 },
  { key: 'company_name', label: '客户', width: 140 },
  { key: 'subject', label: '主题', width: 180 },
  { key: 'owner_name', label: '归属人', width: 80 },
  { key: 'quotation_product_type', label: '标品/非标', status: true, width: 110, labels: PRODUCT_TYPE_LABELS },
  { key: 'quotation_version', label: '报价版本', width: 80 },
  { key: 'quotation_status', label: '报价单状态', status: true, width: 100, labels: QUOT_STATUS_LABELS },
  { key: 'quotation_amount', label: '报价金额', width: 100 },
  { key: 'quotation_currency', label: '币种', width: 70 },
  { key: 'node_signer_function', label: '待决会签', status: true, width: 90, labels: SIGNER_LABELS },
];

/** 重新报价（另起新版本）：仅已批准 / 已驳回的单可另起新版（版本链不覆盖），要素缺项禁止提审同口径。 */
const ACT_REQUOTE_ROW: ActionDef = {
  key: 'requote',
  label: '重新报价',
  when: '对该询盘最新报价单另起新版本（版本号 +1、关联上一版本、退回草稿）；已批准版本不可覆盖',
  path: '/quotation/:quotation_id/revise',
  rowIdKey: 'quotation_id',
  rowDisabled: (r) => r.quotation_status !== 'approved' && r.quotation_status !== 'rejected',
  disabledHint: '该报价单尚未批准 / 驳回（草稿或审批中），不能另起新版；请先完成或驳回当前单再重新报价',
  defaultsFrom: '/quotation/draft-preview?inquiryId=:inquiry_id',
  fields: [
    { name: 'elements', label: '报价要素明细', type: 'json', jsonMode: 'fields', jsonFields: QUOT_ELEMENT_JSON_FIELDS, required: true, hint: '整表替换为新要素（共 15 项，缺项禁止提审）；已按本询盘要素预填初值，如需沿用上一版明细请对照行内「报价单」详情修改' },
    { name: 'amountUsd', label: '金额（美元）', type: 'number' },
    { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
    {
      name: 'productType',
      label: '产品类型',
      type: 'select',
      options: ['standard', 'non_standard'],
      optionLabels: PRODUCT_TYPE_LABELS,
      hint: '留空沿用上一版产品类型；标准品仅财务会签，非标额外加产品会签',
    },
  ],
  submitText: '生成新版本',
};

/** 报价单：打开专业外贸报价单工作台（生成与编辑单据资料、纸面预览、保存提审与 Word/Excel/PDF 下载）。 */
const ACT_VIEW_QUOT_ROW: ActionDef = {
  key: 'view-quot',
  label: '报价单',
  when: '打开专业外贸报价单工作台：按外贸 Quotation 与 CRM/ERP 标准生成单据头、买卖抬头、贸易条款、多行明细与大写金额，支持保存同步要素、提交会签、下载 Word/Excel 与打印另存 PDF',
  path: '/quotation/doc-preview',
  component: 'quotation-studio',
  rowVisible: (r) => r.quotation_id != null,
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
        // 操作列顺序：详情（list.detail）→ 认领 → 退单/回收 → 改派 → 事件时间轴 → 背调 → 跟进 → 报价 → 寄样 → 赢单；
        // 各阶段动作不在本行直接执行，而是跳到二级菜单对应阶段页面操作（带 focus 深链定位本行）；
        // 上一环节未完成的按钮虚化不可点（悬停给缺哪个凭证），与后端阶段跃迁前置门同户口径。
        rowActions: [
          ACT_CLAIM_LEAD_ROW,
          ACT_RETURN_ROW,
          ACT_REASSIGN_LEAD_ROW,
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
    note: '本页是分派与公私海的业务操作入口，仅销售部主管及以上（销售主管 / 销售部经理）可见可操作：列表顶部卡片式页签切换公海 / 私海，分派 / 改派 / 回收到公海均在各自行内执行；另有超时回收扫描手动入口；规则口径（匹配策略、保护期、认领上限）见「规则设置 → 分派规则」（两类规则已合并为一页）；销售专员的公海认领在「转化漏斗」行内「认领」。',
    actions: [ACT_RECYCLE_SWEEP],
    lists: [LIST_SEA_LEADS],
  },

  // 'M3/followup' 已改走专用组件 FollowupPage（menu.ts render='followup'）：AI 草稿弹窗、待跟进询盘列表、
  // 待审定草稿与 触达门/回执/许可/例外 均在页内实现，不再挂 PageSpec。

  'M3/quotation': {
    // 不再挂页面级「需要做什么操作」区块：新建报价单 / 会签决定 已收口到「待报价询盘」行内（同名 key：create / decide），
    // 上级批准 / 驳回 / 修订在下方「报价单（按编号查询后操作）」列表按单号处理。
    lists: [
      {
        title: '待报价询盘',
        note: '一行一询盘：待出单（尚无已批准报价单）与待会签（最新单挂着待决职能会签节点）；可见范围与转化漏斗线索列表同源',
        path: '/quotation/pending-inquiries',
        idKey: 'inquiry_id',
        columns: QUOT_PENDING_COLUMNS,
        detail: { label: '询盘详情', path: '/ingest/raw/:raw_id', rowVisible: (row) => row.raw_id != null },
        rowActions: [ACT_QUOTE_CREATE_ROW, ACT_VIEW_QUOT_ROW, ACT_MODIFY_QUOT_ROW, ACT_CANCEL_QUOT_ROW, ACT_COUNTERSIGN_ROW],
        emptyText: '当前没有处于报价环节的待办询盘（已出单并走完审批的询盘不在此列）',
      },
      {
        title: '已报价询盘',
        note: '一行一询盘：本人有权查看、且已出过报价单（任意版本）的商机，以最新一版报价单展示标品/非标、版本、状态与待决会签；行内可打开专业报价单工作台预览与下载 Word/Excel、另起新版本重新报价',
        path: '/quotation/quoted-inquiries',
        idKey: 'inquiry_id',
        columns: QUOT_LISTED_COLUMNS,
        detail: { label: '询盘详情', path: '/ingest/raw/:raw_id', rowVisible: (row) => row.raw_id != null },
        rowActions: [ACT_VIEW_QUOT_ROW, ACT_REQUOTE_ROW, ACT_COUNTERSIGN_ROW],
        emptyText: '暂无已报价的商机（尚无报价单的询盘请先到上方「待报价询盘」出单）',
      },
      {
        title: '报价单（按编号查询后操作）',
        note: '报价单本身无列表接口：输入报价单编号查询，再执行报价单预览下载 / 提交 / 批准 / 驳回 / 修订；待决会签节点随行带出，可在此兜底会签（上方待办列表未含该询盘时用这里）',
        path: '/quotation/:id',
        needsId: '报价单编号',
        columns: [],
        detail: { label: '成本链（脱敏）', path: '/quotation/:id/cost' },
        rowActions: [
          {
            key: 'view-quot-doc',
            label: '报价单',
            when: '打开该报价单的专业报价单纸面预览与 Word/Excel 下载工作台',
            path: '/quotation/doc-preview',
            component: 'quotation-studio',
            rowVisible: (r) => r.id != null,
          },
          {
            key: 'submit',
            label: '提交审批',
            when: '缺要素禁止提审；自决档生成上级已批留痕但仍需财务会签通过后才终批',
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
              { name: 'elements', label: '要素明细', type: 'json', jsonMode: 'fields', jsonFields: QUOT_ELEMENT_JSON_FIELDS, hint: '可逐项填写 15 项新要素；全部留空则沿用上一版要素明细' },
              { name: 'amountUsd', label: '金额（美元）', type: 'number' },
              { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
            ],
            submitText: '生成新版本',
          },
          {
            // 兜底入口：详情接口已带出该单 seq 最小的待决职能会签节点（node_id），无待决节点时按钮不出现
            key: 'decide-node',
            label: '会签决定',
            when: '按单号兜底处理该单待决的会签节点（财务/产品，不受待办列表的询盘可见范围与阶段口径限制）；否决则整单驳回',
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
    // 「需要做什么操作」按钮已下沉到列表行内操作；PI 制作/会签闭环：行内「PI修改」（及下方 PI 列表）+ 会签决定。
    lists: [
      {
        title: '可赢单询盘（PI修改 / 赢单 / 输单操作）',
        note: '仅列处于可赢单阶段的询盘（S6已报价 / S7已寄样 / S8已输单可唤醒）；「PI修改」打开专业 PI 与大货单制作工作台（Agent 初稿、多行明细、大货要素填写、标准 Word/Excel 下载，归属人保存草稿或提交会签）；赢单门禁校验已并入「确认赢单」表单内，PI 会签通过后仍需归档签署件并由严格上级确认赢单',
        path: '/triplegate/inquiries',
        query: { limit: 50, wonReady: 1 },
        columns: INQUIRY_COLUMNS,
        detail: { label: '事件时间轴', path: '/funnel/events/:id' },
        rowActions: [ACT_PI_MODIFY, ACT_WON, ACT_LOST, ACT_ADVANCE_STAGE],
      },
      LIST_PI_RECORDS,
    ],
  },
};

export { STAGES };

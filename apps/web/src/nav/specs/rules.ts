// M6 规则设置（业务口）：只放「业务怎么判、怎么流转」的规则 —— 阈值、口径、名单、节奏、日历。
// 实施人＝市场部经理 / 销售部经理（rule:edit）；变更审核与会签归治理层（rule:approve：gm / owner / 系统管理员）。
// 规则执行入口（分派 / 改派 / 释放 / 公海认领 / 回收扫描）不是规则，已迁 M1「分派与公海」（./m1.ts）；
// 动作策略（放行 / 需确认 / 拒绝）属平台安全护栏，唯一入口在 M9「安全护栏」；M6 规则页现收拢为超时（含页内工作日历）/ 风控 / 境外审核 / 审批会签台账（原事件委托页已并入 M6-09）。
import type { ActionDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import {
  ACT_CALENDAR_UPSERT,
  ACT_SLA_DEADLINE,
  ACT_WEEK_RULE,
  LIST_CALENDAR,
  PAYMENT_RISKS,
  TIERS,
  USER_DEPT_OPTIONS,
  USER_OPTIONS,
} from './shared.js';
import {
  GUARDRAIL_TOOL_LABELS,
  GUARDRAIL_TOOLS,
  PAYMENT_RISK_OPTION_LABELS,
  TIER_LABELS,
} from './system.js';

// ── 风控设置（自 M6-07 迁入，业务口）─────────────────────────────
// 列表 + 操作：每行一个闸门项目（项目 / 闸门阈值 / 状态 / 操作），不堆原始 JSON。
// 读接口挂 risk_gate:view（两经理可读）；写接口仍挂 risk_gate:edit（销售经理 + gm / owner / 系统管理员）。
// 修改 = 审批操作：提交后待审批（不得自审）；审批通过自动跑测试集，全部通过才生效。
const RISK_GATE_ROLES = ['system_admin', 'gm', 'owner', 'sales_manager']; // risk_gate:edit 能力持有者
const RISK_GATE_STATUS_LABELS: Record<string, string> = {
  active: '生效中',
  pending_review: '变更待审批',
  inactive: '未生效',
};

const ACT_RG_EDIT: ActionDef = {
  key: 'risk-gate-edit',
  label: '修改',
  component: 'risk-gate-item',
  path: '/guardrail/risk-gate/change',
  roles: RISK_GATE_ROLES,
  rowVisible: (r) => r.pending_id == null,
};

const ACT_RG_APPROVE: ActionDef = {
  key: 'risk-gate-approve',
  label: '审批通过',
  path: '/guardrail/risk-gate/change/:pending_id/approve',
  direct: true,
  roles: RISK_GATE_ROLES,
  confirmText: '审批通过后自动跑测试集，全部通过才生效',
  rowVisible: (r) => r.status === 'pending_review',
  resultToast: (data) => {
    const d = (data ?? {}) as { activated?: boolean; suite?: { passed?: number; total?: number } };
    return d.activated === false
      ? { type: 'warning', text: `已落库但未生效（测试集 ${d.suite?.passed ?? 0}/${d.suite?.total ?? 0} 未全通过）` }
      : { type: 'success', text: `已生效（测试集 ${d.suite?.passed ?? 0}/${d.suite?.total ?? 0} 全通过）` };
  },
};

const ACT_RG_REJECT: ActionDef = {
  key: 'risk-gate-reject',
  label: '驳回',
  path: '/guardrail/risk-gate/change/:pending_id/reject',
  direct: true,
  danger: true,
  roles: RISK_GATE_ROLES,
  confirmText: '驳回后该变更不生效，阈值保持原值',
  rowVisible: (r) => r.status === 'pending_review',
  resultToast: () => ({ type: 'success', text: '已驳回，阈值保持原值' }),
};

const ACT_AUTHORIZE_TEST: ActionDef = {
  key: 'authorize-test',
  label: '动作授权试算',
  when: '按当前策略与闸门返回放行 / 需确认 / 拒绝；硬规则不可降级',
  path: '/guardrail/authorize',
  adminOnly: true, // 试算走 guardrail:edit，仅系统管理员
  fields: [
    { name: 'tool', label: '动作类型', type: 'select', options: GUARDRAIL_TOOLS, optionLabels: GUARDRAIL_TOOL_LABELS, required: true, placeholder: '请选择要试算的动作' },
    { name: 'tier', label: '承诺级别', type: 'select', options: TIERS, optionLabels: TIER_LABELS },
    { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
    { name: 'amountUsd', label: '金额（美元）', type: 'number' },
    { name: 'paymentRisk', label: '付款风险', type: 'select', options: PAYMENT_RISKS, optionLabels: PAYMENT_RISK_OPTION_LABELS },
    { name: 'text', label: '待检文本', type: 'textarea' },
    { name: 'highRiskClause', label: '含高风险条款', type: 'switch' },
  ],
  submitText: '试算',
  resultTitle: '授权判定',
};

const LIST_RISK_GATE_ITEMS: ListDef = {
  title: '风控闸门阈值',
  note: '修改须提交审批（不得自审）；审批通过后自动跑测试集，全部通过才生效',
  path: '/guardrail/risk-gate/items',
  columns: [
    { key: 'item', label: '项目', width: 240 },
    { key: 'threshold', label: '闸门阈值' },
    { key: 'status', label: '状态', status: true, width: 120, labels: RISK_GATE_STATUS_LABELS },
  ],
  rowActions: [ACT_RG_EDIT, ACT_RG_APPROVE, ACT_RG_REJECT, ACT_AUTHORIZE_TEST],
  emptyText: '闸门配置读取失败',
};

// ── 境外审核规则（自 M9-07 迁入，业务口）─────────────────────────────
// 规则读 / 提交变更挂 rule:view / rule:edit（两经理）；审核与会签挂 rule:approve（gm / owner / 系统管理员），
// 保障「申请人 ≠ 审核人 ≠ 会签人」三方分离；合规强制项不可关闭。
const RULE_APPROVE_ROLES = ['gm', 'owner', 'system_admin']; // rule:approve 能力持有者
const RULE_ADJUSTABLE_LABELS: Record<string, string> = { true: '可调', false: '合规强制' };
const RULE_CHANGE_STATUS_LABELS: Record<string, string> = {
  pending_review: '待审核',
  pending_countersign: '待会签',
  approved: '已生效',
  rejected: '已驳回',
};

const LIST_AGENT_RULE: ListDef = {
  title: '境外 Agent 审核规则（当前生效）',
  note: '合规强制项不可关闭，置信度下限不得低于 0.5；修改须提交变更申请，经审核 + 会签后生效。',
  path: '/compliance/rules/sg-agent-review/items',
  columns: [
    { key: 'item', label: '规则项', width: 240 },
    { key: 'current_value', label: '当前值', ellipsis: true },
    { key: 'adjustable', label: '是否可调', status: true, width: 110, labels: RULE_ADJUSTABLE_LABELS },
  ],
  emptyText: '规则读取失败',
};

const ACT_PROPOSE_AGENT_RULE: ActionDef = {
  key: 'propose-agent-rule',
  label: '提交规则变更申请',
  when: '提交后不立即生效：须另一人审核 + 第三人会签；未填项沿用当前口径',
  path: '/compliance/rules/sg-agent-review/propose',
  fields: [
    { name: 'minConfidence', label: '判定置信度下限', type: 'number', hint: '0–1；合规下限 0.5，低于将被强制抬升' },
    { name: 'minRedactionConfidence', label: '正文剔除置信度下限', type: 'number', hint: '0–1；合规下限 0.5，低于将被强制抬升' },
    { name: 'reason', label: '变更理由', type: 'textarea', required: true, hint: '必填，全程留痕' },
  ],
  configFields: ['minConfidence', 'minRedactionConfidence'],
  submitText: '提交申请',
  resultTitle: '申请结果（编号 / 状态 / 校验告警）',
};

/** 行内审核：仅待审核行可处理；审核人不得为申请人（后端 409 拦）。 */
const ACT_RULE_REVIEW: ActionDef = {
  key: 'rule-review',
  label: '审核',
  when: '审核人不得为申请人（禁止自审）；通过后转待会签，驳回则不生效',
  path: '/compliance/rule-changes/:id/review',
  roles: RULE_APPROVE_ROLES,
  fields: [
    { name: 'approve', label: '审核通过（关闭即驳回）', type: 'switch', defaultValue: true },
    { name: 'note', label: '审核意见', type: 'textarea' },
  ],
  rowVisible: (r) => r.status === 'pending_review',
  submitText: '提交审核结论',
  resultTitle: '审核结果',
};

/** 行内会签：仅待会签行可处理；会签人不得与审核人 / 申请人同一人（后端 409 拦）。 */
const ACT_RULE_COUNTERSIGN: ActionDef = {
  key: 'rule-countersign',
  label: '会签',
  when: '会签人不得与审核人 / 申请人为同一人；会签通过即写回生效（版本 +1）',
  path: '/compliance/rule-changes/:id/countersign',
  roles: RULE_APPROVE_ROLES,
  confirm: '会签通过后该变更立即生效（合规强制项仍不可关闭）。确认会签？',
  fields: [{ name: 'note', label: '会签意见', type: 'textarea' }],
  rowVisible: (r) => r.status === 'pending_countersign',
  submitText: '会签并生效',
  resultTitle: '会签结果',
};

const LIST_RULE_CHANGES: ListDef = {
  title: '规则变更申请',
  note: '申请 / 审核 / 会签三方分离；未完成审核 + 会签的变更一律不生效。',
  path: '/compliance/rule-changes',
  query: { limit: 50 },
  columns: [
    { key: 'id', label: '编号', width: 70 },
    { key: 'rule_label', label: '规则', width: 160 },
    { key: 'change_summary', label: '变更内容', ellipsis: true },
    { key: 'reason', label: '变更理由', ellipsis: true },
    { key: 'status', label: '状态', status: true, width: 100, labels: RULE_CHANGE_STATUS_LABELS },
    { key: 'requested_by', label: '申请人编号', width: 100 },
    { key: 'requested_at', label: '申请时间', width: 150 },
    { key: 'reviewed_by', label: '审核人编号', width: 100 },
    { key: 'countersigned_by', label: '会签人编号', width: 100 },
    { key: 'applied_version', label: '生效版本', width: 90 },
  ],
  rowActions: [ACT_RULE_REVIEW, ACT_RULE_COUNTERSIGN],
  emptyText: '暂无规则变更申请',
  pageSize: 20,
};

// ── 超时规则（M6-06）：漏斗各阶段与 S5 商机跟进三档子阶段的「完成时间 / 预警时间」──
// 规则键＝还没执行的下一步环节（当前状态是结果值，超时预警指向还没执行的环节：S5已二次跟进 → 按「三次跟进」计时）。
// 完成时间＝自上一环节完成（进入当前阶段）起须完成的时限；预警时间＝距完成时间短于该时长即在 M1 预警队列与 M2 / M3 列表提示。
// 规则键共 9 档：S2 询盘审核 / S3 线索分派 / S4 背调 / S5-1 首响 / S5-2 二次跟进 /
//   S5-3 三次跟进 / S6 报价 / S7 寄样 / S8 赢单（S5 主阶段本身不单独计时，由三档子阶段承接；
//   S1 询盘采集不设档——S1 只有「已采集」，下一步恒为 S2）。
// 计时按工作日历（1 工作日 = 9 工作小时）；经理保存即生效（rule:edit），变更留痕在审计事件。
const RULE_EDIT_ROLES = ['marketing_manager', 'sales_manager']; // rule:edit 能力持有者（gm/owner/系统管理员走全开旁路）
const STAGE_DURATION_UNITS = ['work_hours', 'work_days'];
const STAGE_DURATION_UNIT_LABELS: Record<string, string> = { work_hours: '工作小时', work_days: '工作日' };

const ACT_STAGE_TIMEOUT_EDIT: ActionDef = {
  key: 'stage-timeout-edit',
  label: '修改',
  method: 'PATCH',
  path: '/rules/stage-timeout/:stage',
  rowIdKey: 'stage',
  roles: RULE_EDIT_ROLES,
  rowDefaults: {
    completeValue: 'complete_value',
    completeUnit: 'complete_unit',
    warnValue: 'warn_value',
    warnUnit: 'warn_unit',
  },
  fields: [
    { name: 'completeValue', label: '完成时间', type: 'number', hint: '自上一环节完成起须完成的时限；留空＝该环节不设时限' },
    {
      name: 'completeUnit',
      label: '完成时间单位',
      type: 'select',
      options: STAGE_DURATION_UNITS,
      optionLabels: STAGE_DURATION_UNIT_LABELS,
      defaultValue: 'work_hours',
    },
    { name: 'warnValue', label: '预警时间', type: 'number', hint: '距完成时间短于该时长即预警；须短于完成时间；留空＝不预警' },
    {
      name: 'warnUnit',
      label: '预警时间单位',
      type: 'select',
      options: STAGE_DURATION_UNITS,
      optionLabels: STAGE_DURATION_UNIT_LABELS,
      defaultValue: 'work_hours',
    },
  ],
  submitText: '保存并生效',
  closeOnSuccess: true, // 后端回体是整张 9 行阈值表——与页面本表同源，关窗后 ['ops'] 刷新即见新值，不必在弹窗里再看一遍
};

const LIST_STAGE_TIMEOUT: ListDef = {
  title: '漏斗阶段与跟进环节超时阈值',
  note: '规则键＝还没执行的下一步环节（如当前「S5 已二次跟进」按「三次跟进」计时）；完成时间自上一环节完成起算，预警时间进入 M1 预警队列与各列表「超时预警」列；计时按工作日历（1 工作日 = 9 工作小时）。',
  path: '/rules/stage-timeout',
  columns: [
    { key: 'stage_label', label: '阶段', width: 140 },
    { key: 'complete_text', label: '完成时间', width: 130 },
    { key: 'warn_text', label: '预警时间', width: 130 },
    { key: 'source_text', label: '配置来源', width: 110 },
    { key: 'updated_at', label: '最近修改时间', width: 150 },
  ],
  rowActions: [ACT_STAGE_TIMEOUT_EDIT],
  idKey: 'stage',
  emptyText: '超时规则读取失败',
  pageSize: 12,
};

// ── 审批与委托规则（M6-09）─────────────────────────────
// 原「事件委托」页已退役并入本页（0071 存量并表）：委托事项登记 / 修改 / 取消入口收口在本页列表行内「委托/取消」弹窗；
// 动作策略（放行 / 需人工确认 / 拒绝）属平台安全护栏，唯一入口仍在「系统设置 → 安全护栏」。
// 委托人/受托人统一「先选部门再选人员」：候选复用 M5-04 启用账号下拉（含 deptId，登录态即可读）。

// 全系统审批 / 会签 / 委托事项定义台账（approval_item，迁移 0070+0071）：后端 GET 不挂能力点（登录态全员可读），
// 写挂既有 rule:edit（部门经理及以上）；按钮按两经理收口（gm/owner/系统管理员走全开旁路），避免无权角色看得到却吃 403。
// 口径（用户 2026-12-21 定）：所有审批、会签项人员均可委托，事项不写死；未设委托的行「委托状态」列显示「—」（服务端 deleg_text 已拼好）。
// 委托行不传 kind：后端按 targetItemId 缺省推断为委托行；行类型不可改，换人 / 换事项需重新登记。
const APPROVAL_ROLES = ['marketing_manager', 'sales_manager'];
/** 被委托事项候选：启用中的审批/会签行（登录态即可读，供登记委托时选择）。 */
const ITEM_OPTIONS = { path: '/approval/options', valueKey: 'value', labelKey: 'label' };

export const ACT_DELEG_ADD: ActionDef = {
  key: 'approval-deleg-add',
  label: '添加委托事项',
  when: '把某个审批 / 会签事项从委托人交给受托人代行：四要素 = 事项 / 委托人 / 受托人 / 原因，登记即生效并留痕。',
  path: '/approval',
  roles: APPROVAL_ROLES,
  closeOnSuccess: true,
  fields: [
    { name: 'targetItemId', label: '被委托事项', type: 'select', optionsFrom: ITEM_OPTIONS, required: true, placeholder: '请选择要委托的审批 / 会签事项' },
    { name: 'delegatorDeptId', label: '委托人部门', type: 'select', optionsFrom: USER_DEPT_OPTIONS, noSubmit: true, required: true, placeholder: '请先选择部门' },
    { name: 'delegatorId', label: '委托人', type: 'select', optionsFrom: { ...USER_OPTIONS, deptField: 'delegatorDeptId' }, required: true, placeholder: '先选部门，再选委托人（交出审批权的人）' },
    { name: 'delegateeDeptId', label: '受托人部门', type: 'select', optionsFrom: USER_DEPT_OPTIONS, noSubmit: true, required: true, placeholder: '请先选择部门' },
    { name: 'delegateeId', label: '受托人', type: 'select', optionsFrom: { ...USER_OPTIONS, deptField: 'delegateeDeptId' }, required: true, placeholder: '先选部门，再选受托人（代为审批的人）', hint: '不得为委托人本人，且需为启用账号' },
    { name: 'until', label: '有效期至', placeholder: '2026-12-31', hint: '留空＝长期有效（慎用）；不早于今天' },
    { name: 'reason', label: '委托原因', type: 'textarea', required: true, hint: '休假交接 / 协作代跟等，全程留痕' },
    { name: 'note', label: '备注', type: 'textarea' },
  ],
  submitText: '登记并生效',
};

// M6-09 审批与会签列表已改走专用组件 ApprovalItemsPanel（menu.ts render='approval-items'）：
// 按 S1-S8 阶段分组展开（子表单/树形子行），行内操作＝启/停（无框文字直执）、详情、人员指定、委托/取消；不再提供添加审批/添加会签。
// 下方不单列委托代行清单，委托登记/修改/取消统一走 DelegationManageModal（下列两个旧 ActionDef 仅保留作字段参考，未挂载页面）。

/** 历史委托修改表单定义（未挂载）：当前委托修改已收口至 DelegationManageModal。 */
export const ACT_DELEG_EDIT: ActionDef = {
  key: 'approval-deleg-edit',
  label: '修改委托',
  method: 'PATCH',
  path: '/approval/:id',
  roles: APPROVAL_ROLES,
  rowDefaults: { reason: 'reason', note: 'note', enabled: 'enabled' },
  fields: [
    { name: 'reason', label: '委托原因', type: 'textarea', required: true, hint: '不可清空' },
    { name: 'until', label: '有效期至', placeholder: '2026-12-31', emptyAsNull: true, hint: '填写即改期；清空保存＝改为长期有效' },
    { name: 'note', label: '备注', type: 'textarea' },
    { name: 'enabled', label: '未撤销（取消勾选＝撤销委托，历史保留）', type: 'switch' },
  ],
  submitText: '保存',
  closeOnSuccess: true,
};
export const M6_SPECS: Record<string, PageSpec> = {
  // 'M6/diligence-rule' 已改走专用组件 DiligenceRulesPanel（menu.ts render='diligence-rules'）：
  // 不再挂「需要做什么操作」区块与原始 JSON 展示，每渠道行内直接编辑方案/数据源/红线清单后整体保存；
  // 另在同页维护「通过与不通过判定规则」（已验证证据层数 / 待核实项上限 / 付款风险与高风险国家开关，保存即生效）。
  // 'M6/assign-rule' 与 'M6/sea-rule'（公私海）已合并为「分派规则」一页，改走专用组件 AssignRulesPanel
  // （menu.ts render='assign-rules'）：认领上限 / 三档保护期 / 首触释放 / 回收提醒可直接改，保存即生效。
  // 「工作日历」独立页已取消：节假日标定、每周工作日设置与日历列表（行内修改 / 删除）并入 M6-06 超时规则，
  // 避免「计时基准」与「计时阈值」跨页来回；工作日历仍是 SLA 唯一基准（具体日期优先于每周规则）。
  'M6/sla-rule': {
    note: '8 级漏斗各阶段（S5 商机跟进拆为首响 / 二次跟进 / 三次跟进三档）的完成时间 / 预警时间在本页配置；SLA 计时的唯一基准是工作日历，可在此标定节假日、设每周工作日、试算截止时间并核对日历。',
    actions: [ACT_CALENDAR_UPSERT, ACT_WEEK_RULE, ACT_SLA_DEADLINE],
    lists: [LIST_STAGE_TIMEOUT, LIST_CALENDAR],
  },
  'M6/risk': {
    note: '折扣 / 大额 / 付款风险阈值与红线清单：修改须提交审批（不得自审），审批通过后自动跑测试集，全部通过才生效。',
    lists: [LIST_RISK_GATE_ITEMS],
  },
  'M6/agent-rule': {
    note: '境外 Agent 审核规则：合规强制项不可关闭；变更须提交申请，经另一人审核 + 第三人会签后生效。',
    actions: [ACT_PROPOSE_AGENT_RULE],
    lists: [LIST_AGENT_RULE, LIST_RULE_CHANGES],
  },
  'M6/approval-delegation': {
    note: '事项全部系统内置（不再提供「添加审批 / 添加会签」入口，只在列表行内修改），原顶部「添加委托事项」已取消、委托入口收口在行内「委托/取消」（无生效委托时沿用委托登记表单；有生效委托时可修改、可取消已有委托）：按 S1-S8 漏斗阶段 + 跨阶段治理分组展开，行内操作＝启/停、详情、人员指定、委托/取消（审批人/会签人均从「其他管理人员」已有人员中多选；原「事件委托」已并入）。全部人员可见，部门经理及以上可修改。',
  },
};
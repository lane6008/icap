// M6 规则设置（业务口）：只放「业务怎么判、怎么流转」的规则 —— 阈值、口径、名单、节奏、日历。
// 实施人＝市场部经理 / 销售部经理（rule:edit）；变更审核与会签归治理层（rule:approve：gm / owner / 系统管理员）。
// 规则执行入口（分派 / 改派 / 释放 / 公海认领 / 回收扫描）不是规则，已迁 M1「分派与公海」（./m1.ts）；
// 动作策略（放行 / 需确认 / 拒绝）属平台安全护栏，唯一入口在 M8「安全护栏」，本页只留发件白名单例外。
import type { ActionDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import {
  ACT_CALENDAR_UPSERT,
  ACT_SLA_DEADLINE,
  ACT_WEEK_RULE,
  LIST_CALENDAR,
  PAYMENT_RISKS,
  TIERS,
} from './shared.js';
import {
  GUARDRAIL_TOOL_LABELS,
  GUARDRAIL_TOOLS,
  PAYMENT_RISK_OPTION_LABELS,
  TIER_LABELS,
} from './system.js';

// ── 风控设置（自 M8-05 迁入，业务口）─────────────────────────────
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

// ── 境外审核规则（自 M8-09 迁入，业务口）─────────────────────────────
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
  resultTitle: '保存结果（漏斗各阶段与 S5 三档跟进环节当前阈值）',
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

// ── 发件权限（M6-07）─────────────────────────────
// draft:exception 仅授销售主管 / 销售经理 / gm（0013），本页模块角色为两经理，
// 故按钮按 sales_manager 收口（gm / owner / 系统管理员走全开旁路），避免市场经理看得到却吃 403。
const SEND_EXCEPTION_ROLES = ['sales_manager'];
const SEND_EXCEPTION_STATUS_LABELS: Record<string, string> = {
  active: '有效',
  expired: '已过期',
};

const ACT_SEND_EXCEPTION: ActionDef = {
  key: 'send-exception',
  label: '登记发件白名单例外',
  when: '越归属发件须主管审批并留痕；无例外时阻断私自联系他人客户',
  path: '/followup/exceptions',
  roles: SEND_EXCEPTION_ROLES,
  fields: [
    { name: 'customerId', label: '客户编号', type: 'number', required: true },
    { name: 'personId', label: '被授权人编号', type: 'number', required: true },
    { name: 'until', label: '有效期至', placeholder: '2026-12-31', hint: '留空＝长期有效（慎用）' },
    { name: 'reason', label: '理由', type: 'textarea', hint: '登记缘由，全程留痕' },
  ],
  submitText: '登记例外',
};

/** 行内修改：回显当前有效期与理由，保存即生效（改期 / 改回长期 / 补理由）。 */
const ACT_EXCEPTION_EDIT: ActionDef = {
  key: 'exception-edit',
  label: '修改',
  method: 'PATCH',
  path: '/followup/exceptions/:id',
  roles: SEND_EXCEPTION_ROLES,
  rowDefaults: { until: 'until_date', reason: 'reason' },
  fields: [
    { name: 'until', label: '有效期至', placeholder: '2026-12-31', hint: '留空＝改回长期有效（慎用）' },
    { name: 'reason', label: '理由', type: 'textarea', hint: '变更缘由，留审计' },
  ],
  submitText: '保存并生效',
  resultTitle: '修改结果（例外编号）',
};

/** 行内取消：软删保留历史行供对账，取消后越归属发件立即恢复拦截；同一 客户+被授权人 可重新登记。 */
const ACT_EXCEPTION_CANCEL: ActionDef = {
  key: 'exception-cancel',
  label: '取消',
  method: 'DELETE',
  path: '/followup/exceptions/:id',
  direct: true,
  danger: true,
  roles: SEND_EXCEPTION_ROLES,
  confirmText: '取消后该例外立即失效，越归属发件恢复拦截（历史保留可查）',
  resultToast: () => ({ type: 'success', text: '已取消该白名单例外' }),
};

const LIST_SEND_EXCEPTIONS: ListDef = {
  title: '已登记发件白名单例外',
  note: '一条例外＝授权某人越归属向指定客户发送；「长期」表示不设到期日（慎用），到期转「已过期」，取消即恢复拦截。',
  path: '/followup/exceptions',
  query: { limit: 100 },
  columns: [
    { key: 'id', label: '编号', width: 70 },
    { key: 'customer_name', label: '客户', width: 180 },
    { key: 'person_name', label: '被授权人', width: 120 },
    { key: 'until_text', label: '有效期至', width: 110 },
    { key: 'approver_name', label: '审批人', width: 110 },
    { key: 'reason', label: '理由' },
    { key: 'status', label: '状态', status: true, width: 90, labels: SEND_EXCEPTION_STATUS_LABELS },
  ],
  rowActions: [ACT_EXCEPTION_EDIT, ACT_EXCEPTION_CANCEL],
  emptyText: '暂无已登记的发件白名单例外（越归属发件一律拦截）',
  pageSize: 20,
};

export const M6_SPECS: Record<string, PageSpec> = {
  // 'M6/diligence-rule' 已改走专用组件 DiligenceRulesPanel（menu.ts render='diligence-rules'）：
  // 不再挂「需要做什么操作」区块与原始 JSON 展示，每渠道行内直接编辑方案/数据源/红线清单后整体保存；
  // 另在同页维护「通过与不通过判定规则」（已验证证据层数 / 待核实项上限 / 付款风险与高风险国家开关，保存即生效）。
  // 'M6/assign-rule' 与 'M6/sea-rule'（公私海）已合并为「分派规则」一页，改走专用组件 AssignRulesPanel
  // （menu.ts render='assign-rules'）：认领上限 / 三档保护期 / 首触释放 / 回收提醒可直接改，保存即生效。
  'M6/sla-rule': {
    note: '8 级漏斗各阶段（S5 商机跟进拆为首响 / 二次跟进 / 三次跟进三档）的完成时间 / 预警时间在本页配置；SLA 计时的唯一基准是工作日历，可在此试算截止时间并核对日历。',
    actions: [ACT_SLA_DEADLINE],
    lists: [LIST_STAGE_TIMEOUT, LIST_CALENDAR],
  },
  'M6/send-perm': {
    note: '动作策略（按动作配置 放行 / 需人工确认 / 拒绝）属平台安全护栏，唯一入口在「系统设置 → 安全护栏」；本页只维护越归属发件的白名单例外。',
    actions: [ACT_SEND_EXCEPTION],
    lists: [LIST_SEND_EXCEPTIONS],
  },
  'M6/calendar': {
    actions: [ACT_WEEK_RULE, ACT_CALENDAR_UPSERT],
    lists: [LIST_CALENDAR],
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
};
// M6 规则设置（业务口）：只放「业务怎么判、怎么流转」的规则 —— 阈值、口径、名单、节奏、日历。
// 实施人＝市场部经理 / 销售部经理（rule:edit）；变更审核与会签归治理层（rule:approve：gm / owner / 系统管理员）。
// 规则执行入口（分派 / 改派 / 释放 / 公海认领 / 回收扫描）不是规则，已迁 M1「分派与公海」（./m1.ts）；
// 动作策略（放行 / 需确认 / 拒绝）属平台安全护栏，唯一入口在 M9「安全护栏」；M6 规则页现收拢为超时 / 日历 / 风控 / 境外审核 / 审批与委托台账（原事件委托页已并入 M6-10）。
import type { ActionDef, ListDef, OptionsFromDef, PageSpec } from '../../pages/ops/types.js';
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

// ── 风控设置（自 M6-08 迁入，业务口）─────────────────────────────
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

// ── 审批与委托规则（M6-10）─────────────────────────────
// 原「事件委托」页已退役并入本页（0071 存量并表）：委托事项唯一登记入口＝本页「添加委托事项」；
// 动作策略（放行 / 需人工确认 / 拒绝）属平台安全护栏，唯一入口仍在「系统设置 → 安全护栏」。
/** 委托人/受托人候选：复用 M9-11 的启用账号下拉（编号 · 部门 · 人名，登录态即可读）。 */
const USER_OPTIONS = { path: '/system/signers/user-options', valueKey: 'value', labelKey: 'label' };

// 全系统审批 / 会签 / 委托事项定义台账（approval_item，迁移 0070+0071）：后端 GET 不挂能力点（登录态全员可读），
// 写挂既有 rule:edit（部门经理及以上）；按钮按两经理收口（gm/owner/系统管理员走全开旁路），避免无权角色看得到却吃 403。
// 口径（用户 2026-12-21 定）：所有审批、会签项人员均可委托，事项不写死；未设委托的行「委托状态」列显示「—」（服务端 deleg_text 已拼好）。
// 委托行不传 kind：后端按 targetItemId 缺省推断为委托行；行类型不可改，换人 / 换事项需重新登记。
const APPROVAL_ROLES = ['marketing_manager', 'sales_manager'];
const APPROVAL_KIND_ADD_LABELS: Record<string, string> = { approval: '审批', countersign: '会签' };
const ITEM_STATE_LABELS: Record<string, string> = { active: '启用', inactive: '停用', expired: '已过期', revoked: '已撤销' };
const APPROVAL_KIND_FILTER_LABELS: Record<string, string> = { approval: '审批', countersign: '会签', delegation: '委托' };
/** 被委托事项候选：启用中的审批/会签行（登录态即可读，供登记委托时选择）。 */
const ITEM_OPTIONS = { path: '/approval/options', valueKey: 'value', labelKey: 'label' };
/** 可绑定执行点候选：全部已接线执行点（登录态即可读）；按上方「事项类型」kind 联动过滤，审批与会签不同时展示（kind 未选时为空）。 */
const ENFORCER_CANDIDATE_OPTIONS: OptionsFromDef = {
  path: '/approval/enforcer-candidates',
  valueKey: 'value',
  labelKey: 'label',
  dependsOn: ['kind'],
  filter: (row, values) => Boolean(values.kind) && row.kind === values.kind,
};

const ACT_APPROVAL_ADD: ActionDef = {
  key: 'approval-add',
  label: '添加审批事项',
  when: '系统已内置 16 个执行点（见列表），其触发条件与执行动作在行内「修改」里结构化编辑；新建时先选「事项类型」，再从下拉选一个该类型下的执行点绑定（审批与会签候选分开列，已内置项标「已内置」，选中会提示改行内修改；纯说明行已退役）。',
  path: '/approval',
  roles: APPROVAL_ROLES,
  closeOnSuccess: true,
  fields: [
    { name: 'kind', label: '事项类型', type: 'select', options: ['approval', 'countersign'], optionLabels: APPROVAL_KIND_ADD_LABELS, required: true, placeholder: '请选择审批还是会签' },
    { name: 'enforcerKey', label: '绑定执行点', type: 'select', optionsFrom: ENFORCER_CANDIDATE_OPTIONS, required: true, placeholder: '先选事项类型，再选该类型下的执行点（已内置项标「已内置」，需改其规则请用行内「修改」）' },
    { name: 'name', label: '事项名称', required: true, hint: '同一类型内不可重名（≤128 字）' },
    { name: 'note', label: '备注（人类说明，不参与执行）', type: 'textarea' },
  ],
  submitText: '保存并生效',
};

/** 添加会签：为已有会签事项指定会签人，候选人员来自 M9-11 会签人登记池（不分系统内外）。 */
const ACT_COUNTERSIGN_ADD: ActionDef = {
  key: 'countersign-auth-add',
  label: '添加会签',
  when: '为某个会签事项添加会签人：候选全部来自「会签人登记」中已启用的人员，保存后实时生效并同步回显到「会签人登记」',
  path: '/approval',
  component: 'countersign-auth',
  roles: APPROVAL_ROLES,
};

const ACT_DELEG_ADD: ActionDef = {
  key: 'approval-deleg-add',
  label: '添加委托事项',
  when: '把某个审批 / 会签事项从委托人交给受托人代行：四要素 = 事项 / 委托人 / 受托人 / 原因，登记即生效并留痕。',
  path: '/approval',
  roles: APPROVAL_ROLES,
  closeOnSuccess: true,
  fields: [
    { name: 'targetItemId', label: '被委托事项', type: 'select', optionsFrom: ITEM_OPTIONS, required: true, placeholder: '请选择要委托的审批 / 会签事项' },
    { name: 'delegatorId', label: '委托人', type: 'select', optionsFrom: USER_OPTIONS, required: true, placeholder: '交出审批权的人' },
    { name: 'delegateeId', label: '受托人', type: 'select', optionsFrom: USER_OPTIONS, required: true, placeholder: '代为审批的人', hint: '不得为委托人本人，且需为启用账号' },
    { name: 'until', label: '有效期至', placeholder: '2026-12-31', hint: '留空＝长期有效（慎用）；不早于今天' },
    { name: 'reason', label: '委托原因', type: 'textarea', required: true, hint: '休假交接 / 协作代跟等，全程留痕' },
    { name: 'note', label: '备注', type: 'textarea' },
  ],
  submitText: '登记并生效',
};

/** 行内修改（审批 / 会签行）：按执行点动态渲染结构化「触发条件 + 执行动作」（0072 自定义弹窗 approval-enforcer）；行类型不可改。 */
const ACT_APPROVAL_EDIT: ActionDef = {
  key: 'approval-edit',
  label: '修改',
  component: 'approval-enforcer',
  path: '/approval/:id',
  roles: APPROVAL_ROLES,
  rowVisible: (r) => r.kind !== 'delegation',
};

/** 行内修改（委托行）：只改原因 / 有效期 / 启用开关（取消勾选＝撤销委托，行保留可对账）；换人换事项需重新登记。 */
const ACT_DELEG_EDIT: ActionDef = {
  key: 'approval-deleg-edit',
  label: '修改',
  method: 'PATCH',
  path: '/approval/:id',
  roles: APPROVAL_ROLES,
  rowVisible: (r) => r.kind === 'delegation',
  rowDefaults: { reason: 'reason', note: 'note', enabled: 'enabled' },
  fields: [
    { name: 'reason', label: '委托原因', type: 'textarea', required: true, hint: '不可清空' },
    { name: 'until', label: '有效期至', placeholder: '2026-12-31', hint: '填写即改期（已过期的可改回去）；留空＝改为长期（慎用）' },
    { name: 'note', label: '备注', type: 'textarea' },
    { name: 'enabled', label: '未撤销（取消勾选＝撤销委托，历史保留）', type: 'switch' },
  ],
  submitText: '保存并生效',
  closeOnSuccess: true,
};

const LIST_APPROVAL_ITEMS: ListDef = {
  title: '审批与委托事项列表',
  note: '按 审批 → 会签 → 委托 三段排列（内置事项置顶）；「执行点关联」列标明对接的业务执行点，「执行动作」列为该行当前的结构化 then 动作（无执行点行显「—」）；内置行「修改」按执行点动态编辑触发条件与执行动作（结构化枚举），保存即被执行链实时读取（改这里＝改行为）；合规强制行不可停用、动作锁定。委托状态列：生效中受托人并集，未设委托显「—」。',
  path: '/approval',
  query: { limit: 300 },
  search: [
    { name: 'q', label: '关键字' },
    { name: 'kind', label: '类型', kind: 'select', options: ['approval', 'countersign', 'delegation'], optionLabels: APPROVAL_KIND_FILTER_LABELS },
  ],
  columns: [
    { key: 'id', label: '编号', width: 70 },
    { key: 'kind_cn', label: '类型', width: 80 },
    { key: 'name', label: '事项名称', width: 200 },
    { key: 'enforcer_text', label: '执行点关联', width: 150 },
    { key: 'action_text', label: '执行动作', width: 110 },
    { key: 'trigger_desc', label: '触发场景 / 委托原因', ellipsis: true },
    { key: 'chain_desc', label: '审批链 / 代行链', ellipsis: true },
    { key: 'signer_names', label: '会签人', width: 130 },
    { key: 'deleg_text', label: '委托状态', width: 170 },
    { key: 'state', label: '状态', status: true, width: 90, labels: ITEM_STATE_LABELS },
    { key: 'source_cn', label: '来源', width: 90 },
    { key: 'updated_at', label: '最近修改', width: 150 },
  ],
  detail: { label: '详情', path: '/approval/:id' },
  rowActions: [ACT_APPROVAL_EDIT, ACT_DELEG_EDIT],
  emptyText: '暂无审批与委托事项',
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
  'M6/approval-delegation': {
    note: '审批规则与委托事项的唯一定义入口：报价档位/会签、PI会签、草稿审定、发送门、成交确认、公海回收确认、提交上级、背调复核、三道关改判、风控阈值变更等执行点均实时读取本台账（原「事件委托」已并入）。全部人员可见，部门经理及以上可添加 / 修改；「添加会签」或会签行「修改」里的会签人均从「系统设置 → 会签人登记」已启用人员中选择（也可在会签人登记页登记后自动进入本页候选），列表「会签人」列显示中文姓名；所有事项均可委托，未设委托的行委托状态显示「—」。',
    actions: [ACT_APPROVAL_ADD, ACT_COUNTERSIGN_ADD, ACT_DELEG_ADD],
    lists: [LIST_APPROVAL_ITEMS],
  },
};
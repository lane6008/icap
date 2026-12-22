// M9 系统设置（运维口）：只放「软件怎么连、谁能看、怎么跑」—— 数据源接入 / 数据摆渡 / 权限矩阵 /
// 工作台任务定义 / 安全护栏 / 数据库自检 / 跨境合规门禁。
// 业务判断与流转口径（风控阈值、境外 Agent 审核规则）已归 M6 业务口，定义见 ./rules.ts；
// 护栏标签（动作 / 承诺级别 / 付款风险）仍在此单点维护并导出，避免两处漂移。
import type { ActionDef, ColumnDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import { MENU } from '../menu.js';
import { valueLabel } from '../../pages/ops/labels.js';
import {
  ACT_CREATE_USER,
  ACT_REGISTER_SOURCE,
  AUTHZ,
  FERRY_SCENARIOS,
  LIST_SOURCES,
  LIST_USERS,
  SCENARIO_LABELS,
  TRIGGER_MODE_LABELS,
} from './shared.js';

const LAWFUL_BASES = ['security_assessment', 'standard_contract', 'certification'];
const FERRY_DIRECTIONS = ['outbound', 'inbound'];
const FERRY_STATUS_OPTIONS = ['pending', 'running', 'success', 'failed', 'dead'];
// 摆渡方向中文（与全局 direction 字典的入站/出站语义不同，必须走列级 labels）
const FERRY_DIRECTION_LABELS: Record<string, string> = { outbound: '去程（广州→新加坡）', inbound: '回程（新加坡→广州）' };
const FERRY_REPLICATION_LABELS: Record<string, string> = {
  enabled: '已启用', initializing: '初始化中', deleting: '删除中', disabled: '未启用（仅登记口径）',
};
const FERRY_ORIGIN_LABELS: Record<string, string> = { sample: '脱敏样本联调', real: '真实客户数据' };
const FERRY_GATE_LABELS: Record<string, string> = { sample_only: '未联签（仅样本）', live: '已联签放行' };

// ── 数据摆渡（M9-02）─────────────────────────────
// 摆渡任务由系统自动入队，本页不提供人工发起真实摆渡的入口，只保留配置完后的通道自测：
// ① 询盘数据采集 —— 定时调度器按数据源的采集计划自动下发去程任务；
// ② 背调取证 —— 销售在 M3「执行背调」勾选源后由后端自动联动下发；
// ③ 通道自测（测试摆渡）—— 管理员在本页配完参数就地发起（与数据源行内同名入口走同一个
//    POST /ferry/probe/:sourceId）：空清单、不出境真实数据。
// 底层 POST /ferry/enqueue 已降为内部/联调接口，界面不再暴露。

// 页面级「测试摆渡」：候选只给境外（新加坡前置区）且已启用的源（境内源本地直连、不涉及出境）。
// 后端两步硬口径：先校通道配置（不合法直接 400 FERRY_CHANNEL_INVALID 并列缺项、不入队），再入队探测任务。
const ACT_FERRY_PROBE: ActionDef = {
  key: 'ferry-probe',
  label: '测试摆渡',
  when: '保存通道配置后发一次探测：先校验配置是否合规，再下发一条通道自测任务（不带任何客户数据）',
  method: 'POST',
  path: '/ferry/probe/:sourceId',
  adminOnly: true,
  fields: [
    {
      name: 'sourceId',
      label: '境外数据源',
      type: 'select',
      required: true,
      placeholder: '请选择要探测的境外（新加坡前置区）源',
      optionsFrom: {
        path: '/ingest/sources',
        valueKey: 'id',
        labelKey: 'label',
        filter: (r) => r.region === 'sg' && r.enabled !== false,
        label: (r) => `${String(r.label ?? '')}（${valueLabel('channel_type', r.channel_type)}）`,
      },
    },
  ],
  submitText: '发起自测',
  resultTitle: '自测结果（任务编号 / 通道就绪 / 未就绪缺项）',
};

const ACT_DLQ_REQUEUE_ROW: ActionDef = {
  key: 'requeue',
  label: '重放',
  when: '死信重置为待处理并清空重试计数；全程入审计',
  path: '/ferry/dlq/:id/requeue',
  closeOnSuccess: true, // 后端只返 {ok}：重放后行状态由列表刷新体现，弹窗里的「执行结果」无新信息
  submitText: '重放',
  adminOnly: true,
};

const LIST_DLQ: ListDef = {
  title: '死信队列（DLQ）',
  note: '仅状态为死信的任务；重放前先确认失败原因',
  path: '/ferry/dlq',
  columns: [
    { key: 'id', label: '编号', width: 70 },
    { key: 'task_id', label: '任务编号', ellipsis: true },
    { key: 'attempt', label: '重试次数', width: 90 },
    { key: 'direction', label: '方向', status: true, width: 90, labels: FERRY_DIRECTION_LABELS },
    { key: 'dlq_reason', label: '死信原因', ellipsis: true },
    { key: 'created_at', label: '入队时间', width: 150 },
  ],
  rowActions: [ACT_DLQ_REQUEUE_ROW],
  emptyText: '死信队列为空',
};

// 摆渡通道配置（单行卡片）：后端返回单个对象 → ListCard 走单对象分支，行内挂「修改配置」弹窗。
const ACT_FERRY_CONFIG: ActionDef = {
  key: 'edit-ferry-channel',
  label: '修改配置',
  component: 'ferry-config',
  path: '/ferry/channel',
  adminOnly: true,
  when: '只填需配置的通道参数（双地域桶与凭据、跨区域复制规则、事件通知与回调、租约与重试、数据来源口径）；访问密钥中的密钥与回调密钥属敏感项，保存后不回显、留空即不改。',
};

const LIST_FERRY_CHANNEL: ListDef = {
  title: '摆渡通道（广州 ⇄ 新加坡）',
  note: '权威任务状态只存广州主库；本卡片展示已登记的通道口径与就绪度（未接入真实云资源前仅校验不投递）',
  path: '/ferry/channel',
  columns: [
    { key: 'channel', label: '通道', ellipsis: true },
    { key: 'replication_status', label: '复制规则', status: true, width: 110, labels: FERRY_REPLICATION_LABELS },
    { key: 'prefixes', label: '前缀（防环）', width: 230 },
    { key: 'callback_host', label: '回调主机', width: 150 },
    { key: 'gate_mode', label: '跨境门禁', status: true, width: 110, labels: FERRY_GATE_LABELS },
    { key: 'effective_data_origin', label: '实际生效数据', status: true, width: 110, labels: FERRY_ORIGIN_LABELS },
    { key: 'ready', label: '就绪', status: true, width: 80, labels: { true: '就绪', false: '未就绪' } },
    { key: 'warnings', label: '未就绪缺项', ellipsis: true },
  ],
  rowActions: [ACT_FERRY_CONFIG],
  emptyText: '通道配置读取失败',
};

const LIST_FERRY_TASKS: ListDef = {
  title: '摆渡任务',
  note: '系统自动下发的任务台账（只读观测，不需人工发起）：询盘采集由定时调度入队，背调取证由 M3 发起背调联动入队，通道自测为本页顶部（或数据源行内）的「测试摆渡」；按前缀可分辨 tasks/collect/·tasks/diligence/·tasks/probe/ 三类去程；租约过期的执行中任务会被其他 worker 重新领取',
  path: '/ferry/tasks',
  query: { limit: 50 },
  search: [
    { name: 'taskId', label: '任务编号' },
    { name: 'scenario', label: '业务场景', kind: 'select', options: FERRY_SCENARIOS, optionLabels: SCENARIO_LABELS },
    { name: 'direction', label: '方向', kind: 'select', options: FERRY_DIRECTIONS, optionLabels: FERRY_DIRECTION_LABELS },
    { name: 'status', label: '状态', kind: 'select', options: FERRY_STATUS_OPTIONS },
  ],
  columns: [
    { key: 'id', label: '编号', width: 70 },
    { key: 'task_id', label: '任务编号', ellipsis: true },
    { key: 'scenario', label: '业务场景', status: true, width: 110, labels: SCENARIO_LABELS },
    { key: 'trigger_mode', label: '触发', status: true, width: 90, labels: TRIGGER_MODE_LABELS },
    { key: 'direction', label: '方向', status: true, width: 90, labels: FERRY_DIRECTION_LABELS },
    { key: 'prefix', label: '对象前缀', width: 100 },
    { key: 'source_id', label: '数据源', width: 80 },
    { key: 'status', label: '状态', status: true, width: 90 },
    { key: 'target_count', label: '目标数', width: 80 },
    { key: 'attempts', label: '已重试', width: 80 },
    { key: 'max_attempts', label: '上限', width: 70 },
    { key: 'lease_owner', label: '领取方', width: 120, ellipsis: true },
    { key: 'lease_expired', label: '租约', status: true, width: 100, labels: { true: '已过期', false: '正常持租' } },
    { key: 'export_count', label: '出境字段数', width: 100 },
    { key: 'dlq_reason', label: '失败/死信原因', ellipsis: true },
    { key: 'created_at', label: '入队时间', width: 150 },
  ],
  emptyText: '暂无摆渡任务',
  // 接口一次拉 50 行（query.limit），每页给 30 行以免刚入队的任务被翻到第二页。
  pageSize: 30,
};

// ── 护栏标签（风控阈值页已迁 M6 业务口，标签仍在此单点维护并导出）─────────────────────────────
// 页面一律只给中文：工具标识 / 承诺级别 / 付款风险档位 / 授权决策均以中文展示，提交仍为原码。
// 动作候选与 @icap/domain 的 GUARDRAIL_TOOL_LABELS 同源；策略里的动作标识为自由值，未登记的原样显示。
export const GUARDRAIL_TOOL_LABELS: Record<string, string> = {
  '*': '全部动作（全局）',
  commit_action: '承诺类动作（报价审批、合同签署等）',
  external_send: '对外发送（邮件、消息等）',
  bulk_delete: '批量删除',
  inbound_pull: '渠道拉取',
  'quotation.approve': '报价审批',
  'quotation.commit': '报价承诺',
  'message.send': '发送消息',
  'customer.merge': '客户合并',
  'knowledge.edit': '知识条目修改',
  'ferry.export': '数据摆渡导出',
};
export const GUARDRAIL_TOOLS = Object.keys(GUARDRAIL_TOOL_LABELS);
export const TIER_LABELS: Record<string, string> = { info: '仅信息（不产生承诺）', commit: '承诺类（对外 / 不可逆）' };
export const PAYMENT_RISK_OPTION_LABELS: Record<string, string> = { low: '低', low_medium: '中低', medium: '中', high: '高', extreme: '极高' };
const AUTHZ_LABELS: Record<string, string> = { allow: '放行', ask: '需人工确认', deny: '拒绝' };
const POLICY_HARD_RULE_LABELS: Record<string, string> = { true: '硬规则', false: '普通' };
const POLICY_ACTIVE_LABELS: Record<string, string> = { true: '生效中', false: '已停用' };
const SNAPSHOT_STATUS_LABELS: Record<string, string> = {
  pending_approval: '待审批',
  committed: '已生效',
  rolling_back: '回滚中',
  rolled_back: '已回滚',
  expired: '已过期',
  rejected: '已驳回',
};
const SNAPSHOT_DESTRUCTIVE_LABELS: Record<string, string> = { true: '破坏性', false: '普通' };
const SNAPSHOT_APPROVAL_LABELS: Record<string, string> = { true: '需审批', false: '免审批' };

// 风控闸门阈值列表、变更审批与动作授权试算已迁 M6 业务口（M6/risk），定义见 ./rules.ts。

// ── 安全护栏（M9-05）─────────────────────────────
// 列表 + 操作：策略与快照逐行可见、可就地操作；熔断属工具型操作，留在页面级。
// 能力点 guardrail:edit / snapshot:rollback / circuit_breaker:engage 仅授 system_admin，故写操作一律 adminOnly。
// 注：入站注入安全检测与出境防泄漏扫描已于 2026-12-15 迁至 M8 外贸工具箱（/toolbox/inbound-scan、/toolbox/outbound-scan，
//     能力 guardrail:scan，业务人员可用），本页不再提供入口。

const POLICY_FORM_FIELDS = [
  { name: 'code', label: '策略名称', required: true, placeholder: '如：报价审批需确认', hint: '系统内唯一；同名称再次保存即为修改该条策略' },
  { name: 'tool', label: '适用动作', type: 'select' as const, options: GUARDRAIL_TOOLS, optionLabels: GUARDRAIL_TOOL_LABELS, required: true },
  { name: 'decision', label: '决策', type: 'select' as const, options: AUTHZ, optionLabels: AUTHZ_LABELS, required: true },
  { name: 'isHardRule', label: '硬规则（不可降级）', type: 'switch' as const },
  { name: 'note', label: '说明', type: 'textarea' as const },
];

const ACT_SAVE_POLICY: ActionDef = {
  key: 'save-policy',
  label: '新增动作策略',
  when: '按动作配置 放行 / 需人工确认 / 拒绝；硬规则不可降级',
  path: '/guardrail/policies',
  adminOnly: true,
  closeOnSuccess: true, // 后端只回 {id}：新策略就是「动作策略」表的一行，关窗刷新即可见
  fields: POLICY_FORM_FIELDS,
  submitText: '保存策略',
};

/** 行内修改：按行预填，提交仍走同名覆盖保存。 */
const ACT_EDIT_POLICY: ActionDef = {
  key: 'edit-policy',
  label: '修改',
  path: '/guardrail/policies',
  adminOnly: true,
  fields: POLICY_FORM_FIELDS,
  rowDefaults: { code: 'code', tool: 'tool', decision: 'decision', isHardRule: 'is_hard_rule', note: 'note' },
  submitText: '保存修改',
  closeOnSuccess: true, // 后端只回 {id}：策略行本身就在下方表里，保存后直接关窗刷新（不再挂「保存结果」回显块）
};

const ACT_CIRCUIT_BREAKER: ActionDef = {
  key: 'breaker',
  label: '一键熔断 / 解除',
  when: '熔断后暂停所有对外与写动作；解除需再次确认。当前熔断状态见下方「动作策略」列表',
  path: '/guardrail/circuit-breaker',
  danger: true,
  adminOnly: true,
  confirm: '熔断会立即暂停全部对外与写动作（全局拒绝硬规则）。请确认当前状态后再执行。',
  fields: [{ name: 'engaged', label: '熔断（关闭=解除）', type: 'switch', defaultValue: true }],
  submitText: '执行',
};

const ACT_CREATE_SNAPSHOT: ActionDef = {
  key: 'snapshot',
  label: '批量动作留快照',
  when: '超过批量阈值自动转待审批；审批放行前不生效',
  path: '/guardrail/snapshot',
  adminOnly: true,
  fields: [
    { name: 'scope', label: '作用范围', required: true, placeholder: '如：报价批量审批', hint: '本次批量动作的业务范围名称，用于快照与回滚定位' },
    { name: 'affectedCount', label: '影响条数', type: 'number', required: true },
    { name: 'destructive', label: '破坏性动作', type: 'switch' },
    { name: 'refs', label: '关联对象编号（可选）', type: 'json', jsonMode: 'tags', placeholder: '输入编号后按回车添加，可添加多个', hint: '如输入 1024 后按回车，依次添加多个关联编号' },
    { name: 'payload', label: '附加参数明细（可选）', type: 'json', jsonMode: 'kv', hint: '按「参数名称 + 参数内容」逐项填写，可不填' },
  ],
  submitText: '创建快照',
  resultTitle: '快照结果（是否需审批）',
};

/** 行内审批：仅待审批的快照可放行（无需再手填快照编号）。 */
const ACT_SNAPSHOT_APPROVE: ActionDef = {
  key: 'snapshot-approve',
  label: '审批放行',
  path: '/guardrail/snapshot/:id/approve',
  direct: true,
  adminOnly: true,
  confirmText: '放行后该批量动作正式落地，确认放行？',
  rowVisible: (r) => r.status === 'pending_approval',
  resultToast: () => ({ type: 'success', text: '已放行，批量动作落地' }),
};

/** 行内回滚：仅已生效的快照可整轮回滚。 */
const ACT_SNAPSHOT_ROLLBACK: ActionDef = {
  key: 'snapshot-rollback',
  label: '整轮回滚',
  path: '/guardrail/snapshot/:id/rollback',
  direct: true,
  danger: true,
  adminOnly: true,
  confirmText: '回滚将撤销该快照范围内的全部变更，确认回滚？',
  rowVisible: (r) => r.status === 'committed',
  resultToast: () => ({ type: 'success', text: '已整轮回滚' }),
};

const LIST_POLICIES: ListDef = {
  title: '动作策略',
  note: '按动作配置 放行 / 需人工确认 / 拒绝；硬规则不可被降级。列表含已停用策略，熔断开关即其中「全部动作（全局）」一条。',
  path: '/guardrail/policies',
  columns: [
    { key: 'code', label: '策略名称', width: 180 },
    { key: 'tool_label', label: '适用动作', width: 220 },
    { key: 'decision', label: '决策', status: true, width: 110, labels: AUTHZ_LABELS },
    { key: 'is_hard_rule', label: '规则类型', status: true, width: 90, labels: POLICY_HARD_RULE_LABELS },
    { key: 'active', label: '状态', status: true, width: 90, labels: POLICY_ACTIVE_LABELS },
    { key: 'note', label: '说明', ellipsis: true },
  ],
  rowActions: [ACT_EDIT_POLICY],
  emptyText: '暂无动作策略',
};

const LIST_SNAPSHOTS: ListDef = {
  title: '批量动作快照',
  note: '破坏性批量动作超过批量阈值自动转待审批；审批放行后才落地，已生效的可整轮回滚。',
  path: '/guardrail/snapshots',
  query: { limit: 50 },
  columns: [
    { key: 'id', label: '编号', width: 70 },
    { key: 'scope_label', label: '作用范围', width: 180 },
    { key: 'affected_count', label: '影响条数', width: 90 },
    { key: 'destructive', label: '动作性质', status: true, width: 90, labels: SNAPSHOT_DESTRUCTIVE_LABELS },
    { key: 'requires_approval', label: '审批要求', status: true, width: 90, labels: SNAPSHOT_APPROVAL_LABELS },
    { key: 'status', label: '状态', status: true, width: 100, labels: SNAPSHOT_STATUS_LABELS },
    { key: 'created_at', label: '创建时间', width: 150 },
  ],
  rowActions: [ACT_SNAPSHOT_APPROVE, ACT_SNAPSHOT_ROLLBACK],
  emptyText: '暂无批量动作快照',
  pageSize: 20,
};

const LIST_GUARDRAIL_AUDIT: ListDef = {
  title: '护栏审计留痕',
  note: '入站 / 出境扫描、动作授权、熔断与快照操作全程留痕；记录留存 ≥ 2 年，可按链路追踪号回放。',
  path: '/guardrail/audit/export',
  query: { limit: 200 },
  columns: [
    { key: 'created_at', label: '时间', width: 150 },
    { key: 'intent', label: '操作意图', status: true, width: 160 },
    { key: 'authz', label: '授权效果', status: true, width: 110, labels: AUTHZ_LABELS },
    { key: 'dlp_result', label: '数据防泄漏结果', status: true, width: 130 },
    { key: 'actor_id', label: '操作人编号', width: 100 },
    { key: 'trace_id', label: '链路追踪号', ellipsis: true },
  ],
  emptyText: '暂无审计记录',
  pageSize: 20,
};

// ── 数据库自检（M9-06）─────────────────────────────
// 只读体检：逐项列表（检查项目 / 结论 / 明细 / 指标）+ 顶部统计 + 「仅问题项」列表；不堆原始 JSON。
const DBCHECK_STATUS_LABELS: Record<string, string> = { ok: '通过', warn: '告警', fail: '失败' };
const DBCHECK_COLUMNS: ColumnDef[] = [
  { key: 'item', label: '检查项目', width: 180 },
  { key: 'status', label: '结论', status: true, width: 90, labels: DBCHECK_STATUS_LABELS },
  { key: 'detail', label: '明细', ellipsis: true },
  // 处理入口只给失败 / 告警项（通过项为空），避免「查出问题却不知道去哪修」。
  { key: 'handling', label: '处理入口', width: 260 },
  { key: 'metric', label: '指标值', width: 90 },
];

/** 导出自检报告（只读 GET，返回文件名 + 正文，前端下载为 .txt）：便于存档或交给运维。 */
const ACT_EXPORT_DBCHECK: ActionDef = {
  key: 'export-dbcheck',
  label: '导出自检报告',
  when: '把全部检查项的结论、明细与处理入口导出为文本，便于存档或交给运维',
  path: '/dbcheck/report',
  exportPath: '/dbcheck/report',
};

const LIST_DBCHECK_ALL: ListDef = {
  title: '自检项明细',
  note: '逐项给出 检查项目 / 结论 / 明细 / 处理入口 / 指标；任一项失败即整体判定为降级。',
  path: '/dbcheck/checks',
  columns: DBCHECK_COLUMNS,
  emptyText: '暂无自检结果',
  pageSize: 20,
};

const LIST_DBCHECK_ISSUES: ListDef = {
  title: '仅失败 / 告警项',
  note: '只列需要处理的项；全部通过时本列表为空。「处理入口」列给出该问题的修复位置（库级问题标注需运维执行）。',
  path: '/dbcheck/checks',
  query: { onlyIssues: 'true' },
  columns: DBCHECK_COLUMNS,
  emptyText: '无失败或告警项（自检全部通过）',
  pageSize: 20,
};

// ── 跨境合规门禁（M9-07，运维口）─────────────────────────────
// 只留门禁三要素（逐行可见、行内联签）与出境字段最小化清单；
// 境外 Agent 审核规则及其变更申请 / 审核 / 会签属业务口径，已迁 M6 业务口（./rules.ts）。
// 能力点 compliance:manage 授 system_admin / gm / owner（销售链显式 deny）。
const LAWFUL_BASIS_LABELS: Record<string, string> = {
  security_assessment: '国家网信办安全评估',
  standard_contract: '个人信息出境标准合同备案',
  certification: '个人信息保护认证',
};
const GATE_MODE_LABELS: Record<string, string> = { live: '已联签放行（真实数据可出境）', sample_only: '未联签（仅脱敏样本）' };
const GATE_SATISFIED_LABELS: Record<string, string> = { true: '已满足', false: '未满足' };
const ATTEST_FORM_FIELDS = [
  { name: 'piaApproved', label: 'PIA 评估已签署', type: 'switch' as const },
  { name: 'exportPathConfirmed', label: '出境路径已确认', type: 'switch' as const },
  {
    name: 'lawfulBasis',
    label: '法定路径',
    type: 'select' as const,
    options: LAWFUL_BASES,
    optionLabels: LAWFUL_BASIS_LABELS,
    hint: '确认出境路径时必填；留空表示未确认',
  },
  { name: 'reviewDocRef', label: '评估文档引用' },
  { name: 'note', label: '备注', type: 'textarea' as const },
];

/** 行内联签：门禁只有一条记录，每行都带齐三要素当前值，故任一行打开都能直接预填。 */
const ACT_ATTEST_ROW: ActionDef = {
  key: 'attest',
  label: '联签回写',
  when: '三要素齐备才放行真实客户数据出境；未联签默认关闭（仅脱敏样本联调）',
  path: '/compliance/gate/attest',
  fields: ATTEST_FORM_FIELDS,
  rowDefaults: {
    piaApproved: 'pia_approved',
    exportPathConfirmed: 'export_path_confirmed',
    lawfulBasis: 'lawful_basis',
    reviewDocRef: 'review_doc_ref',
    note: 'note',
  },
  submitText: '回写并重算门禁',
  resultTitle: '门禁状态（放行 / 回落原因）',
};

const LIST_GATE_ITEMS: ListDef = {
  title: '跨境门禁三要素',
  note: '三项齐备才允许真实客户数据出境；任一行点「联签回写」即整体回写三要素（已带出当前值，无需手填）。',
  path: '/compliance/gate/items',
  columns: [
    { key: 'item', label: '门禁要素', width: 200 },
    { key: 'requirement', label: '要求', ellipsis: true },
    { key: 'current_value', label: '当前值', width: 220 },
    { key: 'satisfied', label: '是否满足', status: true, width: 100, labels: GATE_SATISFIED_LABELS },
    { key: 'gate_mode', label: '门禁结论', status: true, width: 200, labels: GATE_MODE_LABELS },
    { key: 'updated_at', label: '最近联签时间', width: 150 },
  ],
  rowActions: [ACT_ATTEST_ROW],
  emptyText: '门禁状态读取失败',
};

const LIST_EXPORT_MANIFEST: ListDef = {
  title: '出境字段最小化清单',
  note: '仅白名单字段可出境；纯个人身份信息一律拒出境、留在广州。',
  path: '/compliance/export-manifest/rows',
  columns: [
    { key: 'field_label', label: '字段', width: 180 },
    { key: 'exportable', label: '是否可出境', status: true, width: 110, labels: { true: '可出境', false: '拒出境' } },
    { key: 'note', label: '说明', ellipsis: true },
  ],
  emptyText: '暂无出境字段清单',
};

// 境外 Agent 审核规则（列表 / 变更申请 / 审核 / 会签）已迁 M6 业务口（M6/agent-rule），定义见 ./rules.ts。

// ── 工作台任务定义（M9-04）─────────────────────────
const WTC_CATEGORY_LABELS = { approval: '审批', operation: '操作' };
const WTC_SOURCE_LABELS = { approval_node: '审批节点', review_queue: '人工队列' };
const WTC_BOOL_LABELS = { true: '启用', false: '停用' };

const WTC_NODE_REFS = ['supervisor', 'countersign'];
const WTC_QUEUE_REFS = [
  'low_confidence_triage', 'dedup_review', 'missing_elements', 'reject_appeal', 'level_fix', 'diligence_review',
  'draft_review', 'countersign', 'pia_task', 'recycle_confirm', 'followup_prompt', 'rule_review', 'price_review',
  'region_review', 'escalate_leader', 'escalate_admin',
];
const WTC_SOURCE_REF_LABELS: Record<string, string> = {
  supervisor: '上级审批', countersign: '职能会签',
  low_confidence_triage: '低置信分级', dedup_review: '查重仲裁', missing_elements: '要素缺失',
  reject_appeal: '废单申诉', level_fix: '等级修正', diligence_review: '背调复核',
  draft_review: '草稿审定', pia_task: '隐私影响评估', recycle_confirm: '回收确认',
  followup_prompt: '催跟进', rule_review: '规则评审', price_review: '价格评审',
  region_review: '非目标国复核', escalate_leader: '提交上级待处理', escalate_admin: '提交系统管理员待处理',
};
const WTC_ROLE_OPTS = ['owner', 'gm', 'system_admin', 'marketing_manager', 'sales_manager', 'sales_supervisor', 'sales_rep', 'ops_supervisor', 'ops_specialist'];
const WTC_ROLE_LABELS: Record<string, string> = {
  owner: '老板', gm: '总经理', system_admin: '系统管理员', marketing_manager: '市场部经理',
  sales_manager: '销售部经理', sales_supervisor: '销售主管', sales_rep: '销售业务',
  ops_supervisor: '运营主管', ops_specialist: '运营专员',
};
const ROUTE_PAIRS = MENU.flatMap((m) => m.items.map((i) => ({ value: `/app/${m.key}/${i.key}`, label: `${m.title} · ${i.title}` })));
const WTC_ROUTE_OPTS = ROUTE_PAIRS.map((r) => r.value);
const WTC_ROUTE_LABELS: Record<string, string> = Object.fromEntries(ROUTE_PAIRS.map((r) => [r.value, r.label]));
const WTC_ACTION_OPTS = ['approve', 'decide', 'adjudicate', 'recycle-sweep', 'attest', 'create', 'modify-quot'];
const WTC_ACTION_LABELS: Record<string, string> = {
  approve: '审批处理', decide: '会签处理', adjudicate: '审核改判', 'recycle-sweep': '公海回收处理',
  attest: '合规联签确认', create: '新建处理', 'modify-quot': '修改报价',
};

const WTC_FORM_FIELDS = [
  { name: 'taskName', label: '业务名称', required: true, placeholder: '如：报价上级审批' },
  { name: 'category', label: '类别', type: 'select' as const, options: ['approval', 'operation'], optionLabels: WTC_CATEGORY_LABELS, required: true },
  { name: 'sourceKind', label: '数据来源', type: 'select' as const, options: ['approval_node', 'review_queue'], optionLabels: WTC_SOURCE_LABELS, required: true },
  {
    name: 'sourceRef',
    label: '来源取值',
    type: 'select' as const,
    required: true,
    optionsFor: (v: Record<string, unknown>) => (v.sourceKind === 'review_queue' ? WTC_QUEUE_REFS : WTC_NODE_REFS),
    optionLabels: WTC_SOURCE_REF_LABELS,
    optionsForMessage: '来源取值与所选数据来源不匹配，请重新选择来源取值',
    placeholder: '请先选数据来源，再选择来源取值',
    hint: '选择审批节点或人工队列对应的具体事项类型，切换数据来源后请重新选择',
  },
  { name: 'handlerRoles', label: '处理角色', type: 'multiselect' as const, options: WTC_ROLE_OPTS, optionLabels: WTC_ROLE_LABELS, placeholder: '请选择处理岗位角色（可多选）', hint: '哪些岗位能看到并处理该业务任务' },
  { name: 'targetRoute', label: '处理页面', type: 'select' as const, options: WTC_ROUTE_OPTS, optionLabels: WTC_ROUTE_LABELS, placeholder: '请选择跳转处理的中文页面（可输入页面名搜索）' },
  { name: 'actionKey', label: '目标页操作', type: 'select' as const, options: WTC_ACTION_OPTS, optionLabels: WTC_ACTION_LABELS, placeholder: '请选择进入页面后打开的操作', hint: '点击工作台按钮跳转到上述页面后自动打开的操作弹窗' },
  { name: 'actionLabel', label: '按钮文案', placeholder: '去审批' },
  { name: 'sortOrder', label: '展示顺序', type: 'number' as const, defaultValue: 0 },
  { name: 'enabled', label: '启用', type: 'switch' as const, defaultValue: true },
  { name: 'note', label: '说明', type: 'textarea' as const },
];

const ACT_WTC_CREATE: ActionDef = {
  key: 'create-task',
  label: '新增任务定义',
  when: '声明一个需在工作台被审批 / 操作的业务：来源、处理角色、处理入口（内部识别编号由系统自动生成）',
  path: '/system/workbench-tasks',
  fields: WTC_FORM_FIELDS,
  submitText: '新增',
  closeOnSuccess: true, // 后端只回显刚建的任务定义行：列表刷新即见，不留在弹窗看「新增结果」
};

const ACT_WTC_EDIT: ActionDef = {
  key: 'edit-task',
  label: '编辑',
  path: '/system/workbench-tasks/:id',
  method: 'PATCH',
  fields: WTC_FORM_FIELDS,
  rowDefaults: {
    taskName: 'task_name',
    category: 'category',
    sourceKind: 'source_kind',
    sourceRef: 'source_ref',
    handlerRoles: 'handler_roles',
    targetRoute: 'target_route',
    actionKey: 'action_key',
    actionLabel: 'action_label',
    sortOrder: 'sort_order',
    enabled: 'enabled',
    note: 'note',
  },
  submitText: '保存',
  closeOnSuccess: true, // 字段由 rowDefaults 从列表行预填：保存后关窗刷新，重开即是最新值（后端只回显本行）
};

const ACT_WTC_REMOVE: ActionDef = {
  key: 'remove-task',
  label: '删除',
  path: '/system/workbench-tasks/:id',
  method: 'DELETE',
  danger: true,
  closeOnSuccess: true, // 删除即终态，确认后直接关窗刷新任务列表
  confirm: '删除后该业务将不再出现在工作台（软删除，保留历史）。确认删除？',
  submitText: '删除',
};

const LIST_WTC: ListDef = {
  title: '工作台任务定义',
  note: '需审批 / 需操作的业务清单；处理角色决定哪些岗位在市场 / 销售 / 管理工作台看到并处理该业务',
  path: '/system/workbench-tasks',
  columns: [
    { key: 'task_name', label: '业务名称', width: 150 },
    { key: 'category', label: '类别', status: true, width: 80, labels: WTC_CATEGORY_LABELS },
    { key: 'source_kind', label: '数据来源', status: true, width: 110, labels: WTC_SOURCE_LABELS },
    { key: 'source_ref', label: '来源取值', width: 120, labels: WTC_SOURCE_REF_LABELS },
    { key: 'handler_roles', label: '处理角色', labels: WTC_ROLE_LABELS },
    { key: 'action_label', label: '按钮文案', width: 90 },
    { key: 'sort_order', label: '顺序', width: 70 },
    { key: 'enabled', label: '状态', status: true, width: 80, labels: WTC_BOOL_LABELS },
  ],
  rowActions: [ACT_WTC_EDIT, ACT_WTC_REMOVE],
  emptyText: '暂无任务定义',
};

// ── 模型选择配置（M9-10）─────────────────────────
// 为 12 类业务 Agent 分别设置所用大模型（针对不同工作选模型）；写操作需 setting:edit（仅 system_admin），
// 故行操作 adminOnly（不受 gm/owner 全开旁路影响，避免看得到按钮却吃 403）；列表本身登录即可看。
// apiKey 属敏感项：列表不回显，弹窗留空=不改（后端 mask 合并），为空则运行时回落全局 LLM_API_KEY。
const ACT_EDIT_AGENT_MODEL: ActionDef = {
  key: 'edit-agent-model',
  label: '配置模型',
  when: '设置该业务智能体使用的大模型与参数；保存后运行时按此选择生效',
  method: 'PATCH',
  path: '/system/models/:agent_code',
  rowIdKey: 'agent_code',
  adminOnly: true,
  fields: [
    {
      name: 'provider',
      label: '模型提供商',
      type: 'select',
      required: true,
      optionsFrom: { path: '/system/models/options', valueKey: 'value', labelKey: 'label' },
    },
    { name: 'model', label: '模型名称', required: true, placeholder: '如 qwen-max', hint: '填写模型服务商提供的模型型号专名' },
    { name: 'baseUrl', label: '兼容接口地址', hint: '兼容主流大模型接口的端点地址；留空回落全局大模型配置' },
    { name: 'temperature', label: '采样温度', type: 'number', hint: '0.00–2.00；判定类建议偏低、文案类可偏高' },
    { name: 'maxTokens', label: '最大输出词元数', type: 'number' },
    { name: 'timeoutSec', label: '超时（秒）', type: 'number' },
    { name: 'fallbackModel', label: '降级备选模型', hint: '留空则降级为「模板 + 人工兜底」' },
    { name: 'apiKey', label: '接口密钥', type: 'password', noAutofill: true, hint: '留空=不改；保存后不回显，为空回落全局大模型密钥配置' },
    { name: 'enabled', label: '启用', type: 'switch' },
    { name: 'note', label: '说明', type: 'textarea' },
  ],
  rowDefaults: {
    provider: 'provider',
    model: 'model',
    baseUrl: 'base_url',
    temperature: 'temperature',
    maxTokens: 'max_tokens',
    timeoutSec: 'timeout_sec',
    fallbackModel: 'fallback_model',
    enabled: 'enabled',
    note: 'note',
  },
  submitText: '保存',
  resultTitle: '保存结果',
};

const LIST_AGENT_MODELS: ListDef = {
  title: '业务 Agent → 大模型选择',
  note: '一行一类 Agent；「已录入」列标明该 Agent 是否已单独配置 API Key（留空即回落全局 LLM 配置）',
  path: '/system/models',
  idKey: 'agent_code',
  columns: [
    { key: 'agent_name', label: '业务 Agent', width: 200 },
    {
      key: 'provider',
      label: '提供商',
      status: true,
      width: 130,
      labels: { qwen: '通义千问', bailian: '百炼', openai_compatible: 'OpenAI 兼容', gemini: 'Gemini 联网', custom: '自定义' },
    },
    { key: 'model', label: '模型名', width: 140 },
    { key: 'fallback_model', label: '降级备选', width: 120 },
    { key: 'timeout_sec', label: '超时(秒)', width: 90 },
    { key: 'api_key_set', label: 'API Key', status: true, width: 90, labels: { true: '已录入', false: '回落全局' } },
    { key: 'enabled', label: '状态', status: true, width: 80, labels: { true: '启用', false: '停用' } },
  ],
  rowActions: [ACT_EDIT_AGENT_MODEL],
  emptyText: '暂无 Agent 模型配置',
};

// ── 会签人登记（M9-11）─────────────────
// 人员统一从 person 表选择，按「部门 + 姓名 + 飞书账号 + 系统中会签事项」登记财务主管 / 法务 / 产品经理等会签人，
// 不再区分系统内外。本页启用登记的人员自动进入 M6-10 会签可选人员池；M6-10 的会签授权与生效委托同步显示在本页列表。
const SIGNER_FUNCTION_LABELS: Record<string, string> = { finance: '财务主管', product: '产品经理', legal: '法务' };

const ACT_SIGNER_CREATE: ActionDef = {
  key: 'create-signer',
  label: '新增会签人',
  when: '选择部门、姓名、飞书账号与会签事项完成登记；启用后自动加入「审批与委托规则」添加会签的可选人员',
  path: '/system/signers',
  component: 'signer-registry',
  adminOnly: true,
};

const ACT_SIGNER_EDIT: ActionDef = {
  key: 'edit-signer',
  label: '修改',
  when: '修改本页登记的人员 / 会签事项 / 飞书账号 / 启停；规则同步行请在「审批与委托规则」页维护',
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
  confirm: '删除后该登记不再进入「审批与委托规则」会签可选人员（规则同步的授权不受影响）。确认删除？',
  submitText: '删除',
};

const LIST_QUOTATION_SIGNERS: ListDef = {
  title: '会签人登记列表',
  note: '含本页登记人员与「审批与委托规则」台账同步的授权人员（「来源」列区分：本页登记 / 台账会签授权 / 台账委托授权）；只有「本页登记」行可在此修改或删除，台账同步行请前往「规则设置 → 审批与委托规则」维护',
  path: '/system/signers',
  idKey: 'row_key',
  pageSize: 20,
  columns: [
    { key: 'item_name', label: '会签事项', width: 140 },
    { key: 'function', label: '会签岗位', status: true, width: 92, labels: SIGNER_FUNCTION_LABELS },
    { key: 'department', label: '部门', width: 100 },
    { key: 'signer_name', label: '姓名', width: 90 },
    { key: 'feishu_account', label: '飞书账号', width: 130 },
    { key: 'source_cn', label: '来源', width: 120 },
    { key: 'enabled', label: '状态', status: true, width: 78, labels: { true: '启用', false: '停用' } },
    { key: 'note', label: '说明' },
  ],
  rowActions: [ACT_SIGNER_EDIT, ACT_SIGNER_REMOVE],
  emptyText: '暂无会签人登记（点击上方「新增会签人」从人员表选择登记）',
};

export const M9_SPECS: Record<string, PageSpec> = {
  'M9/sources': {
    actions: [ACT_REGISTER_SOURCE],
    lists: [LIST_SOURCES],
  },
  'M9/ferry': {
    actions: [ACT_FERRY_PROBE],
    note: '本页只配置通道、只观测结果，摆渡动作本身全自动：新加坡前置区对境外数据只做过滤、识别、域内查重（仅比对新加坡区已采数据）与 PII 合规处理，摆渡回广州后重新走一遍广州的数据采集入库流程 —— 对使用者而言，新加坡等价于广州的又一个数据渠道，无需感知任何摆渡操作。跨境通道：批量走 OSS 跨区域复制（去程 tasks/、回程 results/·meta·shots/，前缀不同源天然防环），单条实时走 HTTPS 回调（HMAC+防重放+IP 白名单+限流）。出境字段限定为域名/公开公司名/公开主页 URL，PII 一律留广州。',
    stats: {
      path: '/ferry/stats',
      items: [
        { key: 'pending', label: '待处理', tone: 'warn' },
        { key: 'running', label: '执行中' },
        { key: 'success', label: '已成功', tone: 'ok' },
        { key: 'failed', label: '失败', tone: 'warn' },
        { key: 'dead', label: '死信', tone: 'danger' },
      ],
    },
    lists: [LIST_FERRY_CHANNEL, LIST_FERRY_TASKS, LIST_DLQ],
  },
  'M9/permission': {
    note: '权限矩阵（9 角色 × 能力 × 数据范围）为代码内置并由迁移维护，无在线配置接口；本页提供账号开通与角色查看。',
    actions: [ACT_CREATE_USER],
    lists: [LIST_USERS],
  },
  'M9/workbench-task': {
    note: '工作台「待我审批 / 待我操作」的业务口径在此维护（仅系统管理员可写）：新增/编辑业务、设定处理角色、启停与增删。停用或无匹配处理角色的业务不会出现在对应角色的工作台。',
    actions: [ACT_WTC_CREATE],
    lists: [LIST_WTC],
  },
  'M9/guardrail': {
    note: '事中拦截（动作三态授权 + 熔断）、事后恢复（批量快照审批 + 整轮回滚），全程留痕；事前识别（注入清洗 / 出境防泄漏）已作为检测工具移至「外贸工具箱」供业务人员使用。',
    actions: [ACT_SAVE_POLICY, ACT_CREATE_SNAPSHOT, ACT_CIRCUIT_BREAKER],
    lists: [LIST_POLICIES, LIST_SNAPSHOTS, LIST_GUARDRAIL_AUDIT],
  },
  'M9/dbcheck': {
    note: '数据库自检为只读体检，无写操作（唯一按钮是导出报告）；问题项在「处理入口」列给出修复位置；任一项失败即整体判定为降级。',
    actions: [ACT_EXPORT_DBCHECK],
    stats: {
      path: '/dbcheck/stats',
      items: [
        { key: 'total', label: '检查项' },
        { key: 'ok', label: '通过', tone: 'ok' },
        { key: 'warn', label: '告警', tone: 'warn' },
        { key: 'fail', label: '失败', tone: 'danger' },
      ],
    },
    lists: [LIST_DBCHECK_ALL, LIST_DBCHECK_ISSUES],
  },
  'M9/compliance': {
    note: '事前门禁（个人信息保护评估 / 出境路径 / 法定路径三要素）+ 事中最小化（出境字段白名单）；境外 Agent 审核规则及其变更会签属业务口径，见「规则设置 → 境外审核规则」。',
    lists: [LIST_GATE_ITEMS, LIST_EXPORT_MANIFEST],
  },
  'M9/model-selection': {
    note: '针对不同工作（12 类业务 Agent）分别配置所用大模型：提供商 / 模型名 / 采样参数 / 降级备选 / 启停。API Key 为敏感项，保存后不回显、留空即不改，未单独配置则运行时回落全局 LLM 配置。本阶段 agent-core 为占位，配置面先就绪，运行时接入后按 Agent 读取生效。',
    lists: [LIST_AGENT_MODELS],
  },
  'M9/signers': {
    actions: [ACT_SIGNER_CREATE],
    note: '会签人登记：不限于报价，覆盖财务主管、法务、产品经理等会签岗位。从人员（person）表按「部门 → 姓名 → 飞书账号 → 系统中会签事项」登记；此处启用登记后，「规则设置 → 审批与委托规则」的添加会签及会签事项修改即可将这些人员选为会签人。台账中已有的会签授权与生效中的会签委托也会自动同步显示在下方列表中。',
    lists: [LIST_QUOTATION_SIGNERS],
  },
};

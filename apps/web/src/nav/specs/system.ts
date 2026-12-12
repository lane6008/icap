// M8 系统设置：数据源 / 数据摆渡设置 / 权限 / 风控闸门 / 安全护栏 / DB 自检 / 跨境合规门禁。
import type { ActionDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import {
  ACT_CREATE_USER,
  ACT_REGISTER_SOURCE,
  AUTHZ,
  FERRY_SCENARIOS,
  LIST_SOURCES,
  LIST_USERS,
  PAYMENT_RISKS,
  SCENARIO_LABELS,
  TIERS,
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

// ── 数据摆渡（M8-03）─────────────────────────────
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
  when: '保存通道配置后发一次探测：先校验配置硬口径，再入队一条 tasks/probe/ 任务（出境清单为空，不带任何客户数据）',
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
        label: (r) => `${String(r.label ?? '')}（${String(r.channel_type ?? '')}）`,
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
  when: '只填需配置的通道参数（双地域桶与凭据、CRR 规则、事件通知与回调、租约与重试、数据来源口径）；AccessKey Secret 与回调密钥属敏感项，保存后不回显、留空即不改。',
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

// ── 风控闸门（M8-05）─────────────────────────────
const ACT_SAVE_RISK_GATE: ActionDef = {
  key: 'save-risk-gate',
  label: '保存闸门阈值',
  when: '保存前先跑测试集，全部通过才生效；未通过仅落库不激活',
  path: '/guardrail/risk-gate',
  fields: [
    { name: 'code', label: '配置编码', required: true, defaultValue: 'default' },
    { name: 'config', label: '阈值明细', type: 'json', required: true, hint: '如 {"batchApprovalThreshold":50,"discountAsk":0.1}' },
  ],
  submitText: '跑测试集并保存',
  resultTitle: '测试集结果与是否生效',
};

const ACT_AUTHORIZE_TEST: ActionDef = {
  key: 'authorize-test',
  label: '动作授权试算',
  when: '按当前策略与闸门返回放行 / 需确认 / 拒绝；硬规则不可降级',
  path: '/guardrail/authorize',
  fields: [
    { name: 'tool', label: '工具标识', required: true, placeholder: '如 quotation.approve（报价审批）' },
    { name: 'tier', label: '承诺级别', type: 'select', options: TIERS },
    { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
    { name: 'amountUsd', label: '金额（美元）', type: 'number' },
    { name: 'paymentRisk', label: '付款风险', type: 'select', options: PAYMENT_RISKS },
    { name: 'text', label: '待检文本', type: 'textarea' },
    { name: 'highRiskClause', label: '含高风险条款', type: 'switch' },
  ],
  submitText: '试算',
  resultTitle: '授权判定',
};

// ── 安全护栏（M8-06）─────────────────────────────
const ACT_SCAN_INBOUND: ActionDef = {
  key: 'inbound',
  label: '入站注入检测',
  when: '高危拒绝入上下文，中危清洗后放行；全程留痕',
  path: '/guardrail/inbound',
  fields: [{ name: 'text', label: '入站文本', type: 'textarea', required: true }],
  submitText: '检测',
  resultTitle: '检测结果（放行 / 清洗后文本）',
};

const ACT_SCAN_OUTBOUND: ActionDef = {
  key: 'outbound',
  label: '出境数据防泄漏扫描',
  when: '命中敏感信息即脱敏或拦截，个人信息不出域',
  path: '/guardrail/outbound',
  fields: [{ name: 'text', label: '出站文本', type: 'textarea', required: true }],
  submitText: '扫描',
  resultTitle: '扫描结果（脱敏文本 / 命中项）',
};

const ACT_SAVE_POLICY: ActionDef = {
  key: 'save-policy',
  label: '保存动作策略',
  when: '按工具配置放行 / 需确认 / 拒绝；硬规则不可降级',
  path: '/guardrail/policies',
  fields: [
    { name: 'code', label: '策略编码', required: true },
    { name: 'tool', label: '工具标识', required: true },
    { name: 'decision', label: '决策', type: 'select', options: AUTHZ, required: true },
    { name: 'isHardRule', label: '硬规则（不可降级）', type: 'switch' },
    { name: 'note', label: '说明', type: 'textarea' },
  ],
  submitText: '保存策略',
};

const ACT_CIRCUIT_BREAKER: ActionDef = {
  key: 'breaker',
  label: '一键熔断 / 解除',
  when: '熔断后暂停所有对外与写动作；解除需再次确认',
  path: '/guardrail/circuit-breaker',
  danger: true,
  confirm: '熔断会立即暂停全部对外与写动作（全局拒绝硬规则）。请确认当前状态后再执行。',
  fields: [{ name: 'engaged', label: '熔断（关闭=解除）', type: 'switch', defaultValue: true }],
  submitText: '执行',
};

const ACT_CREATE_SNAPSHOT: ActionDef = {
  key: 'snapshot',
  label: '批量动作留快照',
  when: '超过批量阈值自动转待审批；审批放行前不生效',
  path: '/guardrail/snapshot',
  fields: [
    { name: 'scope', label: '作用范围编码', required: true, placeholder: '如 quotation.batch_approve（报价批量审批）' },
    { name: 'affectedCount', label: '影响条数', type: 'number', required: true },
    { name: 'destructive', label: '破坏性动作', type: 'switch' },
    { name: 'refs', label: '关联对象明细（可选）', type: 'json', hint: '如 [1,2,3]' },
    { name: 'payload', label: '载荷明细（可选）', type: 'json' },
  ],
  submitText: '创建快照',
  resultTitle: '快照结果（是否需审批）',
};

const ACT_SNAPSHOT_APPROVE: ActionDef = {
  key: 'snapshot-approve',
  label: '快照审批放行',
  path: '/guardrail/snapshot/:id/approve',
  fields: [{ name: 'id', label: '快照编号', type: 'number', required: true }],
  submitText: '批准',
};

const ACT_SNAPSHOT_ROLLBACK: ActionDef = {
  key: 'snapshot-rollback',
  label: '整轮回滚',
  path: '/guardrail/snapshot/:id/rollback',
  danger: true,
  confirm: '回滚将撤销该快照范围内的全部变更。确认回滚？',
  fields: [{ name: 'id', label: '快照编号', type: 'number', required: true }],
  submitText: '回滚',
};

// ── 跨境合规门禁 ──────────────────────────────
const ACT_ATTEST: ActionDef = {
  key: 'attest',
  label: '联签回写三要素',
  when: '个人信息保护评估 / 出境路径 / 法定路径三要素齐备才放行；未联签默认关闭真实数据出境',
  path: '/compliance/gate/attest',
  fields: [
    { name: 'piaApproved', label: 'PIA 评估已签署', type: 'switch' },
    { name: 'exportPathConfirmed', label: '出境路径已确认', type: 'switch' },
    {
      name: 'lawfulBasis',
      label: '法定路径',
      type: 'select',
      options: LAWFUL_BASES,
      hint: '确认出境路径时必填；留空表示未确认',
    },
    { name: 'reviewDocRef', label: '评估文档引用' },
    { name: 'note', label: '备注', type: 'textarea' },
  ],
  submitText: '回写并重算门禁',
  resultTitle: '门禁状态（放行 / 回落原因）',
};

// ── 工作台任务定义（M8-08）─────────────────────────
const WTC_CATEGORY_LABELS = { approval: '审批', operation: '操作' };
const WTC_SOURCE_LABELS = { approval_node: '审批节点', review_queue: '人工队列' };
const WTC_BOOL_LABELS = { true: '启用', false: '停用' };

const WTC_FORM_FIELDS = [
  { name: 'taskName', label: '业务名称', required: true, placeholder: '如：报价上级审批' },
  { name: 'category', label: '类别', type: 'select' as const, options: ['approval', 'operation'], optionLabels: WTC_CATEGORY_LABELS, required: true },
  { name: 'sourceKind', label: '数据来源', type: 'select' as const, options: ['approval_node', 'review_queue'], optionLabels: WTC_SOURCE_LABELS, required: true },
  { name: 'sourceRef', label: '来源取值', required: true, hint: 'approval_node 取 supervisor / countersign；review_queue 取 queue_type（如 countersign / pia_task / recycle_confirm）' },
  { name: 'handlerRoles', label: '处理角色', hint: '逗号或空格分隔，如 sales_supervisor, sales_manager, gm, owner' },
  { name: 'targetRoute', label: '处理页面路由', placeholder: '/app/M3/quotation' },
  { name: 'actionKey', label: '目标页操作 key', placeholder: 'approve / decide / adjudicate' },
  { name: 'actionLabel', label: '按钮文案', placeholder: '去审批' },
  { name: 'sortOrder', label: '展示顺序', type: 'number' as const, defaultValue: 0 },
  { name: 'enabled', label: '启用', type: 'switch' as const, defaultValue: true },
  { name: 'note', label: '说明', type: 'textarea' as const },
];

const ACT_WTC_CREATE: ActionDef = {
  key: 'create-task',
  label: '新增任务定义',
  when: '声明一个需在工作台被审批 / 操作的业务：来源、处理角色、处理入口',
  path: '/system/workbench-tasks',
  fields: [{ name: 'taskCode', label: '业务编码', required: true, placeholder: '稳定英文码，如 quot_approval' }, ...WTC_FORM_FIELDS],
  submitText: '新增',
  resultTitle: '新增结果',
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
  resultTitle: '保存结果',
};

const ACT_WTC_REMOVE: ActionDef = {
  key: 'remove-task',
  label: '删除',
  path: '/system/workbench-tasks/:id',
  method: 'DELETE',
  danger: true,
  confirm: '删除后该业务将不再出现在工作台（软删除，保留历史）。确认删除？',
  submitText: '删除',
};

const LIST_WTC: ListDef = {
  title: '工作台任务定义',
  note: '需审批 / 需操作的业务清单；处理角色决定哪些岗位在市场 / 销售 / admin工作台看到并处理该业务',
  path: '/system/workbench-tasks',
  columns: [
    { key: 'task_code', label: '业务编码', width: 140 },
    { key: 'task_name', label: '业务名称', width: 150 },
    { key: 'category', label: '类别', status: true, width: 80, labels: WTC_CATEGORY_LABELS },
    { key: 'source_kind', label: '数据来源', status: true, width: 110, labels: WTC_SOURCE_LABELS },
    { key: 'source_ref', label: '来源取值', width: 120 },
    { key: 'handler_roles', label: '处理角色' },
    { key: 'action_label', label: '按钮文案', width: 90 },
    { key: 'sort_order', label: '顺序', width: 70 },
    { key: 'enabled', label: '状态', status: true, width: 80, labels: WTC_BOOL_LABELS },
  ],
  rowActions: [ACT_WTC_EDIT, ACT_WTC_REMOVE],
  emptyText: '暂无任务定义',
};

export const M8_SPECS: Record<string, PageSpec> = {
  'M8/sources': {
    actions: [ACT_REGISTER_SOURCE],
    lists: [LIST_SOURCES],
  },
  'M8/ferry': {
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
  'M8/permission': {
    note: '权限矩阵（9 角色 × 能力 × 数据范围）为代码内置并由迁移维护，无在线配置接口；本页提供账号开通与角色查看。',
    actions: [ACT_CREATE_USER],
    lists: [LIST_USERS],
  },
  'M8/workbench-task': {
    note: '工作台「待我审批 / 待我操作」的业务口径在此维护（仅系统管理员可写）：新增/编辑业务、设定处理角色、启停与增删。停用或无匹配处理角色的业务不会出现在对应角色的工作台。',
    actions: [ACT_WTC_CREATE],
    lists: [LIST_WTC],
  },
  'M8/risk': {
    actions: [ACT_SAVE_RISK_GATE, ACT_AUTHORIZE_TEST],
    raw: [{ title: '生效中的闸门阈值', note: '未配置时回落默认阈值', path: '/guardrail/risk-gate' }],
  },
  'M8/guardrail': {
    actions: [
      ACT_SCAN_INBOUND,
      ACT_SCAN_OUTBOUND,
      ACT_SAVE_POLICY,
      ACT_CIRCUIT_BREAKER,
      ACT_CREATE_SNAPSHOT,
      ACT_SNAPSHOT_APPROVE,
      ACT_SNAPSHOT_ROLLBACK,
    ],
    raw: [
      { title: '生效中的动作策略', note: '当前生效的动作策略清单', path: '/guardrail/policies' },
      {
        title: '审计导出（按链路追踪号回放）',
        note: '审计导出记录留存 ≥ 2 年',
        path: '/guardrail/audit/export',
        query: { limit: 200 },
      },
    ],
  },
  'M8/dbcheck': {
    note: '数据库自检为只读体检，无写操作；失败 / 告警项可直接看「仅问题项」。',
    raw: [
      { title: '全量自检报告', note: '总体结论 + 各项检查明细', path: '/dbcheck' },
      { title: '仅失败 / 告警项', note: '仅列出失败与告警项', path: '/dbcheck/summary' },
    ],
  },
  'M8/compliance': {
    actions: [ACT_ATTEST],
    raw: [
      { title: '跨境合规门禁状态', note: '放行 / 回落状态与原因', path: '/compliance/gate' },
      { title: '出境字段最小化清单', note: '出境字段白名单 + 法定路径', path: '/compliance/export-manifest' },
    ],
  },
};

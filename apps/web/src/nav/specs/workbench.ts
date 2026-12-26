// M1 今日工作台：会签人工作台（M1-04）—— 登录会签人本人的待会签 / 已会签聚合视图。
// 口径（0080 后会签人已纳入系统内）：
//   - 待会签 = GET /countersign/my?status=pending，行内「放行 / 否决」→ POST /countersign/decide（node_key 前缀路由报价/PI）；
//   - 已会签 = GET /countersign/my?status=decided（只读留痕，含结论 / 时间 / 理由）。
//   - 逐单能否处理由后端 quotation/pi-form 服务层按 assignee_user_id 硬校验，本规格仅收口入口，不重复实现门禁。
import type { ActionDef, ColumnDef, ListDef, PageSpec } from '../../pages/ops/types.js';

const STATUS_LABELS: Record<string, string> = { pending: '待会签', approved: '已放行', rejected: '已否决' };

const ACT_CS_DECIDE: ActionDef = {
  key: 'cs-decide',
  label: '放行 / 否决',
  when: '对该待会签节点给出结论：放行则通过本节点，否决则整单驳回（否决理由必填）；后端按被指人 / 受托 / 治理层兜底硬校验',
  path: '/countersign/decide',
  rowDefaults: { node_key: 'node_key' },
  rowVisible: (r) => r.node_key != null && r.status === 'pending',
  fields: [
    { name: 'node_key', label: '会签节点', type: 'text', required: true, hint: '系统带出，勿改（a- 报价会签 / p- PI 会签）' },
    {
      name: 'to',
      label: '会签结论',
      type: 'select',
      options: ['approved', 'rejected'],
      required: true,
      optionLabels: { approved: '放行', rejected: '否决' },
    },
    { name: 'reason', label: '理由', type: 'textarea', hint: '否决必填（整单驳回并留痕）；放行可写成本 / 条款口径备注' },
  ],
  submitText: '提交决定',
};

const PENDING_COLUMNS: ColumnDef[] = [
  { key: 'source_cn', label: '来源', width: 90 },
  { key: 'ref_no', label: '单据编号', width: 140 },
  { key: 'counterpart', label: '客户', width: 160 },
  { key: 'amount', label: '金额', width: 120 },
  { key: 'function_cn', label: '会签岗位', width: 90 },
  { key: 'seq', label: '序', width: 50 },
  { key: 'sla_deadline', label: '会签截止', width: 140 },
];

const DECIDED_COLUMNS: ColumnDef[] = [
  { key: 'source_cn', label: '来源', width: 90 },
  { key: 'ref_no', label: '单据编号', width: 140 },
  { key: 'counterpart', label: '客户', width: 150 },
  { key: 'function_cn', label: '会签岗位', width: 90 },
  { key: 'status', label: '结论', status: true, width: 90, labels: STATUS_LABELS },
  { key: 'decided_at', label: '决定时间', width: 140 },
  { key: 'reason', label: '理由' },
];

const LIST_CS_PENDING: ListDef = {
  title: '待会签列表',
  note: '指派给本人的报价 / PI 会签节点（PI 按财务/法务/产品/总经理四方并行，一次提交各挂一条待决节点），按会签截止升序行内「放行 / 否决」直接处理；否决则整单驳回（同单其余待决节点自动取消）',
  path: '/countersign/my',
  query: { status: 'pending' },
  idKey: 'row_key',
  pageSize: 20,
  columns: PENDING_COLUMNS,
  rowActions: [ACT_CS_DECIDE],
  emptyText: '暂无待办会签（会签节点被指派给本人时在此显示）',
};

const LIST_CS_DECIDED: ListDef = {
  title: '已会签列表',
  note: '本人已处理的会签记录（含结论 / 决定时间 / 理由），只读留痕',
  path: '/countersign/my',
  query: { status: 'decided' },
  idKey: 'row_key',
  pageSize: 20,
  columns: DECIDED_COLUMNS,
  emptyText: '暂无已会签记录',
};

export const M1_SPECS: Record<string, PageSpec> = {
  'M1/signer-workbench': {
    actionsInline: true,
    note: '会签人工作台：仅列出指派给当前登录会签人本人的报价 / PI 会签节点（PI 为财务/法务/产品/总经理四方并行节点，总经理节点直接指派系统总经理账号）。上方待会签可行内放行 / 否决，下方已会签只读留痕。会签人已纳入系统内（signer 角色），不再区分系统内外、不再有外部代录。',
    lists: [LIST_CS_PENDING, LIST_CS_DECIDED],
  },
};

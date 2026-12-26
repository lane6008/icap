// SOP 全量演示（Mock）统一中文标签：所有展示枚举必须经此映射，严禁直出英文码。
export function labelOf(map: Record<string, string>, key: string | null | undefined): string {
  if (!key) return '—';
  return map[key] ?? '其他';
}

export const ARCHETYPE_LABELS: Record<string, string> = {
  retailer: '零售商',
  brand: '品牌商',
  trader: '贸易商',
  filler: '灌装厂',
};

export const ARCHETYPE_FOCUS: Record<string, string[]> = {
  retailer: ['门店/渠道数量与 SKU 宽度', '现货与混批能力', '终端陈列与包装合规', '补货频次与最小起订量'],
  brand: ['品牌定位与调性匹配', '外观专利与私模保护', '年度产品线规划', '可持续材料与认证背书'],
  trader: ['终端客户与目的国渠道', '订单转手频次与佣金诉求', '拼柜与多品混装需求', '验货标准与交期弹性'],
  filler: ['灌装线适配与瓶口公差', '盖子/泵头配套兼容性', '生产线良率与漏液测试', '稳定批次与长期供货协议'],
};

export const LEAD_LEVEL_LABELS: Record<string, string> = {
  A: 'A 级（重点跟进）',
  B: 'B 级（标准跟进）',
  C: 'C 级（培育/替代方案）',
};

export const DRAFT_STATUS_LABELS: Record<string, string> = {
  draft: '待提交',
  pending: '待主管审定',
  approved: '审定已通过',
  sent: '演示已发送',
  rejected: '已驳回',
};

export const DRAFT_TIER_LABELS: Record<string, string> = {
  info: '普通信息类',
  commit: '承诺类（需已验证证据）',
};

export const TEMPLATE_CATEGORY_LABELS: Record<string, string> = {
  first_response: '首回场景模板',
  receipt: '非正式回执',
  playbook: '十连环价值触点',
  negotiation: '价格论证与议价',
  urge: 'PI 客观催款',
  goodbye: '输单告别模板',
  revive: '客户唤醒模板',
  moq_alt: 'MOQ 替代方案',
};

export const EVIDENCE_LABELS: Record<string, string> = {
  verified: '已验证（演示）',
  pending: '待验证（演示）',
  unverified: '未验证（演示）',
};

export const QUOTE_NATURE_LABELS: Record<string, string> = {
  formal: '正式报价',
  indicative: '非约束估算',
};

export const QUOTE_STATUS_LABELS: Record<string, string> = {
  draft: '演示草稿',
  pending: '演示审批中',
  approved: '演示已批准',
  rejected: '演示已驳回',
};

export const PAYMENT_TERM_LABELS: Record<string, string> = {
  tt30_70: 'T/T 30% 定金 + 70% 发货前',
  dp: 'D/P 即期交单',
  lc: 'L/C 信用证',
  oa30: 'O/A 赊销 30 天',
};

export const INCOTERM_LABELS: Record<string, string> = {
  FOB: 'FOB 离岸价',
  CIF: 'CIF 到岸价',
  DDP: 'DDP 完税后交货（含税）',
};

export const APPROVAL_STATUS_LABELS: Record<string, string> = {
  pending: '审批/会签中',
  approved: '已通过',
  rejected: '已驳回',
};

export const APPROVAL_NODE_STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  approved: '已放行',
  rejected: '已否决',
};

export const APPROVAL_KIND_LABELS: Record<string, string> = {
  quote_tier: '报价分级审批',
  quote_extend: '报价延期特批（演示）',
  price_term: '汇率与贸易条款会签（演示）',
  sample_cost: '样品费用审批（演示）',
  sample_fail: '样品失败回退确认（演示）',
  credit_grant: '客户授信审批（演示）',
  restricted_release: '受限对象例外放行（非红线）',
  pi: 'PI 四方并行会签',
};

export const ROLE_FUNCTION_LABELS: Record<string, string> = {
  sales_supervisor: '销售主管',
  sales_manager: '销售部经理',
  finance: '财务',
  legal: '法务',
  product: '产品',
  gm: '总经理',
};

export const SAMPLE_KIND_LABELS: Record<string, string> = {
  stock: '现样',
  custom: '定制样',
  pre: '产前样',
};

export const SAMPLE_FREIGHT_PAYER_LABELS: Record<string, string> = {
  customer: '客户承担（可到付）',
  supplier: '我方承担',
};

export const SAMPLE_STATUS_LABELS: Record<string, string> = {
  draft: '待评估费用',
  pending_fee: '样品费审批中',
  ready_to_ship: '可寄出',
  shipped: '已寄出（待揽收轨迹）',
  in_transit: '运输中',
  signed: '已签收',
};

export const SAMPLE_FEEDBACK_LABELS: Record<string, string> = {
  none: '待反馈',
  positive: '测试通过/正面',
  neutral: '一般/待改进',
  failed: '测试失败',
};

export const PI_STATUS_LABELS: Record<string, string> = {
  draft: 'PI 草稿',
  pending: 'PI 会签中',
  approved: 'PI 会签已通过',
  rejected: 'PI 会签已驳回',
};

export const ERP_PRODUCTION_LABELS: Record<string, string> = {
  none: '未排产',
  scheduled: '已排产',
  producing: '生产中',
  finished: '生产完成',
};

export const ERP_SHIPMENT_LABELS: Record<string, string> = {
  none: '未发货',
  partial: '部分出货',
  shipped: '已出货',
};

export const TASK_TYPE_LABELS: Record<string, string> = {
  followup: '跟进任务',
  sample_feedback: '样品测试反馈',
  pi_remind: 'PI 确认与催款',
  wake: '客户唤醒',
  after_sale: '售后与复购',
  qa_warning: '质检/停滞整改',
};

export const TASK_STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  done: '已完成',
};

export const LOST_SCENE_LABELS: Record<string, string> = {
  pre_link: '场景一：链接未建立即失联',
  pre_quote: '场景二：报价前条件不匹配',
  post_quote: '场景三：报价后价格未达一致',
  post_pi: '场景四：PI 后条款或付款未达成',
};

export const MAIN_REASON_LABELS: Record<string, string> = {
  NO_REPLY: '客户未回复',
  BUDGET: '预算或 MOQ 不符',
  PRICE: '价格未达一致',
  LEADTIME: '交期未达一致',
  COMPETITOR: '竞品或现有供应商更合适',
  CERT: '认证或合规不符',
  SAMPLE: '样品测试未通过',
  RISK: '付款或条款风险未达成',
};

export const WAKE_TIER_LABELS: Record<string, string> = {
  revive: '高价值·定期唤醒（待复活）',
  passive: '低优先·仅被动接收（搁置）',
};

export const DEMO_PERSON_ROSTER: { key: string; name: string; dept: string; roleLabel: string }[] = [
  { key: 'sales_a', name: '林晓（销售专员）', dept: '销售一部', roleLabel: '销售专员' },
  { key: 'sup_a', name: '周敏（销售主管）', dept: '销售一部', roleLabel: '销售主管' },
  { key: 'mgr_sales', name: '王强（销售部经理）', dept: '销售一部', roleLabel: '销售部经理' },
  { key: 'fin_li', name: '陈静（财务主管）', dept: '财务部', roleLabel: '财务' },
  { key: 'leg_zhao', name: '赵宁（法务经理）', dept: '法务部', roleLabel: '法务' },
  { key: 'prd_sun', name: '孙杰（产品经理）', dept: '产品部', roleLabel: '产品' },
  { key: 'gm_qian', name: '钱峰（总经理）', dept: '总经办', roleLabel: '总经理' },
];

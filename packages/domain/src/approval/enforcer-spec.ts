// M6-09「唯一执行规则定义」的受治理词表（迁移 0072 配套，纯逻辑、可 100% 单测）。
// 口径（用户 2026-12-22 定）：M6-09 不只是台账，而是把每条已接线执行点的「触发条件(when) + 执行动作(then)」
//   从代码常量迁到这里的结构化、可编辑定义，执行点运行时读它决定行为——改这里＝改行为。
//   物理边界：本表只能驱动代码已实现的执行点（ENFORCER_KEYS 封闭值域）；全新触发/动作需先加执行点代码。
//   铁律锁死：合规强制行（mandatory）的 then 动作锁定为固定值、不可从页面改；审批人合法性纪律仍在各自模块。
// 结构化定义形状：rules = { when: { ...触发参数 }, then: '<GateAction>' }（0072 起；兼容 0071 旧扁平形状）。
import { MANDATORY_ENFORCER_KEYS, normalizeCountersignRules, normalizeQuotTierRules, type EnforcerKey } from './registry.js';
import { normalizePiCountersignWhen } from '../won/pi.js';

// —— 受治理的执行动作枚举（词表；扩展须同步：DB CHECK、此处、前端 GATE_ACTION_LABELS 中文）——
export const GATE_ACTIONS = [
  'self_decide',
  'require_approval',
  'require_countersign',
  'require_joint_sign',
  'require_manual_review',
  'escalate',
  'block',
  'auto_apply',
  'skip',
] as const;
export type GateAction = (typeof GATE_ACTIONS)[number];

export function isGateAction(v: unknown): v is GateAction {
  return typeof v === 'string' && (GATE_ACTIONS as readonly string[]).includes(v);
}

// —— when 触发参数的字段描述（供前端动态渲染类型化控件；非自由文本）——
export type WhenFieldType = 'number' | 'percent' | 'boolean' | 'enum' | 'stringlist';
export interface WhenFieldSpec {
  key: string;
  label: string;
  type: WhenFieldType;
  options?: string[];
  /** 枚举/多选候选的中文显示（页面严禁直出英文码；提交仍归一原码）。 */
  labels?: Record<string, string>;
  min?: number;
  max?: number;
  /** 该字段固定不可改（如会签行的 signerFunction 由行身份决定），前端渲染为只读。 */
  fixed?: boolean;
}

export interface EnforcerSpec {
  key: EnforcerKey;
  label: string;
  kind: 'approval' | 'countersign';
  /** 合规强制（不可停用）——与 registry MANDATORY_ENFORCER_KEYS 同集合。 */
  mandatory: boolean;
  /** 可配触发参数（受治理字段）；空数组＝该执行点无触发参数（门一旦事件发生即触发）。 */
  when: WhenFieldSpec[];
  /** 允许的执行动作枚举（页面只能从中选）。 */
  thenOptions: GateAction[];
  /** 缺省动作（rules 未写 then 时的回退，也是代码默认口径）。 */
  thenDefault: GateAction;
  /** then 是否锁死：true＝页面只读（铁律/计算型动作），false＝可在 thenOptions 内改。 */
  lockedThen: boolean;
  /** 一句中文说明（执行位置/语义），供前端浅色提示。 */
  note: string;
}

const PAYMENT_RISKS = ['low', 'low_medium', 'medium', 'high', 'extreme'];
const PAYMENT_RISK_LABELS: Record<string, string> = { low: '低', low_medium: '中低', medium: '中', high: '高', extreme: '极高' };
const APPLY_TO_LABELS: Record<string, string> = { all: '全部报价', non_standard: '仅非标报价' };
const SIGNER_FUNCTION_LABELS: Record<string, string> = { finance: '财务', product: '产品' };
const isMandatory = (k: EnforcerKey): boolean => (MANDATORY_ENFORCER_KEYS as readonly string[]).includes(k);

const QUOT_TIER_WHEN: WhenFieldSpec[] = [
  { key: 'discountSelfMax', label: '自决折扣上限', type: 'percent', min: 0, max: 1 },
  { key: 'discountSupervisorMax', label: '主管折扣上限', type: 'percent', min: 0, max: 1 },
  // eslint-disable-next-line icap/no-raw-time-constants -- 1000 为经理+GM 金额门槛下限（USD 金额，非时间单位）
  { key: 'amountGmMinUsd', label: '经理+GM 金额门槛(USD)', type: 'number', min: 1000, max: 100000000 },
  { key: 'highRiskPayments', label: '升档付款风险', type: 'stringlist', options: PAYMENT_RISKS, labels: PAYMENT_RISK_LABELS },
  { key: 'taxInclusiveUplift', label: '含税报价升一档', type: 'boolean' },
];

// —— 16 个已接线执行点的完整词表（值域同 registry ENFORCER_KEYS，扩展须三处同步）——
export const ENFORCER_SPECS: Record<EnforcerKey, EnforcerSpec> = {
  'quotation.tier': {
    key: 'quotation.tier', label: '报价分级审批', kind: 'approval', mandatory: isMandatory('quotation.tier'),
    when: QUOT_TIER_WHEN, thenOptions: ['require_approval'], thenDefault: 'require_approval', lockedThen: true,
    note: '触发阈值可配；分档→自决/严格上级/经理+GM 的审批链为铁律，锁定不可改。',
  },
  'risk_gate.change': {
    key: 'risk_gate.change', label: '风控闸门阈值变更审批', kind: 'approval', mandatory: isMandatory('risk_gate.change'),
    when: [], thenOptions: ['require_approval', 'auto_apply'], thenDefault: 'require_approval', lockedThen: false,
    note: '改动作＝auto_apply 则阈值变更跳过审批直接生效（仍留痕）。',
  },
  'sg_rule.change': {
    key: 'sg_rule.change', label: '境外审核规则变更审批', kind: 'approval', mandatory: isMandatory('sg_rule.change'),
    when: [], thenOptions: ['require_approval'], thenDefault: 'require_approval', lockedThen: true,
    note: '境外规则变更须他人审核，铁律锁定。',
  },
  'draft.review': {
    key: 'draft.review', label: '首响/跟进草稿人工审定', kind: 'approval', mandatory: isMandatory('draft.review'),
    when: [], thenOptions: ['require_manual_review'], thenDefault: 'require_manual_review', lockedThen: true,
    note: '草稿 100% 人工审定，合规强制，不可停不可改动作。',
  },
  'inquiry.adjudicate': {
    key: 'inquiry.adjudicate', label: '有效询盘审核改判', kind: 'approval', mandatory: isMandatory('inquiry.adjudicate'),
    when: [], thenOptions: ['require_manual_review', 'skip'], thenDefault: 'require_manual_review', lockedThen: false,
    note: '改 skip＝自动路径不再产生人工复核待办（告警留痕）。',
  },
  'diligence.review': {
    key: 'diligence.review', label: '背调结论复核', kind: 'approval', mandatory: isMandatory('diligence.review'),
    when: [], thenOptions: ['require_manual_review', 'skip'], thenDefault: 'require_manual_review', lockedThen: false,
    note: '改 skip＝不再产生复核待办；触达门与红线属铁律，不受本行控制。',
  },
  'escalation.chain': {
    key: 'escalation.chain', label: '提交上级升级审批', kind: 'approval', mandatory: isMandatory('escalation.chain'),
    when: [], thenOptions: ['escalate', 'skip'], thenDefault: 'escalate', lockedThen: false,
    note: '改 skip＝不受理提交上级，需按本人权限直接下结论。',
  },
  'sea.recycle_confirm': {
    key: 'sea.recycle_confirm', label: '公海回收确认', kind: 'approval', mandatory: isMandatory('sea.recycle_confirm'),
    when: [], thenOptions: ['require_manual_review', 'auto_apply'], thenDefault: 'require_manual_review', lockedThen: false,
    note: '改 auto_apply＝回收扫描直接释放公海、不再产生确认待办（留痕）。',
  },
  'won.confirm': {
    key: 'won.confirm', label: '成交确认（赢单拍定）', kind: 'approval', mandatory: isMandatory('won.confirm'),
    when: [], thenOptions: ['require_approval'], thenDefault: 'require_approval', lockedThen: true,
    note: '赢单兜底确认，铁律不可停；代行由委托行配置。',
  },
  'send.override': {
    key: 'send.override', label: '越归属发件例外审批', kind: 'approval', mandatory: isMandatory('send.override'),
    when: [{ key: 'scope', label: '生效范围', type: 'enum', options: ['customer'], labels: { customer: '按客户' }, fixed: true }],
    thenOptions: ['require_approval'], thenDefault: 'require_approval', lockedThen: true,
    note: '越归属发件门，铁律不可停；按客户范围授权由委托行配置。',
  },
  'quotation.countersign.finance': {
    key: 'quotation.countersign.finance', label: '财务会签', kind: 'countersign', mandatory: isMandatory('quotation.countersign.finance'),
    when: [
      { key: 'signerFunction', label: '会签职能', type: 'enum', options: ['finance'], labels: SIGNER_FUNCTION_LABELS, fixed: true },
      { key: 'applyTo', label: '适用范围', type: 'enum', options: ['all', 'non_standard'], labels: APPLY_TO_LABELS },
    ],
    thenOptions: ['require_countersign'], thenDefault: 'require_countersign', lockedThen: true,
    note: '财务对全部报价必签，铁律；触发条件（applyTo）可配。',
  },
  'quotation.countersign.product': {
    key: 'quotation.countersign.product', label: '产品会签', kind: 'countersign', mandatory: isMandatory('quotation.countersign.product'),
    when: [
      { key: 'signerFunction', label: '会签职能', type: 'enum', options: ['product'], labels: SIGNER_FUNCTION_LABELS, fixed: true },
      { key: 'applyTo', label: '适用范围', type: 'enum', options: ['all', 'non_standard'], labels: APPLY_TO_LABELS },
    ],
    thenOptions: ['require_countersign'], thenDefault: 'require_countersign', lockedThen: true,
    note: '非标产品追加产品会签，职能锁定；applyTo 可配。',
  },
  'compliance.block_manual': {
    key: 'compliance.block_manual', label: '技术法务会签（红线拦截）', kind: 'countersign', mandatory: isMandatory('compliance.block_manual'),
    when: [], thenOptions: ['block'], thenDefault: 'block', lockedThen: true,
    note: '红线命中直接拦截转人工，铁律。',
  },
  'pia.joint_sign': {
    key: 'pia.joint_sign', label: 'PIA 联签（跨境上线门禁）', kind: 'countersign', mandatory: isMandatory('pia.joint_sign'),
    when: [], thenOptions: ['require_joint_sign'], thenDefault: 'require_joint_sign', lockedThen: true,
    note: '跨境上线 PIA 联签，铁律。',
  },
  'sg_rule.countersign': {
    key: 'sg_rule.countersign', label: '境外规则变更会签', kind: 'countersign', mandatory: isMandatory('sg_rule.countersign'),
    when: [], thenOptions: ['require_countersign'], thenDefault: 'require_countersign', lockedThen: true,
    note: '境外规则变更须第三人会签，铁律。',
  },
  'pi.countersign': {
    key: 'pi.countersign', label: 'PI会签', kind: 'countersign', mandatory: isMandatory('pi.countersign'),
    when: [
      { key: 'minAmountUsd', label: '起签金额下限(USD，0=全部)', type: 'number', min: 0, max: 1000000000 },
    ],
    thenOptions: ['require_countersign', 'self_decide', 'skip'], thenDefault: 'require_countersign', lockedThen: false,
    note: 'PI 归属人审核提交后触发财务 / 法务 / 产品 / 总经理四方并行会签（职能集合固定，全部放行整单生效、任一否决整单驳回）。停用本行或将执行动作改为「自决放行 / 跳过该环节」＝跳过会签直接生效（告警留痕）；会签人可在本页登记委托代行。执行位置：M3-07 赢单页「PI修改」及 M3-01 跳转入口，会签人在 M1-04 会签人工作台处置。',
  },
  // —— 0082 补齐 S1-S8 全清单：7 个业界常见内置事项（纯台账，暂不接执行链消费；非强制可停用）——
  'restricted.release.approval': {
    key: 'restricted.release.approval', label: '受限对象例外放行审批', kind: 'approval', mandatory: isMandatory('restricted.release.approval'),
    when: [], thenOptions: ['require_approval'], thenDefault: 'require_approval', lockedThen: true,
    note: '纯台账：背调/税则命中红线冻结后业务坚持开发时的放行审批定义（申请人与审批人分离），执行暂按红线硬拦。',
  },
  'price.term.countersign': {
    key: 'price.term.countersign', label: '汇率与贸易条款变更会签', kind: 'countersign', mandatory: isMandatory('price.term.countersign'),
    when: [], thenOptions: ['require_countersign'], thenDefault: 'require_countersign', lockedThen: true,
    note: '纯台账：报价含汇率敞口或变更 Incoterm 时的财务/单证/业务并行会签定义（暂不接执行）。',
  },
  'quote.extend.approval': {
    key: 'quote.extend.approval', label: '报价延期与退款折让特批', kind: 'approval', mandatory: isMandatory('quote.extend.approval'),
    when: [], thenOptions: ['require_approval'], thenDefault: 'require_approval', lockedThen: true,
    note: '纯台账：已批准报价延长有效期/改价/退款折让时重走审批链的定义（历史版本不覆盖，暂不接执行）。',
  },
  'sample.cost.approval': {
    key: 'sample.cost.approval', label: '样品费用与运费审批', kind: 'approval', mandatory: isMandatory('sample.cost.approval'),
    when: [], thenOptions: ['require_approval'], thenDefault: 'require_approval', lockedThen: true,
    note: '纯台账：寄样后样品货值/运费超门槛的分档审批定义（暂不接执行）。',
  },
  'sample.fail.review': {
    key: 'sample.fail.review', label: '样品失败回退重报价确认', kind: 'approval', mandatory: isMandatory('sample.fail.review'),
    when: [], thenOptions: ['require_manual_review'], thenDefault: 'require_manual_review', lockedThen: true,
    note: '纯台账：S7→S6 样品实测失败退回重报价的人工确认定义（不删历史，暂不接执行）。',
  },
  'contract.countersign': {
    key: 'contract.countersign', label: '销售合同与框架协议会签', kind: 'countersign', mandatory: isMandatory('contract.countersign'),
    when: [], thenOptions: ['require_countersign'], thenDefault: 'require_countersign', lockedThen: true,
    note: '0083 起台账已并入 M6-09「PI/合同会签」行（原行软删除留库，键值保留兼容）；原口径：PI/PO 之外的销售合同/框架协议业务+法务+财务+总经理并行会签（纯台账，暂不接执行）。',
  },
  'credit.grant.approval': {
    key: 'credit.grant.approval', label: '客户信用额度与授信审批', kind: 'approval', mandatory: isMandatory('credit.grant.approval'),
    when: [], thenOptions: ['require_approval'], thenDefault: 'require_approval', lockedThen: true,
    note: '纯台账：账期/赊销信用额度核定（财务+总经理，三方分离）定义（赢单移交 ERP 履约前置，暂不接执行）。',
  },
};

export function enforcerSpecOf(key: unknown): EnforcerSpec | null {
  return key != null ? (ENFORCER_SPECS[key as EnforcerKey] ?? null) : null;
}

/** 结构化定义（0072 起 rules 的权威形状）。 */
export interface EnforcerDefinition {
  when: Record<string, unknown>;
  then: GateAction;
}

/**
 * 校验并规整某执行点的结构化定义。接受两种入参形状：
 *  · 新形状 { when, then }；
 *  · 0071 旧扁平形状（quotation.tier 直接是档位参数对象、countersign 直接是 {signerFunction,applyTo}、其余 null）——按 when 兼容处理，then 回退缺省。
 * then 锁定的执行点强制取 thenDefault（页面/接口不得改动作）。
 */
export function normalizeEnforcerDefinition(key: string | null | undefined, raw: unknown): { ok: true; value: EnforcerDefinition } | { ok: false; message: string } {
  const spec = enforcerSpecOf(key);
  if (!spec) return { ok: false, message: key ? `未知执行点「${key}」` : '该事项未绑定执行点，无法定义触发条件与执行动作' };

  // 拆 when / then（兼容旧扁平）
  let when: unknown = null;
  let then: unknown = undefined;
  const obj = raw != null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (obj && ('when' in obj || 'then' in obj)) {
    when = obj.when ?? null;
    then = obj.then;
  } else {
    when = raw; // 旧扁平：整包视作 when
  }

  // —— when 校验（按 enforcer 分发）——
  let normalizedWhen: Record<string, unknown>;
  if (key === 'quotation.tier') {
    const r = normalizeQuotTierRules(when);
    if (!r.ok) return r;
    normalizedWhen = { ...r.value };
  } else if (key === 'quotation.countersign.finance' || key === 'quotation.countersign.product') {
    const fixed = key === 'quotation.countersign.finance' ? 'finance' : 'product';
    const merged = when == null ? {} : { ...(when as Record<string, unknown>) };
    if ((merged as { signerFunction?: unknown }).signerFunction != null && (merged as { signerFunction?: unknown }).signerFunction !== fixed) {
      return { ok: false, message: `本行会签职能固定为 ${fixed}` };
    }
    (merged as Record<string, unknown>).signerFunction = fixed;
    const r = normalizeCountersignRules(merged);
    if (!r.ok) return r;
    normalizedWhen = { ...r.value };
  } else if (key === 'send.override') {
    // 触发范围固定 customer（委托行按客户授权），when 只接受空或 {scope:'customer'}
    if (when != null && typeof when === 'object' && Object.keys(when as object).length > 0) {
      const w = when as Record<string, unknown>;
      if (Object.keys(w).some((k) => k !== 'scope') || (w.scope != null && w.scope !== 'customer')) {
        return { ok: false, message: '越归属发件例外的触发范围固定为按客户（scope=customer）' };
      }
    }
    normalizedWhen = { scope: 'customer' };
  } else if (key === 'pi.countersign') {
    const r = normalizePiCountersignWhen(when);
    if (!r.ok) return r;
    normalizedWhen = { ...r.value };
  } else {
    // 无触发参数的执行点：when 必须为空
    if (when != null && typeof when === 'object' && Object.keys(when as object).length > 0) {
      return { ok: false, message: `执行点「${spec.label}」无触发参数可配` };
    }
    normalizedWhen = {};
  }

  // —— then 校验（锁定的强制缺省；非锁定的须在 thenOptions 内）——
  let thenValue: GateAction;
  if (spec.lockedThen) {
    if (then != null && then !== spec.thenDefault) {
      return { ok: false, message: `「${spec.label}」的执行动作为合规锁定项，只能为${thenLabel(spec.thenDefault)}` };
    }
    thenValue = spec.thenDefault;
  } else if (then == null) {
    thenValue = spec.thenDefault;
  } else if (!isGateAction(then) || !spec.thenOptions.includes(then)) {
    return { ok: false, message: `执行动作需为：${spec.thenOptions.map(thenLabel).join(' / ')}` };
  } else {
    thenValue = then;
  }

  return { ok: true, value: { when: normalizedWhen, then: thenValue } };
}

/** 把规整后的定义序列化回 rules（写库用）。 */
export function toRulesJson(def: EnforcerDefinition): Record<string, unknown> {
  return { when: def.when, then: def.then };
}

/** 从库里的 rules 读出规整定义（读侧用，非法/缺省回 thenDefault；无执行点返回 null）。 */
export function readEnforcerDefinition(key: string | null | undefined, rules: unknown): EnforcerDefinition | null {
  const r = normalizeEnforcerDefinition(key, rules);
  return r.ok ? r.value : null;
}

function thenLabel(a: GateAction): string {
  return GATE_ACTION_LABELS_CN[a] ?? a;
}

/** 动作中文（供 400 文案；前端另有 labels.ts 映射渲染列/表单）。 */
export const GATE_ACTION_LABELS_CN: Record<GateAction, string> = {
  self_decide: '自决放行',
  require_approval: '需审批',
  require_countersign: '需会签',
  require_joint_sign: '需联签',
  require_manual_review: '需人工复核',
  escalate: '升级上级',
  block: '直接拦截',
  auto_apply: '直接生效',
  skip: '跳过该环节',
};

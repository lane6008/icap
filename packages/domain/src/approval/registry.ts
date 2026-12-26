// M6-09 唯一定义入口的执行关联注册表（迁移 0071 配套，纯逻辑、可 100% 单测）。
// 口径（用户 2026-12-21 定）：M6-09 是审批规则与委托事项的唯一权威定义源，业务执行必从这里读取——
//   · 执行点按 enforcer_key 实时取 approval_item 行的 enabled / rules / 生效委托行；
//   · 阈值可配 + 铁律锁死：rules 只承载可配参数（本文件按 enforcer 分发校验），审批人合法性
//     纪律（非自决禁自确认、严格上级、三方分离、PIA）恒定在各自 domain 模块，不受台账控制；
//   · 停用=跳过+告警留痕：非强制行 enabled=false 时执行点 gateAction 判 'skip'（须出告警入审计），
//     强制行 mandatory=true 由 DB chk_ai_mandatory 锁死，本层再兜一道（isStopAllowed 拒绝）。
// 本模块同时是委托行的执行侧解析器：activeDelegateeIds / delegationMatches 供发送门、
//   工作台待办、审批链受托人展开等消费点复用（业务域禁裸时间常量：now 一律调用方传入）。
import { DEFAULT_QUOT_TIER_RULES, type QuotTierRules } from '../quotation/approval.js';

/** 内置行执行点关联键值域（23 个：0071 回填 15 个 + 0073 pi.countersign + 0082 补齐 S1-S8 全清单 7 个纯台账项；扩展须三处同步：DB 回填、此处、前端说明）。 */
export const ENFORCER_KEYS = [
  'quotation.tier',
  'risk_gate.change',
  'sg_rule.change',
  'draft.review',
  'inquiry.adjudicate',
  'diligence.review',
  'escalation.chain',
  'sea.recycle_confirm',
  'won.confirm',
  'send.override',
  'quotation.countersign.finance',
  'quotation.countersign.product',
  'compliance.block_manual',
  'pia.joint_sign',
  'sg_rule.countersign',
  'pi.countersign',
  // —— 0082 补齐 S1-S8 全清单（纯台账定义，暂不接执行点消费）——
  'restricted.release.approval',
  'price.term.countersign',
  'quote.extend.approval',
  'sample.cost.approval',
  'sample.fail.review',
  'contract.countersign',
  'credit.grant.approval',
] as const;
export type EnforcerKey = (typeof ENFORCER_KEYS)[number];

export function isEnforcerKey(v: unknown): v is EnforcerKey {
  return typeof v === 'string' && (ENFORCER_KEYS as readonly string[]).includes(v);
}

/** 合规强制行（不可停用，与 0071 回填的 mandatory=true 同集合；双保险：DB chk_ai_mandatory + 服务层）。 */
export const MANDATORY_ENFORCER_KEYS = [
  'draft.review',
  'won.confirm',
  'send.override',
  'sg_rule.change',
  'sg_rule.countersign',
  'quotation.countersign.finance',
  'quotation.countersign.product',
  'compliance.block_manual',
  'pia.joint_sign',
] as const satisfies readonly EnforcerKey[];

/** 台账行 → 执行点动作：启用（或手工行）照常执行；非强制内置行停用＝跳过并告警留痕。 */
export function gateAction(row: { enabled?: boolean | null; mandatory?: boolean | null }): 'enforce' | 'skip' {
  if (row.enabled !== false) return 'enforce';
  // 强制行理论上不可能停（DB CHECK 拦截）；万一经属主通道直改，执行侧仍按强制对待并留告警
  return row.mandatory === true ? 'enforce' : 'skip';
}

/** 是否允许把该行置为停用（服务层先行校验，给出中文 400；DB CHECK 兜底）。 */
export function isStopAllowed(row: { mandatory?: boolean | null; enforcerKey?: string | null }): { ok: boolean; message?: string } {
  if (row.mandatory === true) {
    return { ok: false, message: '该行为合规强制项（不可停用），如需调整口径请修改说明或委托受托人' };
  }
  return { ok: true };
}

// —— rules 值域（按 enforcer 分发；未列出的 enforcer 不接受 rules，保持 NULL 用代码默认）——
export const RULES_ACCEPTING_ENFORCERS = ['quotation.tier', 'quotation.countersign.finance', 'quotation.countersign.product'] as const satisfies readonly EnforcerKey[];

/** 付款风险值域（对齐 diligence payment_risk）。 */
const PAYMENT_RISKS = ['low', 'low_medium', 'medium', 'high', 'extreme'] as const;

export interface CountersignRules {
  signerFunction: 'finance' | 'product';
  applyTo: 'all' | 'non_standard';
}

/** quotation.tier 参数校验：全部字段可缺省（缺省=代码默认），拒绝未知键（防手滑写错键名静默失效）。 */
export function normalizeQuotTierRules(raw: unknown): { ok: true; value: QuotTierRules } | { ok: false; message: string } {
  if (raw == null) return { ok: true, value: { ...DEFAULT_QUOT_TIER_RULES } };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'rules 需为 JSON 对象' };
  const o = raw as Record<string, unknown>;
  const known = ['discountSelfMax', 'discountSupervisorMax', 'amountGmMinUsd', 'highRiskPayments', 'taxInclusiveUplift'];
  const unknown = Object.keys(o).filter((k) => !known.includes(k));
  if (unknown.length > 0) return { ok: false, message: `rules 含未知参数：${unknown.join('、')}（可用：${known.join('、')}）` };

  const num = (key: string, min: number, max: number): { ok: true; value?: number } | { ok: false; message: string } => {
    if (o[key] == null || o[key] === '') return { ok: true };
    const n = Number(o[key]);
    if (!Number.isFinite(n) || n < min || n > max) return { ok: false, message: `${key} 需在 ${min}~${max} 之间的数字` };
    return { ok: true, value: n };
  };
  const self = num('discountSelfMax', 0, 1);
  if (!self.ok) return self;
  const sup = num('discountSupervisorMax', 0, 1);
  if (!sup.ok) return sup;
  // eslint-disable-next-line icap/no-raw-time-constants -- 1000 为 amountGmMinUsd 下限（USD 金额，非时间单位）
  const amount = num('amountGmMinUsd', 1000, 100000000);
  if (!amount.ok) return amount;
  const dSelf = self.value ?? DEFAULT_QUOT_TIER_RULES.discountSelfMax;
  const dSup = sup.value ?? DEFAULT_QUOT_TIER_RULES.discountSupervisorMax;
  if (dSelf >= dSup) return { ok: false, message: `discountSelfMax（${dSelf}）必须小于 discountSupervisorMax（${dSup}）` };

  if (o.highRiskPayments != null) {
    if (!Array.isArray(o.highRiskPayments) || o.highRiskPayments.length === 0) return { ok: false, message: 'highRiskPayments 需为非空数组（付款风险值列表）' };
    const bad = o.highRiskPayments.filter((v) => typeof v !== 'string' || !(PAYMENT_RISKS as readonly string[]).includes(v));
    if (bad.length > 0) return { ok: false, message: `highRiskPayments 含非法值：${String(bad.join('、'))}（可用：${PAYMENT_RISKS.join('、')}）` };
  }
  if (o.taxInclusiveUplift != null && typeof o.taxInclusiveUplift !== 'boolean') return { ok: false, message: 'taxInclusiveUplift 需为 true/false' };

  return {
    ok: true,
    value: {
      discountSelfMax: dSelf,
      discountSupervisorMax: dSup,
      amountGmMinUsd: amount.value ?? DEFAULT_QUOT_TIER_RULES.amountGmMinUsd,
      highRiskPayments: (o.highRiskPayments as string[] | undefined) ?? [...DEFAULT_QUOT_TIER_RULES.highRiskPayments],
      taxInclusiveUplift: (o.taxInclusiveUplift as boolean | undefined) ?? DEFAULT_QUOT_TIER_RULES.taxInclusiveUplift,
    },
  };
}

/** 会签职能参数校验（quotation.countersign.*）。 */
export function normalizeCountersignRules(raw: unknown): { ok: true; value: CountersignRules } | { ok: false; message: string } {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'rules 需为 JSON 对象（signerFunction / applyTo）' };
  const o = raw as Record<string, unknown>;
  const unknown = Object.keys(o).filter((k) => k !== 'signerFunction' && k !== 'applyTo');
  if (unknown.length > 0) return { ok: false, message: `rules 含未知参数：${unknown.join('、')}` };
  if (o.signerFunction !== 'finance' && o.signerFunction !== 'product') return { ok: false, message: 'signerFunction 需为 finance 或 product' };
  if (o.applyTo !== 'all' && o.applyTo !== 'non_standard') return { ok: false, message: 'applyTo 需为 all 或 non_standard' };
  return { ok: true, value: { signerFunction: o.signerFunction, applyTo: o.applyTo } };
}

/** 按执行点校验并规整 rules（写入口统一走这里；返回规整后的可落库对象）。 */
export function normalizeEnforcerRules(enforcerKey: string | null | undefined, raw: unknown): { ok: true; value: Record<string, unknown> | null } | { ok: false; message: string } {
  if (raw == null) return { ok: true, value: null };
  if (enforcerKey == null) return { ok: false, message: '手工登记的事项没有执行点关联键，不支持配置参数（rules 需留空）' };
  if (enforcerKey === 'quotation.tier') {
    const r = normalizeQuotTierRules(raw);
    return r.ok ? { ok: true, value: { ...r.value } } : r;
  }
  if (enforcerKey === 'quotation.countersign.finance' || enforcerKey === 'quotation.countersign.product') {
    const r = normalizeCountersignRules(raw);
    return r.ok ? { ok: true, value: { ...r.value } } : r;
  }
  return { ok: false, message: `执行点「${enforcerKey}」当前无可配参数（rules 需留空，用代码默认口径）` };
}

// —— 委托行执行侧解析 ——

/** 生效委托行的最小形状（各消费点从 SQL 取到的行；snake/camel 由调用方映射后传入）。 */
export interface DelegationLike {
  delegatorId: number;
  delegateeId: number;
  refType?: string | null;
  refId?: number | null;
  untilAt?: Date | string | null;
}

/**
 * 委托行是否命中给定业务上下文：
 * · 有效期：untilAt 非空且不晚于 now 视为过期（与 delegationState 同口径）；
 * · 范围：refType 为空＝对委托人该事项全局生效；'customer'＝仅命中 refId 对应客户。
 */
export function delegationMatches(row: DelegationLike, ctx: { now: Date; customerId?: number | null }): boolean {
  if (row.untilAt != null && new Date(row.untilAt).getTime() <= ctx.now.getTime()) return false;
  if (row.refType == null) return true;
  if (row.refType === 'customer') return ctx.customerId != null && Number(ctx.customerId) === Number(row.refId);
  return false; // 未知范围类型不匹配（宁拦勿放）
}

/** 从委托行集合解析某人的生效受托人（去重；已过范围/有效期校验的输入由调用方保证 enabled）。 */
export function activeDelegateeIds(rows: DelegationLike[], delegatorId: number, ctx: { now: Date; customerId?: number | null }): number[] {
  const ids = rows.filter((r) => r.delegatorId === delegatorId && delegationMatches(r, ctx)).map((r) => Number(r.delegateeId));
  return [...new Set(ids)];
}

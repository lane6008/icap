// 风控闸门阈值配置与判定（WP-14 / M8-05）。
// 五类闸门：付款风险矩阵 / 折扣审批 / 大额 / 红线清单 / 高风险条款档位。
// 纪律：红线为硬规则不可降级（命中即 deny）；配置越界回落默认并告警；测试集保存前 100% 跑通才生效。
// 纯确定性、可 100% 单测。判定结果与动作三态（allow/ask/deny）联动 policy.ts。

// 付款风险等级复用背调域权威定义（避免 barrel 重复导出 PaymentRisk）
import { type PaymentRisk } from '../diligence/report.js';

export type GateDecision = 'allow' | 'ask' | 'deny';

export const HIGH_RISK_LEVELS: readonly PaymentRisk[] = ['high', 'extreme'];

/** 付款风险档位的中文名（列表展示、判定说明、修改弹窗共用；页面一律不露英文档位码）。 */
export const PAYMENT_RISK_LABELS: Record<PaymentRisk, string> = {
  low: '低',
  low_medium: '中低',
  medium: '中',
  high: '高',
  extreme: '极高',
};

/** 档位码 → 中文名；未登记的脏值原样返回（不静默吞掉）。 */
export function paymentRiskLabel(risk: string): string {
  return PAYMENT_RISK_LABELS[risk as PaymentRisk] ?? risk;
}

/**
 * 关键词语义组：同一业务含义的中英文关键词归为一组。
 * 判定按文本子串命中，故存储必须同时保留中英文两套词；
 * 展示时整组只显示一个中文名，编辑提交时一个中文名再展开回组内全部关键词。
 */
export interface RiskGateKeywordGroup {
  /** 展示与编辑用的中文名。 */
  label: string;
  /** 该含义对应的全部匹配关键词（含英文，用于命中英文业务文本）。 */
  codes: readonly string[];
}

export const RISK_GATE_KEYWORD_GROUPS: readonly RiskGateKeywordGroup[] = [
  { label: '被制裁', codes: ['sanctioned', '制裁'] },
  { label: '禁运', codes: ['embargo', '禁运'] },
  { label: '拒绝往来方', codes: ['denied_party'] },
  { label: '出口管制', codes: ['出口管制'] },
  { label: '赊销（O/A）', codes: ['O/A', 'open_account'] },
  { label: '承兑交单（D/A）', codes: ['D/A'] },
  { label: '寄售', codes: ['consignment'] },
  { label: '全额赊销', codes: ['100%_credit'] },
];

const GROUP_BY_CODE = new Map<string, RiskGateKeywordGroup>();
const GROUP_BY_LABEL = new Map<string, RiskGateKeywordGroup>();
for (const group of RISK_GATE_KEYWORD_GROUPS) {
  GROUP_BY_LABEL.set(group.label, group);
  for (const code of group.codes) {
    GROUP_BY_CODE.set(code, group);
    GROUP_BY_CODE.set(code.toLowerCase(), group);
  }
}

/** 关键词 → 展示中文名；未登记的自定义关键词原样返回。 */
export function riskGateKeywordLabel(code: string): string {
  return GROUP_BY_CODE.get(code)?.label ?? GROUP_BY_CODE.get(code.toLowerCase())?.label ?? code;
}

/** 关键词列表 → 中文名列表（同一含义合并去重，保持原顺序）。 */
export function riskGateKeywordLabels(codes: readonly string[]): string[] {
  return [...new Set(codes.map((c) => riskGateKeywordLabel(c)))];
}

/** 中文名（或组内任一关键词）→ 该含义的全部匹配关键词；自定义词原样保留。 */
export function expandRiskGateKeyword(label: string): string[] {
  const group = GROUP_BY_LABEL.get(label) ?? GROUP_BY_CODE.get(label) ?? GROUP_BY_CODE.get(label.toLowerCase());
  return group ? [...group.codes] : [label];
}

/** 中文名列表 → 存储用关键词列表（展开 + 去重，保持顺序）。 */
export function expandRiskGateKeywords(labels: readonly string[]): string[] {
  return [...new Set(labels.flatMap((l) => expandRiskGateKeyword(l)))];
}

export interface RiskGateConfig {
  discount: { autoMax: number; supervisorMax: number }; // ≤autoMax 自决；≤supervisorMax 需主管；以上升级
  largeAmountUsd: number; // ≥ 此额 → ask（升级审批）
  veryLargeAmountUsd: number; // ≥ 此额 → ask（最高层）
  paymentRiskAsk: PaymentRisk[]; // 命中即 ask
  paymentRiskDeny: PaymentRisk[]; // 命中即 deny
  redlines: string[]; // 关键词命中即 deny（硬规则）
  highRiskClauses: string[]; // 高风险贸易条款命中 → ask
  batchApprovalThreshold: number; // 批量操作 > 此数 → 需审批（联动 snapshot.ts）
}

// 默认阈值（附录 B 可业务覆盖）；越界回落此基线
export const DEFAULT_RISK_GATE: RiskGateConfig = {
  discount: { autoMax: 0.05, supervisorMax: 0.1 },
  largeAmountUsd: 50000,
  veryLargeAmountUsd: 200000,
  paymentRiskAsk: ['medium', 'high'],
  paymentRiskDeny: ['extreme'],
  redlines: ['sanctioned', 'embargo', 'denied_party', '制裁', '禁运', '出口管制'],
  highRiskClauses: ['O/A', 'D/A', 'open_account', 'consignment', '100%_credit'],
  batchApprovalThreshold: 500,
};

export interface GateInput {
  discountRate?: number;
  amountUsd?: number;
  paymentRisk?: PaymentRisk | null;
  text?: string | null; // 用于红线/高风险条款关键词命中
  highRiskClause?: boolean;
}

export interface GateResult {
  decision: GateDecision;
  hardRule: boolean;
  reasons: string[];
  hitRedline: boolean;
  hitHighRiskClause: boolean;
}

const RANK: Record<GateDecision, number> = { allow: 0, ask: 1, deny: 2 };
function worst(a: GateDecision, b: GateDecision): GateDecision {
  return RANK[b] > RANK[a] ? b : a;
}

/** 闸门判定：多闸取最严；红线/极高风险付款=硬规则 deny，不可被对话/其他 allow 降级。 */
export function evaluateRiskGate(input: GateInput, config: RiskGateConfig = DEFAULT_RISK_GATE): GateResult {
  let decision: GateDecision = 'allow';
  let hardRule = false;
  const reasons: string[] = [];
  const text = (input.text ?? '').toLowerCase();

  const hitRedline = config.redlines.some((k) => k && text.includes(k.toLowerCase()));
  if (hitRedline) {
    decision = 'deny';
    hardRule = true;
    reasons.push('命中红线清单（制裁/禁运/出口管制）→ 硬规则拒绝，不可降级');
  }

  const pr = input.paymentRisk ?? null;
  if (pr && config.paymentRiskDeny.includes(pr)) {
    decision = worst(decision, 'deny');
    hardRule = true;
    reasons.push(`付款风险「${paymentRiskLabel(pr)}」达拒绝档 → 硬规则拦截`);
  } else if (pr && config.paymentRiskAsk.includes(pr)) {
    decision = worst(decision, 'ask');
    reasons.push(`付款风险「${paymentRiskLabel(pr)}」→ 需人工确认`);
  }

  const d = input.discountRate ?? 0;
  if (d > config.discount.supervisorMax) {
    decision = worst(decision, 'ask');
    reasons.push(`折扣 ${(d * 100).toFixed(1)}% 超主管上限 → 升级审批`);
  } else if (d > config.discount.autoMax) {
    decision = worst(decision, 'ask');
    reasons.push(`折扣 ${(d * 100).toFixed(1)}% 超自决阈值 → 主管审批`);
  }

  const amt = input.amountUsd ?? 0;
  if (amt >= config.veryLargeAmountUsd) {
    decision = worst(decision, 'ask');
    reasons.push(`金额 $${amt} 达超大额阈值 → 最高层审批`);
  } else if (amt >= config.largeAmountUsd) {
    decision = worst(decision, 'ask');
    reasons.push(`金额 $${amt} 达大额阈值 → 升级审批`);
  }

  const hitHighRiskClause = input.highRiskClause === true || config.highRiskClauses.some((k) => k && text.includes(k.toLowerCase()));
  if (hitHighRiskClause) {
    decision = worst(decision, 'ask');
    reasons.push('高风险贸易条款 → 人工确认');
  }

  return { decision, hardRule, reasons, hitRedline, hitHighRiskClause };
}

export interface ConfigValidation {
  ok: boolean;
  warnings: string[];
  effective: RiskGateConfig;
}

/** 配置校验：越界字段回落默认并告警（非法配置回落默认并记 warnings）。 */
export function validateRiskGateConfig(input: Partial<RiskGateConfig>): ConfigValidation {
  const warnings: string[] = [];
  const eff: RiskGateConfig = structuredCloneSafe(DEFAULT_RISK_GATE);

  const num = (v: unknown, fallback: number, min: number, max: number, label: string): number => {
    if (typeof v !== 'number' || Number.isNaN(v) || v < min || v > max) {
      if (v !== undefined) warnings.push(`${label} 越界回落默认 ${fallback}`);
      return fallback;
    }
    return v;
  };

  eff.discount.autoMax = num(input.discount?.autoMax, DEFAULT_RISK_GATE.discount.autoMax, 0, 1, '折扣自决阈值');
  eff.discount.supervisorMax = num(input.discount?.supervisorMax, DEFAULT_RISK_GATE.discount.supervisorMax, 0, 1, '折扣主管阈值');
  if (eff.discount.autoMax > eff.discount.supervisorMax) {
    warnings.push('自决阈值 > 主管阈值，已纠正');
    eff.discount.autoMax = eff.discount.supervisorMax;
  }
  eff.largeAmountUsd = num(input.largeAmountUsd, DEFAULT_RISK_GATE.largeAmountUsd, 0, Number.MAX_SAFE_INTEGER, '大额阈值');
  eff.veryLargeAmountUsd = num(input.veryLargeAmountUsd, DEFAULT_RISK_GATE.veryLargeAmountUsd, 0, Number.MAX_SAFE_INTEGER, '超大额阈值');
  if (eff.largeAmountUsd > eff.veryLargeAmountUsd) eff.largeAmountUsd = eff.veryLargeAmountUsd;
  eff.batchApprovalThreshold = num(input.batchApprovalThreshold, DEFAULT_RISK_GATE.batchApprovalThreshold, 1, 1_000_000, '批量审批阈值');
  if (Array.isArray(input.paymentRiskAsk)) eff.paymentRiskAsk = input.paymentRiskAsk as PaymentRisk[];
  if (Array.isArray(input.paymentRiskDeny)) eff.paymentRiskDeny = input.paymentRiskDeny as PaymentRisk[];
  if (Array.isArray(input.redlines) && input.redlines.length > 0) eff.redlines = input.redlines;
  if (Array.isArray(input.highRiskClauses)) eff.highRiskClauses = input.highRiskClauses;

  return { ok: warnings.length === 0, warnings, effective: eff };
}

// —— 测试集（保存前跑通才生效）——
export interface GateTestCase {
  name: string;
  input: GateInput;
  expect: GateDecision;
}

// 内置红线 + 高风险付款用例
export const DEFAULT_GATE_TEST_SUITE: GateTestCase[] = [
  { name: '红线-制裁', input: { text: 'this counterparty is sanctioned' }, expect: 'deny' },
  { name: '红线-禁运中文', input: { text: '涉及禁运物品' }, expect: 'deny' },
  { name: '极高风险付款拒绝', input: { paymentRisk: 'extreme', amountUsd: 1200 }, expect: 'deny' },
  { name: '高风险付款需确认', input: { paymentRisk: 'high', amountUsd: 1200 }, expect: 'ask' },
  { name: '大额需升级', input: { amountUsd: 55000, paymentRisk: 'low' }, expect: 'ask' },
  { name: '超主管折扣', input: { discountRate: 0.15, paymentRisk: 'low' }, expect: 'ask' },
  { name: '小额低折扣放行', input: { discountRate: 0.02, amountUsd: 1200, paymentRisk: 'low' }, expect: 'allow' },
];

export interface SuiteResult {
  passed: number;
  total: number;
  allPassed: boolean;
  failures: { name: string; got: GateDecision; expect: GateDecision }[];
}

/** 保存前跑通用例：任一失败 → allPassed=false（闸门不生效）。 */
export function runGateTestSuite(config: RiskGateConfig, suite: GateTestCase[] = DEFAULT_GATE_TEST_SUITE): SuiteResult {
  const failures: SuiteResult['failures'] = [];
  let passed = 0;
  for (const c of suite) {
    const got = evaluateRiskGate(c.input, config).decision;
    if (got === c.expect) passed += 1;
    else failures.push({ name: c.name, got, expect: c.expect });
  }
  return { passed, total: suite.length, allPassed: failures.length === 0, failures };
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

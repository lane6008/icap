// 风控闸门「项目清单」（M8-05 列表 + 操作）：把 RiskGateConfig 拆成可逐项展示、逐项修改的条目。
// 纯确定性：读值 / 展示格式化 / 写入校验 / 生成配置补丁；不触库、不依赖运行时环境。
// 纪律：单项修改只产出完整配置补丁，落库前仍由 validateRiskGateConfig + runGateTestSuite 把关。
import { type PaymentRisk } from '../diligence/report.js';
import {
  expandRiskGateKeywords,
  paymentRiskLabel,
  riskGateKeywordLabels,
  type RiskGateConfig,
} from './riskgate.js';

export type RiskGateValueType = 'percent' | 'usd' | 'count' | 'levels' | 'keywords';

export interface RiskGateItemDef {
  /** 配置项键（点路径，如 discount.autoMax）；同时作为列表行主键。 */
  key: string;
  label: string;
  valueType: RiskGateValueType;
  /** 硬规则：命中即拒绝、不可被降级（仅用于展示标注，判定在 riskgate.ts）。 */
  hardRule: boolean;
  /** 修改弹窗内的填写约束（一句短句）。 */
  hint: string;
}

/** 付款风险可选档位（与背调域权威定义一致）。 */
export const PAYMENT_RISK_LEVELS: readonly PaymentRisk[] = ['low', 'low_medium', 'medium', 'high', 'extreme'];

export const RISK_GATE_ITEMS: readonly RiskGateItemDef[] = [
  { key: 'discount.autoMax', label: '折扣 · 自决上限', valueType: 'percent', hardRule: false, hint: '0–1 的小数（0.05 = 5%）；不得高于主管上限' },
  { key: 'discount.supervisorMax', label: '折扣 · 主管上限', valueType: 'percent', hardRule: false, hint: '0–1 的小数；超过即升级审批' },
  { key: 'largeAmountUsd', label: '大额阈值', valueType: 'usd', hardRule: false, hint: '美元金额；达到即升级审批' },
  { key: 'veryLargeAmountUsd', label: '超大额阈值', valueType: 'usd', hardRule: false, hint: '美元金额；达到即最高层审批' },
  { key: 'paymentRiskAsk', label: '付款风险 · 需确认档', valueType: 'levels', hardRule: false, hint: '命中即需人工确认' },
  { key: 'paymentRiskDeny', label: '付款风险 · 拒绝档', valueType: 'levels', hardRule: true, hint: '命中直接拒绝，不可降级' },
  { key: 'redlines', label: '红线关键词', valueType: 'keywords', hardRule: true, hint: '填中文名称（如 被制裁、禁运、出口管制），逗号或换行分隔，至少 1 项；命中直接拒绝' },
  { key: 'highRiskClauses', label: '高风险贸易条款', valueType: 'keywords', hardRule: false, hint: '填中文名称（如 赊销（O/A）、寄售），逗号或换行分隔，至少 1 项；命中需人工确认' },
  { key: 'batchApprovalThreshold', label: '批量操作审批阈值', valueType: 'count', hardRule: false, hint: '条数；超过即需审批' },
];

export function findRiskGateItem(key: string): RiskGateItemDef | undefined {
  return RISK_GATE_ITEMS.find((i) => i.key === key);
}

export type RiskGateItemValue = number | string[];

/** 取某项当前值（数组项返回副本，避免调用方就地改到配置）。 */
export function readRiskGateItemValue(config: RiskGateConfig, key: string): RiskGateItemValue {
  switch (key) {
    case 'discount.autoMax':
      return config.discount.autoMax;
    case 'discount.supervisorMax':
      return config.discount.supervisorMax;
    case 'largeAmountUsd':
      return config.largeAmountUsd;
    case 'veryLargeAmountUsd':
      return config.veryLargeAmountUsd;
    case 'paymentRiskAsk':
      return [...config.paymentRiskAsk];
    case 'paymentRiskDeny':
      return [...config.paymentRiskDeny];
    case 'redlines':
      return [...config.redlines];
    case 'highRiskClauses':
      return [...config.highRiskClauses];
    case 'batchApprovalThreshold':
      return config.batchApprovalThreshold;
    default:
      throw new Error(`未知闸门项目 ${key}`);
  }
}

function trimNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  return String(Number(n.toFixed(2)));
}

/** 展示用格式化：百分比 / 美元 / 条数 / 档位（中文名）/ 关键词（中文名）。 */
export function formatRiskGateValue(def: RiskGateItemDef, value: RiskGateItemValue): string {
  if (def.valueType === 'percent') return `${trimNumber(Number(value) * 100)}%`;
  if (def.valueType === 'usd') return `$${Math.round(Number(value)).toLocaleString('en-US')}`;
  if (def.valueType === 'count') return `${Math.round(Number(value))} 条`;
  const arr = Array.isArray(value) ? value.map(String) : [];
  if (def.valueType === 'levels') return arr.map(paymentRiskLabel).join(' / ');
  return riskGateKeywordLabels(arr).join('、');
}

/** 展示/编辑用的中文名列表（弹窗初值；提交后由 coerceRiskGateValue 归一回存储码）。 */
export function toRiskGateLabels(def: RiskGateItemDef, value: RiskGateItemValue): string[] {
  const arr = Array.isArray(value) ? value.map(String) : [];
  if (def.valueType === 'levels') return arr.map(paymentRiskLabel);
  if (def.valueType === 'keywords') return riskGateKeywordLabels(arr);
  return arr;
}

/**
 * 修改弹窗初值：数值项给原值（数字），档位 / 关键词项给中文名。
 * 提交后由 coerceRiskGateValue 归一回存储码，页面全程不露英文码。
 */
export function toRiskGateEditValue(def: RiskGateItemDef, value: RiskGateItemValue): RiskGateItemValue {
  if (def.valueType === 'levels' || def.valueType === 'keywords') return toRiskGateLabels(def, value);
  return value;
}

/** 档位型项目的下拉候选（值＝存储码，文本＝中文名；页面不露英文档位码）。 */
export function riskGateLevelOptions(): Array<{ value: string; label: string }> {
  return PAYMENT_RISK_LEVELS.map((code) => ({ value: code, label: paymentRiskLabel(code) }));
}

const LEVEL_CODE_BY_LABEL = new Map<string, PaymentRisk>(PAYMENT_RISK_LEVELS.map((code) => [paymentRiskLabel(code), code]));

export type CoerceResult = { ok: true; value: RiskGateItemValue } | { ok: false; message: string };

/** 写入校验：按项目类型把提交值收敛为合法值（越界/非法直接拒，不静默回落）。 */
export function coerceRiskGateValue(def: RiskGateItemDef, raw: unknown): CoerceResult {
  if (def.valueType === 'percent' || def.valueType === 'usd' || def.valueType === 'count') {
    const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
    if (!Number.isFinite(n)) return { ok: false, message: `${def.label}必须是数字` };
    if (def.valueType === 'percent') {
      if (n < 0 || n > 1) return { ok: false, message: `${def.label}须在 0–1 之间（0.05 = 5%）` };
      return { ok: true, value: n };
    }
    if (def.valueType === 'usd') {
      if (n < 0) return { ok: false, message: `${def.label}不能为负` };
      return { ok: true, value: n };
    }
    if (!Number.isInteger(n) || n < 1) return { ok: false, message: `${def.label}须为不小于 1 的整数` };
    return { ok: true, value: n };
  }

  const rawList = Array.isArray(raw) ? raw.map((x) => String(x)) : String(raw ?? '').split(/[,，、;；\n]/);
  const items = [...new Set(rawList.map((s) => s.trim()).filter((s) => s !== ''))];
  if (items.length === 0) return { ok: false, message: `${def.label}至少填 1 项` };
  if (def.valueType === 'levels') {
    // 页面提交的是中文档位名（如「中」「高」），此处归一回存储码；码与中文名都接受。
    const codes = [...new Set(items.map((x) => LEVEL_CODE_BY_LABEL.get(x) ?? x))];
    const bad = codes.filter((x) => !PAYMENT_RISK_LEVELS.includes(x as PaymentRisk));
    if (bad.length > 0) return { ok: false, message: `${def.label}含非法档位：${bad.map(paymentRiskLabel).join('、')}` };
    return { ok: true, value: codes };
  }
  // 关键词：页面提交中文名，展开回该含义的全部中英文关键词（保持中英文业务文本都能命中）。
  return { ok: true, value: expandRiskGateKeywords(items) };
}

function toStringArray(v: RiskGateItemValue): string[] {
  return Array.isArray(v) ? v.map(String) : [String(v)];
}

/** 以单项新值生成完整配置（其余项保持不变），供校验 + 测试集 + 落库。 */
export function applyRiskGateItem(config: RiskGateConfig, key: string, value: RiskGateItemValue): RiskGateConfig {
  const next = JSON.parse(JSON.stringify(config)) as RiskGateConfig;
  switch (key) {
    case 'discount.autoMax':
      next.discount.autoMax = Number(value);
      break;
    case 'discount.supervisorMax':
      next.discount.supervisorMax = Number(value);
      break;
    case 'largeAmountUsd':
      next.largeAmountUsd = Number(value);
      break;
    case 'veryLargeAmountUsd':
      next.veryLargeAmountUsd = Number(value);
      break;
    case 'paymentRiskAsk':
      next.paymentRiskAsk = toStringArray(value) as PaymentRisk[];
      break;
    case 'paymentRiskDeny':
      next.paymentRiskDeny = toStringArray(value) as PaymentRisk[];
      break;
    case 'redlines':
      next.redlines = toStringArray(value);
      break;
    case 'highRiskClauses':
      next.highRiskClauses = toStringArray(value);
      break;
    case 'batchApprovalThreshold':
      next.batchApprovalThreshold = Number(value);
      break;
    default:
      throw new Error(`未知闸门项目 ${key}`);
  }
  return next;
}

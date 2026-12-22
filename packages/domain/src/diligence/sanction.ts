// 合规制裁筛查纯逻辑（WP-11 / M3-01-02、M9-01）。
// 制裁名单源本阶段用 mock / 人工清单：命中即红线；名单源未到位时明示覆盖局限 + 告警，
// 绝不静默放行（未核验 ≠ 无风险）。所有判定为确定性纯函数，可 100% 单测。

export const SANCTION_LISTS = [
  'UN',
  'OFAC_SDN',
  'EU',
  'ENTITY_LIST',
  'DENIED_PARTY',
  'UNRELIABLE_ENTITY',
  'FATF_GREY',
  'FATF_BLACK',
] as const;
export type SanctionList = (typeof SANCTION_LISTS)[number];

/** 记录类别：sanction/export_control/unreliable 命中即红线；high_risk_country 触发深调（黄）。 */
export type SanctionKind = 'sanction' | 'export_control' | 'unreliable' | 'high_risk_country';

/** REDLINE_KINDS：命中即进入红线冻结流程的类别（M3-01-03）。 */
export const REDLINE_KINDS: readonly SanctionKind[] = ['sanction', 'export_control', 'unreliable'];

export interface SanctionRecord {
  list: SanctionList;
  kind: SanctionKind;
  /** 归一匹配键（小写去符号）；名单侧预归一。 */
  matchKey: string;
  displayName: string;
  country?: string;
}

export interface ScreeningInput {
  companyName?: string;
  domain?: string;
  contactName?: string;
  destinationCountry?: string;
}

export interface SanctionHit {
  list: SanctionList;
  kind: SanctionKind;
  matchedField: keyof ScreeningInput;
  matchedValue: string;
  displayName: string;
  country?: string;
}

/** 名单源覆盖状态：full=权威源实时；partial=部分；manual=人工清单/mock（本阶段默认）。 */
export type Coverage = 'full' | 'partial' | 'manual';

export interface ScreeningResult {
  hit: boolean;
  redline: boolean; // 命中 REDLINE_KINDS 任一 → 红线
  hits: SanctionHit[];
  redlineReasons: string[];
  coverage: Coverage;
  coverageNote: string; // 明示覆盖局限（对齐 E0 降级：不静默放行）
  requiresManualReview: boolean; // 覆盖非 full，或命中 high_risk_country → 须人工核验后方可"确认可开发"
}

/** 归一匹配键：小写、去空白与常见标点，降低公司名拼写差异漏检。 */
export function normalizeMatchKey(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw.toLowerCase().replace(/[\s.,\-_()'"/]/g, '').trim();
}

/**
 * 名单匹配：对公司名/域名/联系人/目的国逐一归一后与名单比对。
 * 目的国按 FATF 灰/黑名单（high_risk_country）匹配 country。
 */
export function screenSanctions(
  input: ScreeningInput,
  records: SanctionRecord[],
  coverage: Coverage = 'manual',
): ScreeningResult {
  const hits: SanctionHit[] = [];
  const fields: [keyof ScreeningInput, string][] = [
    ['companyName', normalizeMatchKey(input.companyName)],
    ['domain', normalizeMatchKey(input.domain)],
    ['contactName', normalizeMatchKey(input.contactName)],
  ];
  for (const rec of records) {
    if (rec.kind === 'high_risk_country') {
      const dest = normalizeMatchKey(input.destinationCountry);
      if (dest && dest === rec.matchKey) {
        hits.push({
          list: rec.list,
          kind: rec.kind,
          matchedField: 'destinationCountry',
          matchedValue: input.destinationCountry ?? '',
          displayName: rec.displayName,
          country: rec.country,
        });
      }
      continue;
    }
    if (!rec.matchKey) continue;
    for (const [field, value] of fields) {
      if (value && (value === rec.matchKey || value.includes(rec.matchKey) || rec.matchKey.includes(value))) {
        hits.push({
          list: rec.list,
          kind: rec.kind,
          matchedField: field,
          matchedValue: input[field] ?? '',
          displayName: rec.displayName,
          country: rec.country,
        });
        break; // 单记录命中一次即可
      }
    }
  }

  const redlineReasons = hits
    .filter((h) => REDLINE_KINDS.includes(h.kind))
    .map((h) => `命中 ${h.list}（${h.kind}）：${h.displayName} ← ${String(h.matchedField)}`);
  const redline = redlineReasons.length > 0;
  const highRisk = hits.some((h) => h.kind === 'high_risk_country');

  const coverageNote =
    coverage === 'full'
      ? '制裁/管制名单源已接入，筛查覆盖 100%'
      : coverage === 'partial'
        ? '名单源部分接入，存在覆盖盲区，须人工核验补充'
        : '名单源未接入（mock/人工清单），覆盖局限：未查到 ≠ 无风险，须人工核验后方可确认可开发';

  return {
    hit: hits.length > 0,
    redline,
    hits,
    redlineReasons,
    coverage,
    coverageNote,
    requiresManualReview: coverage !== 'full' || highRisk || redline,
  };
}

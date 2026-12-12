// 反倾销/关税/制裁校验纯逻辑（WP-13 / M3-03-06，V1.4 评审补全）。
// 报价选 DDP/DAP/DPU 或含目的国税费时，按（HS × 目的国）查反倾销/反补贴税率表（M7 维护，默认未验证需人工核验）+ 制裁管制清单。
// 判定：命中→block_manual（阻断自动发送转技术+法务会签）；税表缺失/过期→manual_confirm（强制人工确认，不静默放行）；
//   未命中且表可用且开启自动校验→pass_disclaimer（标注"税率以目的国海关实征为准"免责）；非含税术语→not_applicable。
// P1 本阶段：反倾销自动校验=降级强制人工确认（autoValidateEnabled=false），绝不做静默放行。纯确定性、可 100% 单测。

import { isTaxInclusive } from './elements.js';

export type TariffVerdict = 'not_applicable' | 'pass_disclaimer' | 'manual_confirm' | 'block_manual';

export interface TariffCheckInput {
  incoterm: string;
  destCountry?: string | null;
  hsCode?: string | null;
  tableAvailable: boolean; // 反倾销/税则表是否已加载
  tableExpired: boolean; // 税表是否过期
  hit: boolean; // 是否命中反倾销/反补贴/制裁管制
  autoValidateEnabled: boolean; // 是否允许自动校验放行（P1=false）
}

export interface TariffCheckResult {
  verdict: TariffVerdict;
  reason: string;
  requiresCountersign: ('legal' | 'tech')[]; // 命中须技术+法务会签
  disclaimer?: string;
}

/** 含税术语校验：命中→block_manual；缺表/过期→manual_confirm；P1 未开自动校验→manual_confirm；否则 pass_disclaimer。 */
export function checkTariff(input: TariffCheckInput): TariffCheckResult {
  if (!isTaxInclusive(input.incoterm)) {
    return { verdict: 'not_applicable', reason: `${input.incoterm} 不含目的国税费，无需税则校验`, requiresCountersign: [] };
  }
  if (input.hit) {
    return {
      verdict: 'block_manual',
      reason: `HS ${String(input.hsCode)}×${String(input.destCountry)} 命中反倾销/反补贴/制裁管制 → 阻断自动发送，转技术+法务会签`,
      requiresCountersign: ['tech', 'legal'],
    };
  }
  if (!input.tableAvailable) {
    return { verdict: 'manual_confirm', reason: '反倾销/税则表缺失 → 强制人工确认（不静默放行）', requiresCountersign: [] };
  }
  if (input.tableExpired) {
    return { verdict: 'manual_confirm', reason: '税则表已过期 → 强制人工确认（不静默放行）', requiresCountersign: [] };
  }
  if (!input.autoValidateEnabled) {
    return { verdict: 'manual_confirm', reason: '本阶段未启用自动校验（降级） → 强制人工确认', requiresCountersign: [] };
  }
  return {
    verdict: 'pass_disclaimer',
    reason: '未命中且税表可用 → 放行并标注免责',
    requiresCountersign: [],
    disclaimer: '税率以目的国海关实征为准',
  };
}

/** 是否阻断自动发送（命中或降级人工确认均不得自动对外）。 */
export function blocksAutoSend(r: Pick<TariffCheckResult, 'verdict'>): boolean {
  return r.verdict === 'block_manual' || r.verdict === 'manual_confirm';
}

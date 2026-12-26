// 漏斗「阶段跃迁前置门」（2026-12 用户定）：向前推进必须有上一阶段的成果凭证，杜绝「没背调就进跟进、没报价就进寄样」这类倒挂。
// 口径与列表「当前状态」列的结果值（resolveFunnelStatus）一致：到达 S5 = 已首响、S6 = 已报价、S7 = 已寄样、S8 = 已成交。
// 只校验前进边（advance / jump）；回退（regress）、退单（return）、输单（lost）是纠错与终态动作，一律不设门。
// 纯函数：只吃调用方已取好的凭证布尔，不碰库（凭证查询在 apps/icap-api/src/funnel/funnel.service.ts）。
import type { FunnelStage } from './state-machine.js';

/** 可作为前置凭证的阶段成果项。 */
export type StageEvidenceKey = 'diligence' | 'firstResponse' | 'quotation' | 'sample';

/** 一条询盘的阶段跃迁凭证现状（由服务层按单据表查好后传入）。 */
export interface StageEvidence {
  /** 背调已出结论：最新一份报告 approved（确认可开发）或 overridden（人工改判放行），与「S4已背调」同口径。 */
  diligenceCleared?: boolean;
  /** 首响草稿已实际发出（inquiry_draft：kind=first_response 且 sent_at 非空）。 */
  firstResponseSent?: boolean;
  /** 已有批准（approved）的报价单。 */
  quotationApproved?: boolean;
  /** 已登记寄样记录（sample_record）。 */
  sampleRecorded?: boolean;
}

/** 凭证项中文名（拼 409 提示用，页面一律中文）。 */
const EVIDENCE_LABEL: Record<StageEvidenceKey, string> = {
  diligence: '背调已确认可开发',
  firstResponse: '首响已发出',
  quotation: '报价单已批准',
  sample: '寄样已登记',
};

/**
 * 各前进边要求的凭证（未列出的边 = 无门）。
 * - S3→S4：进入背调本身就是取证动作，无前置单据；
 * - S4→S5（已首响）：背调须已出结论，且首响确实发出——没发过首响的线索不该显示「已首响」；
 * - S5→S6（已报价）：须有批准的报价单；
 * - S6→S7（已寄样）：须有寄样登记；
 * - S7→S8 与跳级 S6→S8 / S5→S8（已成交）：成交必有已批报价；跳级不走寄样，故不要求寄样。
 */
const EDGE_EVIDENCE: Readonly<Record<string, StageEvidenceKey[]>> = {
  'S4->S5': ['diligence', 'firstResponse'],
  'S5->S6': ['quotation'],
  'S6->S7': ['sample'],
  'S7->S8': ['quotation'],
  'S6->S8': ['quotation'],
  'S5->S8': ['firstResponse', 'quotation'],
};

const EVIDENCE_FLAG: Record<StageEvidenceKey, keyof StageEvidence> = {
  diligence: 'diligenceCleared',
  firstResponse: 'firstResponseSent',
  quotation: 'quotationApproved',
  sample: 'sampleRecorded',
};

/** 该前进边需要哪些凭证；非前进边（回退 / 退单 / 输单 / 同阶段环节推进）返回空数组。 */
export function requiredStageEvidence(from: FunnelStage | null | undefined, to: FunnelStage | 'lost' | null | undefined): StageEvidenceKey[] {
  if (!from || !to) return [];
  return EDGE_EVIDENCE[`${from}->${to}`] ?? [];
}

export interface StageGateResult {
  ok: boolean;
  /** 缺失的凭证项（ok=true 时为空数组）。 */
  missing: StageEvidenceKey[];
  /** 中文拦截原因（ok=true 时为 null）。 */
  reason: string | null;
}

/**
 * 判定一次阶段跃迁的凭证是否齐备。
 * 缺多项时全部列出，避免用户被「一次只报一个」反复打回。
 */
export function evaluateStageGate(from: FunnelStage | null | undefined, to: FunnelStage | 'lost' | null | undefined, evidence: StageEvidence): StageGateResult {
  const required = requiredStageEvidence(from, to);
  const missing = required.filter((k) => evidence[EVIDENCE_FLAG[k]] !== true);
  if (missing.length === 0) return { ok: true, missing: [], reason: null };
  return {
    ok: false,
    missing,
    reason: `缺少 ${from}→${to} 的前置凭证：${missing.map((k) => EVIDENCE_LABEL[k]).join('、')}；阶段不可直写，请先完成上一环节动作`,
  };
}

/**
 * 背调是否已出可跟进结论（与 resolveFunnelStatus 的「S4已背调」同一口径）：
 * approved = 确认可开发；overridden = 人工改判放行（红线已解除）。pending / 无报告 = 未出结论。
 * 传 redline 时按「红线未解除不算通过」再收一道：approved 但命中红线仍算未通过（改判即视为人工解除）。
 * 注意与触达门（evaluateOutreach 只认 approved）不同：本口径判「阶段能不能往下走」，
 * 改判放行的线索可以进跟进，但真正发件仍要再过一次触达门（fail-closed）。
 */
export function isDiligenceCleared(reviewStatus: unknown, redline?: unknown): boolean {
  const s = reviewStatus == null ? null : String(reviewStatus);
  if (s !== 'approved' && s !== 'overridden') return false;
  return !(redline === true && s !== 'overridden');
}

// 漏斗「结果值」口径（2026-12 用户定）——与阶段名（做什么）一一对应的「做到哪一步」。
// 阶段名：S1 询盘采集 / S2 询盘审核 / S3 线索分派 / S4 背调 / S5 商机跟进 / S6 报价 / S7 寄样 / S8 赢单。
// 结果值：S1已采集；S2已入库 / S2待审核 / S2审核未通过；S3已分派 / S3待分派；
//         S4已背调 / S4待背调 / S4背调未通过；S5已首响 / S5已二次跟进 / S5已三次跟进 / S5已丢单；
//         S6已报价；S7已寄样；S8已成交 / S8已丢单。
// 列表（M2 / M3）用结果值回答「这单现在什么状态」，用阶段名回答「下一步卡在哪个环节」（超时预警列）。
// 纯函数：只吃调用方已取好的行数据，不碰库。
import { isDiligenceCleared } from './stage-gate.js';
import { isFunnelSubStage } from './state-machine.js';
import type { TimeoutStageKey } from './stage-timeout.js';

export interface FunnelStatusInput {
  /** 漏斗阶段投影：S1…S8 / lost。 */
  stage: unknown;
  /** S5 商机跟进内的跟进环节：S5-1 首响 / S5-2 二次跟进 / S5-3 三次跟进。 */
  subStage?: unknown;
  /** 询盘三道关状态：active（已入库）/ review（转人工待审核）/ rejected（废单）。 */
  inquiryStatus?: unknown;
  /** 是否已有归属人（分派 / 认领 / 继承都算已分派）。 */
  assigned?: unknown;
  /** 最新一份背调报告的审核状态：pending / approved / rejected / escalated / overridden；无报告为 null。 */
  diligenceReviewStatus?: unknown;
  /** 最新一份背调报告是否命中红线。 */
  diligenceRedline?: unknown;
  /** 丢单前所处阶段（末条漏斗事件的 from_stage），仅 stage='lost' 时用于区分 S5 / S8 丢单。 */
  lostFromStage?: unknown;
}

/**
 * 派生当前状态（结果值）。
 * 口径：
 * - S2：按询盘三道关状态区分 已入库 / 待审核 / 审核未通过；
 * - S3：按是否有归属人区分 已分派 / 待分派；
 * - S4：判为不通过（rejected）或红线未解除（redline 且未经人工放行 overridden）= 背调未通过；
 *   已确认可开发（approved / overridden）= 已背调；无报告、仍 pending 或上级审核中（escalated）= 待背调；
 * - S5：按跟进环节落 已首响 / 已二次跟进 / 已三次跟进（环节缺失保守按首响，与超时规则键同口径）；
 * - lost：仅 S5 商机跟进与 S8 赢单有丢单结果值（S5已丢单 / S8已丢单，均由销售人员手动标记）；
 *   其余阶段落入 lost 属异常数据（如三道关废单），统一回落「已丢单」，不产出定义外的结果值。
 */
export function resolveFunnelStatus(input: FunnelStatusInput): string {
  const stage = String(input.stage ?? '');
  if (stage === 'lost') {
    const from = String(input.lostFromStage ?? '');
    if (from === 'S5') return 'S5已丢单';
    if (from === 'S8') return 'S8已丢单';
    return '已丢单';
  }
  switch (stage) {
    case 'S1':
      return 'S1已采集';
    case 'S2': {
      const s = String(input.inquiryStatus ?? '');
      if (s === 'review') return 'S2待审核';
      if (s === 'rejected') return 'S2审核未通过';
      return 'S2已入库';
    }
    case 'S3':
      return input.assigned === true ? 'S3已分派' : 'S3待分派';
    case 'S4': {
      const review = input.diligenceReviewStatus == null ? null : String(input.diligenceReviewStatus);
      if (review === null) return 'S4待背调';
      if (review === 'rejected') return 'S4背调未通过'; // 人工判为不可开发：结论已出
      if (input.diligenceRedline === true && review !== 'overridden') return 'S4背调未通过';
      if (isDiligenceCleared(review)) return 'S4已背调';
      return 'S4待背调'; // pending / escalated：背调环节尚未出终论
    }
    case 'S5': {
      const sub = isFunnelSubStage(input.subStage) ? input.subStage : 'S5-1';
      if (sub === 'S5-2') return 'S5已二次跟进';
      if (sub === 'S5-3') return 'S5已三次跟进';
      return 'S5已首响';
    }
    case 'S6':
      return 'S6已报价';
    case 'S7':
      return 'S7已寄样';
    case 'S8':
      return 'S8已成交';
    default:
      return stage === '' ? '—' : stage;
  }
}

/**
 * 派生「下一步待执行环节」的超时规则键（超时预警列口径，2026-12 用户定）。
 * 与结果值互补：结果值回答「做到哪一步」，超时预警回答「还没执行的下一步是哪个环节」——
 * 例：当前状态 S5已二次跟进 → 预警写「三次跟进」，不是「二次跟进」。
 * 计时起点 = 进入当前阶段 / 环节的时刻（inquiry.stage_entered_at，即上一环节完成时刻）；
 * 阈值取「下一步待执行环节」自己的规则（TIMEOUT_STAGE_KEYS 9 档：S2–S8 + S5 三档；S1 不设档）。
 * 返回 null = 不预警：终态（S8 已成交 / lost）、结论已出但未通过（S2审核未通过 / S4背调未通过）、阶段缺失。
 */
export function resolvePendingStageKey(input: FunnelStatusInput): TimeoutStageKey | null {
  const stage = String(input.stage ?? '');
  switch (stage) {
    case 'S1':
      // S1 只有「已采集」一个结果值：采集即完成，下一步是审核
      return 'S2';
    case 'S2': {
      const s = String(input.inquiryStatus ?? '');
      if (s === 'review') return 'S2'; // 审核未完成
      if (s === 'rejected') return null; // 审核未通过：结论已出，不预警
      return 'S3'; // 已入库 → 待分派
    }
    case 'S3':
      return input.assigned === true ? 'S4' : 'S3';
    case 'S4': {
      const review = input.diligenceReviewStatus == null ? null : String(input.diligenceReviewStatus);
      if (review === null) return 'S4'; // 无报告：背调未完成
      if (review === 'rejected') return null; // 背调不通过：结论已出，不预警
      if (input.diligenceRedline === true && review !== 'overridden') return null; // 背调未通过：结论已出，不预警
      if (isDiligenceCleared(review)) return 'S5-1'; // 已背调 → 待首响
      return 'S4'; // 仍 pending / 上级审核中：背调未完成
    }
    case 'S5': {
      const sub = isFunnelSubStage(input.subStage) ? input.subStage : 'S5-1';
      if (sub === 'S5-2') return 'S5-3';
      if (sub === 'S5-3') return 'S6';
      return 'S5-2';
    }
    case 'S6':
      return 'S7';
    case 'S7':
      return 'S8'; // S8 规则为「不设时限」时自然不预警
    default:
      return null; // S8 终态 / lost / 阶段缺失
  }
}

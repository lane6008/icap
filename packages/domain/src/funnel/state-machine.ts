// 漏斗状态机（PRD 4.2 / PDP D4）—— 纯逻辑，全系统阶段跃迁唯一权威判定。
// 主链：S1 询盘新入库 → S2 已合格 → S3 已分派 → S4 已背调 → S5 已首响
//       → S6 已报价 → S7 已寄样 → S8 赢单
// 跳级仅允许：S6→S8、S5→S8；回退仅允许：S6→S5、S7→S6；lost 为终态（非阶段）。
export const FUNNEL_STAGES = [
  'S1',
  'S2',
  'S3',
  'S4',
  'S5',
  'S6',
  'S7',
  'S8',
] as const;

export type FunnelStage = (typeof FUNNEL_STAGES)[number];
export type FunnelEventKind = 'advance' | 'jump' | 'regress' | 'lost' | 'revive';

const ORDER: Record<FunnelStage, number> = {
  S1: 1,
  S2: 2,
  S3: 3,
  S4: 4,
  S5: 5,
  S6: 6,
  S7: 7,
  S8: 8,
};

// 显式允许的跳级 / 回退边
const ALLOWED_JUMP: ReadonlySet<string> = new Set(['S6->S8', 'S5->S8']);
const ALLOWED_REGRESS: ReadonlySet<string> = new Set(['S6->S5', 'S7->S6']);

export interface TransitionResult {
  ok: boolean;
  kind?: FunnelEventKind;
  reason?: string;
}

/** 判定从 from 到 to 的阶段跃迁是否合法，并给出事件类型。 */
export function classifyTransition(from: FunnelStage, to: FunnelStage): TransitionResult {
  if (from === to) return { ok: false, reason: '目标阶段与当前相同' };
  const edge = `${from}->${to}`;
  const df = ORDER[to] - ORDER[from];

  if (df === 1) return { ok: true, kind: 'advance' };
  if (df > 1) {
    return ALLOWED_JUMP.has(edge)
      ? { ok: true, kind: 'jump' }
      : { ok: false, reason: `非法跳级 ${edge}（仅允许 S6→S8、S5→S8）` };
  }
  // df < 0 回退
  return ALLOWED_REGRESS.has(edge)
    ? { ok: true, kind: 'regress' }
    : { ok: false, reason: `非法回退 ${edge}（仅允许 S6→S5、S7→S6）` };
}

/** lost 与赢单终态判定。 */
export function isTerminalLost(from: FunnelStage): boolean {
  // 任意非 S8 阶段可标记 lost；S8 赢单后不再 lost（成交后履约属 ERP）
  return from !== 'S8';
}

export function stageOrder(stage: FunnelStage): number {
  return ORDER[stage];
}

export type FunnelStageOrLost = FunnelStage | 'lost';

export interface StageEventInput {
  toStage: FunnelStageOrLost;
  at: Date;
}

/** 事件流折叠为投影读模型（幂等重放）：末条事件即当前阶段与其进入时刻；无事件回落 S1。 */
export function foldProjection(events: StageEventInput[]): { stage: FunnelStageOrLost; enteredAt: Date | null } {
  if (events.length === 0) return { stage: 'S1', enteredAt: null };
  const last = events[events.length - 1]!;
  return { stage: last.toStage, enteredAt: last.at };
}

/**
 * 校验一条事件流是否满足状态机合法跃迁（对账/重放防御）：
 * 首条应为 S1 入库；其后每条 from=上一条 to，且 classifyTransition(from,to) 合法（lost 终态除外，S8 后不得 lost）。
 */
export function validateEventChain(events: { from: FunnelStageOrLost | null; to: FunnelStageOrLost }[]): { ok: boolean; error?: string } {
  if (events.length === 0) return { ok: true };
  let cur: FunnelStageOrLost = events[0]!.from ?? 'S1';
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (ev.from != null && ev.from !== cur) return { ok: false, error: `事件#${i} from=${ev.from} 与当前 ${cur} 不连贯` };
    if (ev.to === 'lost') {
      if (cur === 'S8') return { ok: false, error: `事件#${i}：S8 赢单后不可置 lost` };
      cur = 'lost';
      continue;
    }
    if (cur === 'lost') return { ok: false, error: `事件#${i}：lost 终态后不可再跃迁` };
    if (i === 0 && cur === 'S1' && ev.to === 'S1') {
      cur = 'S1';
      continue; // 入库事件
    }
    const r = classifyTransition(cur as FunnelStage, ev.to as FunnelStage);
    if (!r.ok) return { ok: false, error: `事件#${i} ${cur}->${ev.to}: ${r.reason}` };
    cur = ev.to;
  }
  return { ok: true };
}

// 漏斗状态机（PRD 4.2 / PDP D4）—— 纯逻辑，全系统阶段跃迁唯一权威判定。
// 主链：S1 询盘采集 → S2 询盘审核 → S3 线索分派 → S4 背调 → S5 商机跟进
//       → S6 报价 → S7 寄样 → S8 赢单
// S5 商机跟进内含三档子阶段：S5-1 首响 → S5-2 二次跟进 → S5-3 三次跟进（只允许相邻推进）。
// 跳级仅允许：S6→S8、S5→S8；回退仅允许：S6→S5、S7→S6；lost 为终态（非阶段）。
// 丢单：S1–S7 任意阶段可自动或人工标记；S8 赢单只允许销售人员手动标记（成交前一刻丢单），自动触发一律拒。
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
export type FunnelEventKind = 'advance' | 'jump' | 'regress' | 'lost' | 'revive' | 'return';

/** S5 商机跟进内的三档子阶段：首响 → 二次跟进 → 三次跟进。 */
export const FUNNEL_SUB_STAGES = ['S5-1', 'S5-2', 'S5-3'] as const;
export type FunnelSubStage = (typeof FUNNEL_SUB_STAGES)[number];
/** 承载子阶段的主阶段：只有 S5 商机跟进内含子阶段。 */
export const SUB_STAGE_PARENT = 'S5' as const satisfies FunnelStage;

const SUB_ORDER: Record<FunnelSubStage, number> = {
  'S5-1': 1,
  'S5-2': 2,
  'S5-3': 3,
};

export function isFunnelSubStage(v: unknown): v is FunnelSubStage {
  return typeof v === 'string' && (FUNNEL_SUB_STAGES as readonly string[]).includes(v);
}

export function subStageOrder(sub: FunnelSubStage): number {
  return SUB_ORDER[sub];
}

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

/** 判定 S5 内部子阶段跃迁：只允许相邻推进（首响→二次跟进→三次跟进），不跳档、不回退。 */
export function classifySubTransition(from: FunnelSubStage, to: FunnelSubStage): TransitionResult {
  if (from === to) return { ok: false, reason: '目标跟进环节与当前相同' };
  return SUB_ORDER[to] - SUB_ORDER[from] === 1
    ? { ok: true, kind: 'advance' }
    : { ok: false, reason: `非法跟进环节跃迁 ${from}→${to}（只允许相邻推进）` };
}

/**
 * 进入 S5 时允许直接落在哪一档：
 * - 自 S6 回退 → 只落末档 S5-3（三次跟进），报价退回跟进末环节；
 * - 自 S4 及更早推进 → 可落 S5-1（首响待执行）或 S5-2（首响已发出，直接进入二次跟进）。
 */
export function isSubStageEntryAllowed(from: FunnelStageOrLost | null, to: FunnelSubStage): boolean {
  if (from === 'S6') return to === 'S5-3';
  return to === 'S5-1' || to === 'S5-2';
}

/**
 * 退单（2026-12 用户定）：已派单线索被退回公海重新分派时，阶段一并回到 S3 线索分派（当前状态回落「S3待分派」）。
 * 与普通回退（S6→S5 / S7→S6）分开判定：退单只允许 S4–S7 → S3，且必须由退单动作写入（普通阶段推进接口不可借此跳回 S3）。
 * - S1 / S2：尚未分派，无单可退；
 * - S3：已在分派阶段，退单只需释放归属，不改阶段（服务层不写事件）；
 * - S8：已成交，不可退单；lost：终态，不可退单。
 */
export function classifyReturn(from: FunnelStageOrLost): TransitionResult {
  if (from === 'lost') return { ok: false, reason: '已丢单为终态，不可退单' };
  if (from === 'S8') return { ok: false, reason: 'S8 已成交不可退单' };
  if (from === 'S1' || from === 'S2') return { ok: false, reason: `${from} 尚未分派，无单可退` };
  if (from === 'S3') return { ok: false, reason: 'S3 线索分派阶段退单只需释放归属，不改阶段' };
  return { ok: true, kind: 'return' };
}

/**
 * 该阶段是否允许标记丢单（lost）。
 * S1–S7：自动与人工均可；S8 赢单：仅限销售人员手动标记（成交前一刻丢单），自动触发一律拒。
 */
export function isTerminalLost(from: FunnelStage, trigger: 'auto' | 'manual' = 'manual'): boolean {
  return from !== 'S8' || trigger === 'manual';
}

export function stageOrder(stage: FunnelStage): number {
  return ORDER[stage];
}

export type FunnelStageOrLost = FunnelStage | 'lost';

export interface StageEventInput {
  toStage: FunnelStageOrLost;
  at: Date;
}

/** 事件流条目（含 S5 子阶段；子阶段字段缺省表示历史事件或非 S5 阶段）。 */
export interface ChainEventInput {
  from: FunnelStageOrLost | null;
  to: FunnelStageOrLost;
  fromSub?: FunnelSubStage | null;
  toSub?: FunnelSubStage | null;
  /** 事件类型；kind='return'（退单）时跳过普通跃迁判定，只认「回到 S3」。缺省按普通跃迁校验。 */
  kind?: FunnelEventKind;
}

/** 事件流折叠为投影读模型（幂等重放）：末条事件即当前阶段与其进入时刻；无事件回落 S1。 */
export function foldProjection(events: StageEventInput[]): { stage: FunnelStageOrLost; enteredAt: Date | null } {
  if (events.length === 0) return { stage: 'S1', enteredAt: null };
  const last = events[events.length - 1]!;
  return { stage: last.toStage, enteredAt: last.at };
}

/**
 * 校验一条事件流是否满足状态机合法跃迁（对账/重放防御）：
 * 首条应为 S1 入库；其后每条 from=上一条 to，且 classifyTransition(from,to) 合法（lost 终态除外）。
 * 子阶段：只在两端都有值时校验（历史事件无子阶段字段，一律放行），避免阶段体系调整后老链被判非法。
 * S8→lost 属人工标记的合法事件（是否允许由服务层按触发方式把关），链校验不拦。
 */
export function validateEventChain(events: ChainEventInput[]): { ok: boolean; error?: string } {
  if (events.length === 0) return { ok: true };
  let cur: FunnelStageOrLost = events[0]!.from ?? 'S1';
  let curSub: FunnelSubStage | null = events[0]!.fromSub ?? null;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (ev.from != null && ev.from !== cur) return { ok: false, error: `事件#${i} from=${ev.from} 与当前 ${cur} 不连贯` };
    if (ev.fromSub != null && curSub != null && ev.fromSub !== curSub) {
      return { ok: false, error: `事件#${i} fromSub=${ev.fromSub} 与当前 ${curSub} 不连贯` };
    }
    if (ev.to === 'lost') {
      cur = 'lost';
      curSub = null;
      continue;
    }
    if (cur === 'lost') return { ok: false, error: `事件#${i}：lost 终态后不可再跃迁` };
    if (ev.kind === 'return') {
      // 退单事件：只允许回到 S3 线索分派（由退单动作写入，普通阶段推进接口不走这条边）。
      if (ev.to !== 'S3') return { ok: false, error: `事件#${i}：退单事件只能回到 S3 线索分派（实际 ${ev.to}）` };
      if (ev.toSub != null) return { ok: false, error: `事件#${i}：S3 非商机跟进阶段，不可带跟进环节` };
      cur = 'S3';
      curSub = null;
      continue;
    }
    if (i === 0 && cur === 'S1' && ev.to === 'S1') {
      cur = 'S1';
      curSub = null;
      continue; // 入库事件
    }
    if (cur === ev.to) {
      // 主阶段不变：仅 S5 商机跟进内的子阶段推进；其余同阶段事件按原口径判非法（仅告警不阻断）。
      if (cur !== SUB_STAGE_PARENT) {
        const same = classifyTransition(cur as FunnelStage, ev.to as FunnelStage);
        if (!same.ok) return { ok: false, error: `事件#${i} ${cur}->${ev.to}: ${same.reason}` };
      } else if (ev.fromSub != null && ev.toSub != null) {
        const sub = classifySubTransition(ev.fromSub, ev.toSub);
        if (!sub.ok) return { ok: false, error: `事件#${i} ${ev.fromSub}->${ev.toSub}: ${sub.reason}` };
      }
      curSub = ev.toSub ?? curSub;
      continue;
    }
    const r = classifyTransition(cur as FunnelStage, ev.to as FunnelStage);
    if (!r.ok) return { ok: false, error: `事件#${i} ${cur}->${ev.to}: ${r.reason}` };
    if (ev.to === SUB_STAGE_PARENT) {
      // toSub 缺省视为历史事件（阶段体系调整前写入），放行；新事件由服务层强制带跟进环节。
      if (ev.toSub != null && !isSubStageEntryAllowed(cur, ev.toSub)) {
        return { ok: false, error: `事件#${i}：自 ${cur} 进入 S5 不可直接落 ${ev.toSub}` };
      }
      curSub = ev.toSub ?? null;
    } else {
      if (ev.toSub != null) return { ok: false, error: `事件#${i}：${ev.to} 非线索跟进阶段，不可带跟进环节` };
      curSub = null;
    }
    cur = ev.to;
  }
  return { ok: true };
}

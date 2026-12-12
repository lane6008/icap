// 智能分派纯逻辑（WP-06 / M6-04）。
// 顺序：规则定向（区域/产品线/语言/渠道）→ 轮询/负载均衡 → AI 匹配分兜底 → 无可用则入公海。
// A 级优先资深销售。本模块为纯函数（不触库、不触时间库），LLM 匹配 Agent 上线后替换 scoreCandidate。
export type Sea = 'private' | 'public';
export type AssignMethod = 'rule' | 'roundrobin' | 'load' | 'ai' | 'public_fallback';
export type InquiryLevel = 'A' | 'B' | 'C' | 'D';

export interface AssignCandidate {
  personId: number;
  seniority: number; // 1 初级 … 5 资深
  loadCap: number; // 私海活跃上限（默认认领上限 50，M6-05）
  currentLoad: number; // 当前私海活跃归属数
  region?: string | null;
  productLines?: string[];
  languages?: string[];
  groupTags?: string[]; // 命中的定向组标签
  enabled?: boolean;
}

export interface AssignSignals {
  level: InquiryLevel;
  region?: string | null;
  productLine?: string | null;
  language?: string | null;
  channel?: string | null;
}

export interface DirectedRule {
  ruleType: 'territory' | 'product' | 'language' | 'channel';
  matchKey: string; // 与对应 signal 值相等即命中
  targetPersonId?: number | null; // 固定目标（可选）
  groupTag?: string | null; // 限定候选组（可选）
  priority: number; // 越小越优先
}

export interface AssignConfig {
  candidates: AssignCandidate[];
  rules?: DirectedRule[];
  rrCursor?: number; // 轮询游标（上次落点索引）
}

export interface AssignResult {
  sea: Sea;
  personId: number | null;
  method: AssignMethod;
  matchScore: number; // 0-1，公海兜底为 0
  reasons: string[];
}

function signalFor(rule: DirectedRule, s: AssignSignals): string | null | undefined {
  switch (rule.ruleType) {
    case 'territory':
      return s.region;
    case 'product':
      return s.productLine;
    case 'language':
      return s.language;
    case 'channel':
      return s.channel;
  }
}

/** 可分派候选：启用 + 负载未满。 */
export function eligibleCandidates(candidates: AssignCandidate[]): AssignCandidate[] {
  return candidates.filter((c) => (c.enabled ?? true) && c.currentLoad < c.loadCap);
}

/** 规则定向：取优先级最高且 matchKey 命中信号的规则；固定目标需可分派才生效，否则按组标签缩小候选池。 */
export function matchDirected(
  signals: AssignSignals,
  rules: DirectedRule[],
  eligible: AssignCandidate[],
): { personId: number | null; pool: AssignCandidate[]; rule?: DirectedRule; reason?: string } {
  const sorted = [...rules].sort((a, b) => a.priority - b.priority);
  for (const rule of sorted) {
    const sv = signalFor(rule, signals);
    if (sv == null || sv === '' || sv !== rule.matchKey) continue;
    if (rule.targetPersonId != null) {
      const hit = eligible.find((c) => c.personId === rule.targetPersonId);
      if (hit) return { personId: hit.personId, pool: eligible, rule, reason: `定向${rule.ruleType}=${rule.matchKey}→固定人 ${hit.personId}` };
      // 固定目标不可用（满载/停用）→ 同组兜底，若无组则回落通用候选
    }
    if (rule.groupTag) {
      const pool = eligible.filter((c) => c.groupTags?.includes(rule.groupTag!));
      if (pool.length > 0) return { personId: null, pool, rule, reason: `定向${rule.ruleType}=${rule.matchKey}→组 ${rule.groupTag}` };
    }
  }
  return { personId: null, pool: eligible };
}

/** 启发式匹配分（AI 兜底代理）：区域/产品线/语言命中 + A 级资深加成 + 负载余量。返回 0-1 分与理由。 */
export function scoreCandidate(c: AssignCandidate, s: AssignSignals): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  if (s.region && c.region && s.region === c.region) {
    score += 0.4;
    reasons.push(`区域匹配 ${s.region}`);
  }
  if (s.productLine && c.productLines?.includes(s.productLine)) {
    score += 0.3;
    reasons.push(`产品线匹配 ${s.productLine}`);
  }
  if (s.language && c.languages?.includes(s.language)) {
    score += 0.2;
    reasons.push(`语言匹配 ${s.language}`);
  }
  if (s.level === 'A') {
    const bonus = (c.seniority / 5) * 0.25;
    score += bonus;
    reasons.push(`A 级资深加权 资深级 ${c.seniority}`);
  }
  const headroom = c.loadCap > 0 ? (c.loadCap - c.currentLoad) / c.loadCap : 0;
  score += headroom * 0.1; // 负载余量轻微加权，倾向空闲
  return { score: Math.min(1, Number(score.toFixed(4))), reasons };
}

/** 负载均衡：当前负载最低；并列取资深级更高、再取 personId 更小（稳定）。 */
export function pickLeastLoaded(pool: AssignCandidate[]): AssignCandidate | null {
  if (pool.length === 0) return null;
  return [...pool].sort((a, b) => a.currentLoad - b.currentLoad || b.seniority - a.seniority || a.personId - b.personId)[0]!;
}

/** 轮询：按游标取下一个（稳定顺序 personId 升序）。 */
export function roundRobin(pool: AssignCandidate[], cursor = 0): { pick: AssignCandidate | null; nextCursor: number } {
  if (pool.length === 0) return { pick: null, nextCursor: 0 };
  const ordered = [...pool].sort((a, b) => a.personId - b.personId);
  const idx = ((cursor % ordered.length) + ordered.length) % ordered.length;
  return { pick: ordered[idx]!, nextCursor: idx + 1 };
}

/** AI 兜底：匹配分最高；并列取负载最低、再 personId 最小。 */
export function aiFallback(pool: AssignCandidate[], signals: AssignSignals): { pick: AssignCandidate | null; score: number; reasons: string[] } {
  if (pool.length === 0) return { pick: null, score: 0, reasons: [] };
  const scored = pool.map((c) => ({ c, ...scoreCandidate(c, signals) }));
  scored.sort((a, b) => b.score - a.score || a.c.currentLoad - b.c.currentLoad || a.c.personId - b.c.personId);
  const top = scored[0]!;
  return { pick: top.c, score: top.score, reasons: top.reasons.length ? top.reasons : ['无定向命中，兜底择优'] };
}

/** 分派主入口：定向 → A 级资深优先 / 其余择优 → 无可用入公海。 */
export function assignInquiry(signals: AssignSignals, config: AssignConfig): AssignResult {
  const eligible = eligibleCandidates(config.candidates);
  if (eligible.length === 0) {
    return { sea: 'public', personId: null, method: 'public_fallback', matchScore: 0, reasons: ['无可分派候选（全员停用或满载）→ 入公海'] };
  }
  const directed = matchDirected(signals, config.rules ?? [], eligible);
  if (directed.personId != null) {
    const { score, reasons } = scoreCandidate(eligible.find((c) => c.personId === directed.personId)!, signals);
    return { sea: 'private', personId: directed.personId, method: 'rule', matchScore: score, reasons: [directed.reason ?? '规则定向', ...reasons] };
  }
  const pool = directed.pool.length > 0 ? directed.pool : eligible;
  // A 级优先资深：取资深级最高，并列取负载最低、personId 最小
  if (signals.level === 'A') {
    const senior = [...pool].sort((a, b) => b.seniority - a.seniority || a.currentLoad - b.currentLoad || a.personId - b.personId)[0]!;
    const { score, reasons } = scoreCandidate(senior, signals);
    return { sea: 'private', personId: senior.personId, method: 'ai', matchScore: score, reasons: ['A 级优先资深销售', ...reasons] };
  }
  // 其余：择优（含轮询游标可让同人多单轮转）
  const ai = aiFallback(pool, signals);
  if (!ai.pick) return { sea: 'public', personId: null, method: 'public_fallback', matchScore: 0, reasons: ['候选池为空 → 入公海'] };
  const rr = roundRobin(pool, config.rrCursor ?? 0);
  const method: AssignMethod = ai.score >= 0.4 ? 'ai' : rr.pick && rr.pick.personId !== ai.pick.personId ? 'load' : 'ai';
  return { sea: 'private', personId: ai.pick.personId, method, matchScore: ai.score, reasons: ai.reasons };
}

// WP-06 分派/撞单/公私海生命周期 纯逻辑单测（门禁）。
import { describe, expect, it } from 'vitest';
import {
  assignInquiry,
  eligibleCandidates,
  matchDirected,
  aiFallback,
  roundRobin,
  pickLeastLoaded,
  type AssignCandidate,
  type DirectedRule,
} from './rules.js';
import { detectCollision } from './collision.js';
import { computeProtectionEnd, evaluateRecycle, claimReleaseAt, addDays } from './lifecycle.js';

const cand = (o: Partial<AssignCandidate> & { personId: number }): AssignCandidate => ({
  seniority: 3,
  loadCap: 50,
  currentLoad: 0,
  enabled: true,
  ...o,
});

describe('assignInquiry（分派）', () => {
  it('无候选（全员满载）→ 公海兜底', () => {
    const r = assignInquiry({ level: 'B' }, { candidates: [cand({ personId: 1, currentLoad: 50, loadCap: 50 })] });
    expect(r.sea).toBe('public');
    expect(r.personId).toBeNull();
    expect(r.method).toBe('public_fallback');
  });

  it('规则定向命中固定人 → rule', () => {
    const rules: DirectedRule[] = [{ ruleType: 'territory', matchKey: 'NA', targetPersonId: 7, priority: 1 }];
    const r = assignInquiry({ level: 'B', region: 'NA' }, { candidates: [cand({ personId: 7 }), cand({ personId: 8 })], rules });
    expect(r.method).toBe('rule');
    expect(r.personId).toBe(7);
  });

  it('定向固定人满载 → 回落候选池择优，不落公海', () => {
    const rules: DirectedRule[] = [{ ruleType: 'product', matchKey: 'LED', targetPersonId: 7, priority: 1 }];
    const r = assignInquiry({ level: 'B', productLine: 'LED' }, { candidates: [cand({ personId: 7, currentLoad: 50, loadCap: 50 }), cand({ personId: 8, currentLoad: 1 })], rules });
    expect(r.sea).toBe('private');
    expect(r.personId).toBe(8);
  });

  it('A 级优先资深销售', () => {
    const cands = [cand({ personId: 1, seniority: 2 }), cand({ personId: 2, seniority: 5 }), cand({ personId: 3, seniority: 3 })];
    const r = assignInquiry({ level: 'A' }, { candidates: cands });
    expect(r.personId).toBe(2);
    expect(r.reasons.some((x) => x.includes('资深'))).toBe(true);
  });

  it('区域/产品线/语言匹配提高分', () => {
    const pool = [cand({ personId: 1, region: 'EU' }), cand({ personId: 2, region: 'NA', productLines: ['LED'], languages: ['en'] })];
    const ai = aiFallback(pool, { level: 'B', region: 'NA', productLine: 'LED', language: 'en' });
    expect(ai.pick?.personId).toBe(2);
    expect(ai.score).toBeGreaterThan(0.8);
  });

  it('满载候选被剔除', () => {
    const el = eligibleCandidates([cand({ personId: 1, currentLoad: 50, loadCap: 50 }), cand({ personId: 2 })]);
    expect(el.map((c) => c.personId)).toEqual([2]);
  });

  it('roundRobin 游标轮转不越界', () => {
    const pool = [cand({ personId: 10 }), cand({ personId: 11 }), cand({ personId: 12 })];
    expect(roundRobin(pool, 0).pick?.personId).toBe(10);
    expect(roundRobin(pool, 1).pick?.personId).toBe(11);
    expect(roundRobin(pool, 3).pick?.personId).toBe(10); // 取模回到首位
  });

  it('pickLeastLoaded 取负载最低、并列取资深', () => {
    const p = pickLeastLoaded([cand({ personId: 1, currentLoad: 5, seniority: 5 }), cand({ personId: 2, currentLoad: 1, seniority: 2 }), cand({ personId: 3, currentLoad: 1, seniority: 4 })]);
    expect(p?.personId).toBe(3);
  });

  it('matchDirected 组标签缩小候选池', () => {
    const rules: DirectedRule[] = [{ ruleType: 'channel', matchKey: 'alibaba', groupTag: 'g1', priority: 1 }];
    const m = matchDirected({ level: 'C', channel: 'alibaba' }, rules, [cand({ personId: 1, groupTags: ['g1'] }), cand({ personId: 2, groupTags: ['g2'] })]);
    expect(m.pool.map((c) => c.personId)).toEqual([1]);
  });
});

describe('detectCollision（撞单）', () => {
  it('他人私海 + 非主管 → 拒绝', () => {
    const d = detectCollision({ existingOwnerPersonId: 9, existingSea: 'private', requesterPersonId: 5, isSupervisor: false });
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.code).toBe('collision');
  });
  it('他人私海 + 主管 → 允许改派', () => {
    const d = detectCollision({ existingOwnerPersonId: 9, existingSea: 'private', requesterPersonId: 5, isSupervisor: true });
    expect(d.allowed && d.action).toBe('reassign_by_supervisor');
  });
  it('公海 → 允许认领', () => {
    const d = detectCollision({ existingOwnerPersonId: null, existingSea: 'public', requesterPersonId: 5, isSupervisor: false });
    expect(d.allowed && d.action).toBe('new');
  });
  it('本人 → keep_self 幂等', () => {
    const d = detectCollision({ existingOwnerPersonId: 5, existingSea: 'private', requesterPersonId: 5, isSupervisor: false });
    expect(d.allowed && d.action).toBe('keep_self');
  });
});

describe('lifecycle（保护期/回收，自然日/小时 D4③）', () => {
  it('新分配保护期 7 自然日', () => {
    const start = new Date('2026-03-20T10:00:00Z');
    const end = computeProtectionEnd(start, 'newAssign');
    expect(end?.toISOString()).toBe(addDays(start, 7).toISOString());
  });
  it('成交档不过期', () => {
    expect(computeProtectionEnd(new Date(), 'deal')).toBeNull();
  });
  it('认领 48 自然小时未首触 → recycle', () => {
    const claimed = new Date('2026-05-01T08:00:00Z');
    const v = evaluateRecycle({ sea: 'private', ownerPersonId: 3, protectionEnd: null, claimedAt: claimed, firstTouchAt: null, now: claimReleaseAt(claimed) });
    expect(v.action).toBe('recycle');
  });
  it('临近超时提前 24h 提醒', () => {
    const claimed = new Date('2026-05-01T08:00:00Z');
    const v = evaluateRecycle({ sea: 'private', ownerPersonId: 3, protectionEnd: null, claimedAt: claimed, firstTouchAt: null, now: addDays(claimed, 1) }); // +24h，未达 48h
    expect(v.action).toBe('remind');
  });
  it('保护期到期 → recycle', () => {
    const end = new Date('2026-06-01T00:00:00Z');
    const v = evaluateRecycle({ sea: 'private', ownerPersonId: 3, protectionEnd: end, claimedAt: null, firstTouchAt: new Date('2026-05-20T00:00:00Z'), now: end });
    expect(v.action).toBe('recycle');
  });
  it('公海/无归属 → none', () => {
    expect(evaluateRecycle({ sea: 'public', ownerPersonId: null, protectionEnd: null, claimedAt: null, firstTouchAt: null, now: new Date() }).action).toBe('none');
  });
});

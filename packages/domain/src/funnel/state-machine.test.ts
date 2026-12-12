import { describe, expect, it } from 'vitest';
import { classifyTransition, isTerminalLost, foldProjection, validateEventChain } from '../funnel/state-machine.js';

describe('漏斗状态机 classifyTransition', () => {
  it('主链顺序推进合法', () => {
    expect(classifyTransition('S1', 'S2')).toMatchObject({ ok: true, kind: 'advance' });
    expect(classifyTransition('S6', 'S7')).toMatchObject({ ok: true, kind: 'advance' });
    expect(classifyTransition('S7', 'S8')).toMatchObject({ ok: true, kind: 'advance' });
  });

  it('仅允许 S6→S8、S5→S8 跳级', () => {
    expect(classifyTransition('S6', 'S8')).toMatchObject({ ok: true, kind: 'jump' });
    expect(classifyTransition('S5', 'S8')).toMatchObject({ ok: true, kind: 'jump' });
    expect(classifyTransition('S3', 'S8').ok).toBe(false);
    expect(classifyTransition('S2', 'S4').ok).toBe(false);
  });

  it('仅允许 S6→S5、S7→S6 回退', () => {
    expect(classifyTransition('S6', 'S5')).toMatchObject({ ok: true, kind: 'regress' });
    expect(classifyTransition('S7', 'S6')).toMatchObject({ ok: true, kind: 'regress' });
    expect(classifyTransition('S8', 'S6').ok).toBe(false);
    expect(classifyTransition('S5', 'S3').ok).toBe(false);
  });

  it('同阶段/逆向多级非法', () => {
    expect(classifyTransition('S4', 'S4').ok).toBe(false);
    expect(classifyTransition('S8', 'S1').ok).toBe(false);
  });

  it('S8 赢单后不再 lost；其余可 lost', () => {
    expect(isTerminalLost('S8')).toBe(false);
    expect(isTerminalLost('S5')).toBe(true);
  });
});

describe('投影重放 foldProjection / validateEventChain', () => {
  const d = (n: number) => new Date(`2026-01-0${n}T00:00:00Z`);
  it('无事件回落 S1', () => {
    expect(foldProjection([])).toEqual({ stage: 'S1', enteredAt: null });
  });
  it('末条事件即当前阶段与进入时刻', () => {
    const f = foldProjection([{ toStage: 'S1', at: d(1) }, { toStage: 'S2', at: d(2) }, { toStage: 'S3', at: d(3) }]);
    expect(f.stage).toBe('S3');
    expect(f.enteredAt).toEqual(d(3));
  });
  it('合法链通过', () => {
    const ok = validateEventChain([{ from: null, to: 'S1' }, { from: 'S1', to: 'S2' }, { from: 'S2', to: 'S3' }]);
    expect(ok.ok).toBe(true);
  });
  it('非法跳级链拦截', () => {
    const bad = validateEventChain([{ from: null, to: 'S1' }, { from: 'S1', to: 'S5' }]);
    expect(bad.ok).toBe(false);
  });
  it('S8 后 lost 拦截', () => {
    const bad = validateEventChain([{ from: null, to: 'S1' }, { from: 'S1', to: 'S2' }, { from: 'S2', to: 'S3' }, { from: 'S3', to: 'S4' }, { from: 'S4', to: 'S5' }, { from: 'S5', to: 'S6' }, { from: 'S6', to: 'S7' }, { from: 'S7', to: 'S8' }, { from: 'S8', to: 'lost' }]);
    expect(bad.ok).toBe(false);
  });
  it('非连贯 from 拦截', () => {
    const bad = validateEventChain([{ from: null, to: 'S1' }, { from: 'S2', to: 'S3' }]);
    expect(bad.ok).toBe(false);
  });
});

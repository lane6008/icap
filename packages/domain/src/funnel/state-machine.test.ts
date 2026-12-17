import { describe, expect, it } from 'vitest';
import {
  classifyReturn,
  classifySubTransition,
  classifyTransition,
  isSubStageEntryAllowed,
  isFunnelSubStage,
  isTerminalLost,
  foldProjection,
  validateEventChain,
} from '../funnel/state-machine.js';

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

  it('S8 仅人工可标记丢单；其余阶段自动 / 人工均可', () => {
    expect(isTerminalLost('S8')).toBe(true);
    expect(isTerminalLost('S8', 'manual')).toBe(true);
    expect(isTerminalLost('S8', 'auto')).toBe(false);
    expect(isTerminalLost('S5', 'auto')).toBe(true);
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
  it('S8 后人工标记 lost 放行（是否允许由服务层按触发方式把关）', () => {
    const ok = validateEventChain([{ from: null, to: 'S1' }, { from: 'S1', to: 'S2' }, { from: 'S2', to: 'S3' }, { from: 'S3', to: 'S4' }, { from: 'S4', to: 'S5' }, { from: 'S5', to: 'S6' }, { from: 'S6', to: 'S7' }, { from: 'S7', to: 'S8' }, { from: 'S8', to: 'lost' }]);
    expect(ok.ok).toBe(true);
  });
  it('非连贯 from 拦截', () => {
    const bad = validateEventChain([{ from: null, to: 'S1' }, { from: 'S2', to: 'S3' }]);
    expect(bad.ok).toBe(false);
  });
});

describe('退单 classifyReturn（已派单线索退回公海，阶段回 S3 线索分派）', () => {
  it('S4–S7 可退单回 S3', () => {
    expect(classifyReturn('S4')).toMatchObject({ ok: true, kind: 'return' });
    expect(classifyReturn('S5')).toMatchObject({ ok: true, kind: 'return' });
    expect(classifyReturn('S6')).toMatchObject({ ok: true, kind: 'return' });
    expect(classifyReturn('S7')).toMatchObject({ ok: true, kind: 'return' });
  });

  it('未分派 / 已在分派阶段 / 终态不可退单', () => {
    expect(classifyReturn('S1').ok).toBe(false);
    expect(classifyReturn('S2').ok).toBe(false);
    expect(classifyReturn('S3').ok).toBe(false);
    expect(classifyReturn('S8').ok).toBe(false);
    expect(classifyReturn('lost').ok).toBe(false);
  });

  it('普通阶段推进仍不允许跳回 S3（退单边只由退单动作写入）', () => {
    expect(classifyTransition('S5', 'S3').ok).toBe(false);
    expect(classifyTransition('S7', 'S3').ok).toBe(false);
  });

  it('链校验：退单事件放行并回到 S3，后续可重新推进', () => {
    const ok = validateEventChain([
      { from: null, to: 'S1' },
      { from: 'S1', to: 'S2' },
      { from: 'S2', to: 'S3' },
      { from: 'S3', to: 'S4' },
      { from: 'S4', to: 'S5', toSub: 'S5-1' },
      { from: 'S5', to: 'S5', fromSub: 'S5-1', toSub: 'S5-2' },
      { from: 'S5', to: 'S3', fromSub: 'S5-2', kind: 'return' },
      { from: 'S3', to: 'S4' },
    ]);
    expect(ok.ok).toBe(true);
  });

  it('链校验：退单事件只能回到 S3', () => {
    const bad = validateEventChain([
      { from: null, to: 'S1' },
      { from: 'S1', to: 'S2' },
      { from: 'S2', to: 'S3' },
      { from: 'S3', to: 'S4' },
      { from: 'S4', to: 'S2', kind: 'return' },
    ]);
    expect(bad.ok).toBe(false);
  });
});

describe('S5 商机跟进子阶段（S5-1 首响 / S5-2 二次跟进 / S5-3 三次跟进）', () => {
  it('只允许相邻推进，不跳档不回退', () => {
    expect(classifySubTransition('S5-1', 'S5-2')).toMatchObject({ ok: true, kind: 'advance' });
    expect(classifySubTransition('S5-2', 'S5-3')).toMatchObject({ ok: true, kind: 'advance' });
    expect(classifySubTransition('S5-1', 'S5-3').ok).toBe(false);
    expect(classifySubTransition('S5-2', 'S5-1').ok).toBe(false);
    expect(classifySubTransition('S5-2', 'S5-2').ok).toBe(false);
  });

  it('进入 S5 的落档：自 S4 及更早可落首响或二次跟进；自 S6 回退只落三次跟进', () => {
    expect(isSubStageEntryAllowed('S4', 'S5-1')).toBe(true);
    expect(isSubStageEntryAllowed('S4', 'S5-2')).toBe(true);
    expect(isSubStageEntryAllowed('S4', 'S5-3')).toBe(false);
    expect(isSubStageEntryAllowed('S6', 'S5-3')).toBe(true);
    expect(isSubStageEntryAllowed('S6', 'S5-1')).toBe(false);
  });

  it('子阶段码值判定', () => {
    expect(isFunnelSubStage('S5-1')).toBe(true);
    expect(isFunnelSubStage('S5')).toBe(false);
    expect(isFunnelSubStage('S6')).toBe(false);
  });

  it('链校验：S5 内部子阶段推进合法，跳档与回退拦截', () => {
    const base = [{ from: null, to: 'S1' as const }, { from: 'S1' as const, to: 'S2' as const }, { from: 'S2' as const, to: 'S3' as const }, { from: 'S3' as const, to: 'S4' as const }];
    const ok = validateEventChain([
      ...base,
      { from: 'S4', to: 'S5', toSub: 'S5-1' },
      { from: 'S5', to: 'S5', fromSub: 'S5-1', toSub: 'S5-2' },
      { from: 'S5', to: 'S5', fromSub: 'S5-2', toSub: 'S5-3' },
      { from: 'S5', to: 'S6', fromSub: 'S5-3' },
    ]);
    expect(ok.ok).toBe(true);

    const jump = validateEventChain([...base, { from: 'S4', to: 'S5', toSub: 'S5-1' }, { from: 'S5', to: 'S5', fromSub: 'S5-1', toSub: 'S5-3' }]);
    expect(jump.ok).toBe(false);

    const badEntry = validateEventChain([...base, { from: 'S4', to: 'S5', toSub: 'S5-3' }]);
    expect(badEntry.ok).toBe(false);

    const subOnOther = validateEventChain([...base, { from: 'S4', to: 'S5', toSub: 'S5-1' }, { from: 'S5', to: 'S6', fromSub: 'S5-1', toSub: 'S5-2' }]);
    expect(subOnOther.ok).toBe(false);
  });

  it('历史事件（无子阶段字段）仍放行', () => {
    const legacy = validateEventChain([
      { from: null, to: 'S1' },
      { from: 'S1', to: 'S2' },
      { from: 'S2', to: 'S3' },
      { from: 'S3', to: 'S4' },
      { from: 'S4', to: 'S5' },
      { from: 'S5', to: 'S6' },
    ]);
    expect(legacy.ok).toBe(true);
  });
});

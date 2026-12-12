// agent-core 治理骨架冒烟测试（WP-01 占位，随 WP-14 扩展）。
import { describe, expect, it } from 'vitest';
import { authorizeAction, type Policy } from './guardrails.js';

const P = (tool: string, decision: Policy['decision'], isHardRule = true): Policy => ({
  tool,
  decision,
  isHardRule,
});

describe('authorizeAction 三态授权', () => {
  it('命中 deny → 拦截', () => {
    const r = authorizeAction({ tool: 'delete_all', args: {} }, [P('delete_all', 'deny')]);
    expect(r.decision).toBe('deny');
  });
  it('命中 ask → 需人工确认', () => {
    const r = authorizeAction({ tool: 'send_mail', args: {} }, [P('send_mail', 'ask')]);
    expect(r.decision).toBe('ask');
  });
  it('承诺类无红线 → ask 强制审定', () => {
    const r = authorizeAction({ tool: 'quote', args: {}, tier: 'commit' }, [P('other', 'deny')]);
    expect(r.decision).toBe('ask');
  });
  it('信息类无匹配 → allow', () => {
    const r = authorizeAction({ tool: 'read', args: {}, tier: 'info' }, [P('other', 'deny')]);
    expect(r.decision).toBe('allow');
  });
  it('deny 优先于 ask/allow，不可被多轮绕过', () => {
    const r = authorizeAction({ tool: 'x', args: {}, tier: 'info' }, [P('x', 'ask'), P('*', 'deny')]);
    expect(r.decision).toBe('deny');
  });
});

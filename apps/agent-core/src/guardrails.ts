// Agent 执行前三态授权 allow/ask/deny（M9-05）+ 高危不可被多轮对话绕过。
// is_hard_rule 红线不可降级；命中即 deny/ask，绝不静默放行。完整策略随 WP-14 落地。
export type Decision = 'allow' | 'ask' | 'deny';

export interface AgentAction {
  tool: string;
  args: Record<string, unknown>;
  tier?: 'info' | 'commit'; // 承诺类动作受知识证据门控
}

export interface Policy {
  tool: string;
  decision: Decision;
  isHardRule: boolean;
}

export interface GuardResult {
  decision: Decision;
  reason: string;
  hardRule: boolean;
}

export function authorizeAction(action: AgentAction, policies: Policy[]): GuardResult {
  const matched = policies.filter((p) => p.tool === action.tool || p.tool === '*');
  if (matched.some((p) => p.decision === 'deny')) {
    return { decision: 'deny', reason: '命中 deny 策略，前置拦截', hardRule: true };
  }
  if (matched.some((p) => p.decision === 'ask')) {
    return { decision: 'ask', reason: '需人工确认（执行前授权）', hardRule: true };
  }
  // 承诺类无已验证知识引用时降级为 ask（M7 门控，WP-12A/12 强化）
  if (action.tier === 'commit') {
    return { decision: 'ask', reason: '承诺类动作强制人工审定', hardRule: false };
  }
  return { decision: 'allow', reason: '默认放行（信息类且无红线）', hardRule: false };
}

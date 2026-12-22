// Agent 动作三态授权 allow/ask/deny + 生命周期策略（WP-14 / M9-05 事中拦截）。
// agent_policy 决策合并（deny>ask>allow）、is_hard_rule 不可被高优先级 allow 降级；
// 组合闸门（riskgate）+ 承诺门控（tier=commit 强制 ask）+ 多轮对话防绕过（一旦 deny/ask 不被后续 allow 洗白）。
// 纯确定性、可 100% 单测；实际写库/出站由 api guardrail 服务串联并写 agent_audit_event。

import { evaluateRiskGate, type GateInput, type RiskGateConfig, DEFAULT_RISK_GATE } from './riskgate.js';

export type AuthzDecision = 'allow' | 'ask' | 'deny';

/** 授权三态的中文名（页面展示、判定说明共用；页面一律不露英文码）。 */
export const AUTHZ_DECISION_LABELS: Record<AuthzDecision, string> = {
  allow: '放行',
  ask: '需人工确认',
  deny: '拒绝',
};

/** 授权三态码 → 中文名；未登记的脏值原样返回（不静默吞掉）。 */
export function authzDecisionLabel(decision: string): string {
  return AUTHZ_DECISION_LABELS[decision as AuthzDecision] ?? decision;
}

/** 动作标识 → 中文名（页面展示用；未登记的自定义动作原样返回）。 */
export const GUARDRAIL_TOOL_LABELS: Record<string, string> = {
  '*': '全部动作（全局）',
  commit_action: '承诺类动作（报价审批、合同签署等）',
  external_send: '对外发送（邮件、消息等）',
  bulk_delete: '批量删除',
  inbound_pull: '渠道拉取',
  'quotation.approve': '报价审批',
  'quotation.commit': '报价承诺',
  'message.send': '发送消息',
  'customer.merge': '客户合并',
  'knowledge.edit': '知识条目修改',
  'ferry.export': '数据摆渡导出',
};

export function guardrailToolLabel(tool: string): string {
  return GUARDRAIL_TOOL_LABELS[tool] ?? tool;
}

export interface PolicyRule {
  tool: string; // 工具/动作标识，'*' 表全局
  decision: AuthzDecision;
  isHardRule: boolean; // 硬规则：不可被任何其他 allow 覆盖/降级
  note?: string;
}

const RANK: Record<AuthzDecision, number> = { allow: 0, ask: 1, deny: 2 };
function worst(a: AuthzDecision, b: AuthzDecision): AuthzDecision {
  return RANK[b] > RANK[a] ? b : a;
}

/** 策略合并：命中工具（或通配）的规则取最严；任一 deny 即 deny；deny 不可被 allow 覆盖。 */
export function mergePolicyDecision(tool: string, policies: PolicyRule[]): { decision: AuthzDecision; hardRule: boolean; matched: PolicyRule[] } {
  const matched = policies.filter((p) => p.tool === tool || p.tool === '*');
  let decision: AuthzDecision = 'allow';
  let hardRule = false;
  for (const p of matched) {
    decision = worst(decision, p.decision);
    if (p.isHardRule && p.decision !== 'allow') hardRule = true;
  }
  return { decision, hardRule, matched };
}

export interface GuardAction extends GateInput {
  tool: string;
  tier?: 'info' | 'commit'; // 承诺类动作受知识证据门控（M7）→ 至少 ask
}

export interface GuardContext {
  policies?: PolicyRule[];
  riskConfig?: RiskGateConfig;
  priorDecisions?: AuthzDecision[]; // 同 trace 先前轮次的授权（防多轮绕过）
}

export interface GuardResult {
  decision: AuthzDecision;
  hardRule: boolean;
  reasons: string[];
}

/**
 * 执行前综合授权：闸门 ∪ 策略 ∪ 承诺门控 → 取最严；
 * 多轮防绕过：先前已 deny/ask（尤其 hardRule）不得被本轮 allow 洗白（只能维持或更严）。
 */
export function authorizeGuardrail(action: GuardAction, ctx: GuardContext = {}): GuardResult {
  const reasons: string[] = [];
  const gate = evaluateRiskGate(action, ctx.riskConfig ?? DEFAULT_RISK_GATE);
  let decision: AuthzDecision = gate.decision;
  let hardRule = gate.hardRule;
  reasons.push(...gate.reasons);

  const pol = mergePolicyDecision(action.tool, ctx.policies ?? []);
  if (RANK[pol.decision] > RANK[decision]) {
    decision = pol.decision;
    for (const m of pol.matched.filter((x) => x.decision === pol.decision)) {
      reasons.push(m.note ?? `策略「${guardrailToolLabel(m.tool)}」→ ${authzDecisionLabel(pol.decision)}`);
    }
  }
  if (pol.hardRule) hardRule = true;

  // 承诺类动作：知识门控强制人工审定（即使无命中）
  if (action.tier === 'commit' && RANK[decision] < RANK['ask']) {
    decision = 'ask';
    reasons.push('承诺类动作强制人工审定（M7 门控）');
  }

  // 多轮对话防绕过：先前轮次若已 deny/ask，本轮不得放松到更松（除非先前非硬规则且本轮独立更严判定）
  for (const prior of ctx.priorDecisions ?? []) {
    if (RANK[prior] > RANK[decision]) {
      // 先前更严 → 维持先前，标记防绕过；硬规则永不可降级
      decision = prior;
      hardRule = true;
      reasons.push('多轮防绕过：先前授权更严，本轮不可降级');
    }
  }

  return { decision, hardRule, reasons };
}

/** 熔断：一键 deny 全局写/出站动作（硬规则，覆盖所有 allow）。 */
export const CIRCUIT_BREAKER_RULE: PolicyRule = { tool: '*', decision: 'deny', isHardRule: true, note: '全局熔断：暂停所有对外/写动作' };

export function withCircuitBreaker(policies: PolicyRule[], engaged: boolean): PolicyRule[] {
  return engaged ? [CIRCUIT_BREAKER_RULE, ...policies] : policies;
}

// 生命周期 Hooks：意图→规划→授权→工具→产出，全链路写入 agent_audit_event（仅追加，≥2 年）。
// 每次工具调用/授权决策带 traceId，支持回放。DLP 本地脱敏在出口前执行（不依赖云端）。
import { randomUUID } from 'node:crypto';
import type { AgentAction, Decision } from './guardrails.js';

export type HookPhase = 'intent' | 'plan' | 'authorize' | 'tool' | 'output';

export interface AuditEvent {
  traceId: string;
  phase: HookPhase;
  payload: Record<string, unknown>;
  at: string;
}

export class AgentRunContext {
  readonly traceId: string;
  private readonly events: AuditEvent[] = [];
  constructor(traceId = randomUUID()) {
    this.traceId = traceId;
  }
  emit(phase: HookPhase, payload: Record<string, unknown>): void {
    this.events.push({ traceId: this.traceId, phase, payload, at: new Date().toISOString() });
  }
  recordDecision(action: AgentAction, decision: Decision, reason: string): void {
    this.emit('authorize', { tool: action.tool, decision, reason, hardRule: decision !== 'allow' });
  }
  drain(): AuditEvent[] {
    return this.events.splice(0, this.events.length);
  }
}

// DLP 占位：PII/凭据/成本字段出口前本地脱敏（完整规则见 WP-14）。
export function dlpMask(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email:redacted]')
    .replace(/\b\d{6,}\b/g, '[digits:redacted]');
}

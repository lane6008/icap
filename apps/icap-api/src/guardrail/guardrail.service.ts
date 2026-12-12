// 风控闸门 + 安全护栏编排（WP-14 / M8-05/06）。
// 四道防线落地：事前识别（入站注入清洗 + DLP）、事中拦截（执行前三态授权 + 熔断，硬规则不可降级）、
//   事后恢复（批量阈值审批 + 软删除留快照 + 整轮回滚）、全程留痕（agent_audit_event 仅追加，traceId 回放）。
// 判定口径全部下沉 @icap/domain security/*；本服务串联策略加载 + 配置"保存前跑通才生效" + 审计。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  approveSnapshot,
  allowIntoContext,
  authorizeGuardrail,
  canRollback,
  evaluateBatchAction,
  gateOutbound,
  maskDlp,
  runGateTestSuite,
  sanitizeInbound,
  validateRiskGateConfig,
  DEFAULT_RISK_GATE,
  type AuthzDecision,
  type GateDecision,
  type PolicyRule,
  type RiskGateConfig,
  type SnapshotStatus,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

interface PolicyRow {
  id: number;
  code: string;
  tool: string;
  decision: AuthzDecision;
  is_hard_rule: boolean;
  note: string | null;
  conditions: Record<string, unknown>;
  active: boolean;
}

export interface ActionInput {
  tool: string;
  tier?: 'info' | 'commit';
  discountRate?: number;
  amountUsd?: number;
  paymentRisk?: string | null;
  text?: string | null;
  highRiskClause?: boolean;
  priorDecisions?: AuthzDecision[];
}

@Injectable()
export class GuardrailService {
  private readonly logger = new Logger('guardrail');

  // —— 事前识别：入站注入 + 出口 DLP ——
  /** 入站扫描：命中高危拒绝入上下文；中危清洗后放行；全程留痕。 */
  async scanInbound(text: string, actorUserId?: number): Promise<{ allow: boolean; severity: string; confidence: number; cleaned: string; flagged: boolean; matched: string[] }> {
    const ctx = allowIntoContext(text ?? '');
    const det = ctx.detection;
    const sanitized = ctx.allow ? sanitizeInbound(text ?? '', det) : null;
    const cleaned = ctx.allow ? (det.severity === 'medium' ? (sanitized?.cleaned ?? det.normalized) : det.normalized) : '';
    await this.#audit(actorUserId ?? 0, 'inbound_scan', ctx.allow ? 'allow' : 'deny', { severity: det.severity, confidence: det.confidence, matched: det.matched.map((m) => m.name), tool: 'inbound' });
    this.logger.log(JSON.stringify({ event: 'inbound_scan', allow: ctx.allow, severity: det.severity, confidence: det.confidence }));
    return { allow: ctx.allow, severity: det.severity, confidence: det.confidence, cleaned, flagged: det.severity === 'high', matched: det.matched.map((m) => m.name) };
  }

  /** 出口扫描（对外通道）：凭据/成本阻断；PII 脱敏后放行。 */
  async scanOutbound(text: string, actorUserId?: number): Promise<{ allow: boolean; action: string; masked: string; categories: string[] }> {
    const g = gateOutbound(text ?? '');
    const masked = g.action === 'mask' ? maskDlp(text ?? '', ['pii']).masked : g.allow ? text ?? '' : '';
    await this.#audit(actorUserId ?? 0, 'outbound_scan', g.allow ? 'allow' : 'deny', { action: g.action, categories: g.scan.categories, tool: 'outbound' });
    return { allow: g.allow, action: g.action, masked, categories: g.scan.categories };
  }

  // —— 事中拦截：执行前三态授权（策略 + 闸门 + 承诺门控 + 多轮防绕过）——
  async evaluateAction(input: ActionInput, actorUserId: number): Promise<{ decision: GateDecision; hardRule: boolean; reasons: string[] }> {
    const policies = await this.#loadActivePolicies();
    const riskConfig = await this.#loadActiveRiskConfig();
    const res = authorizeGuardrail(
      { tool: input.tool, tier: input.tier, discountRate: input.discountRate, amountUsd: input.amountUsd, paymentRisk: (input.paymentRisk as RiskGateConfig['paymentRiskAsk'][number]) ?? null, text: input.text, highRiskClause: input.highRiskClause },
      { policies, riskConfig, priorDecisions: input.priorDecisions },
    );
    await this.#audit(actorUserId, input.tool, res.decision, { reasons: res.reasons, hardRule: res.hardRule, tier: input.tier ?? 'info', phase: 'authorize' });
    this.logger.log(JSON.stringify({ event: 'authorize', tool: input.tool, decision: res.decision, hardRule: res.hardRule, actorUserId }));
    return res;
  }

  // —— 策略维护（guardrail:edit）——
  async savePolicy(rule: { code: string; tool: string; decision: AuthzDecision; isHardRule: boolean; note?: string; conditions?: Record<string, unknown> }, actorUserId: number): Promise<{ id: number }> {
    if (!['allow', 'ask', 'deny'].includes(rule.decision)) throw new BadRequestException('decision 必须为 allow/ask/deny');
    const { rows } = await appPool.query(
      `INSERT INTO agent_policy (org_id, code, tool, decision, is_hard_rule, note, conditions, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
       ON CONFLICT (org_id, code) DO UPDATE
         SET tool=EXCLUDED.tool, decision=EXCLUDED.decision, is_hard_rule=EXCLUDED.is_hard_rule,
             note=EXCLUDED.note, conditions=EXCLUDED.conditions, updated_by=EXCLUDED.updated_by,
             version=agent_policy.version+1, active=true, deleted_at=NULL, updated_at=now()
       RETURNING id`,
      [ORG_ID, rule.code, rule.tool, rule.decision, rule.isHardRule, rule.note ?? null, JSON.stringify(rule.conditions ?? {}), actorUserId],
    );
    await this.#audit(actorUserId, 'policy_save', 'allow', { code: rule.code, decision: rule.decision, tool: 'guardrail' });
    return { id: Number(rows[0].id) };
  }

  async listPolicies(): Promise<PolicyRule[]> {
    return this.#loadActivePolicies();
  }

  // —— 风控闸门配置（risk_gate:edit）：保存前跑通测试集才生效 ——
  async saveRiskGateConfig(code: string, config: Partial<RiskGateConfig>, actorUserId: number): Promise<{ activated: boolean; warnings: string[]; suite: { passed: number; total: number; allPassed: boolean } }> {
    const validation = validateRiskGateConfig(config);
    const suite = runGateTestSuite(validation.effective);
    const activated = suite.allPassed;
    await appPool.query(
      `INSERT INTO risk_gate_config (org_id, code, config, suite_result, active, updated_by)
       VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6)
       ON CONFLICT (org_id, code) DO UPDATE
         SET config=EXCLUDED.config, suite_result=EXCLUDED.suite_result, active=EXCLUDED.active,
             updated_by=EXCLUDED.updated_by, version=risk_gate_config.version+1, updated_at=now()`,
      [ORG_ID, code, JSON.stringify(validation.effective), JSON.stringify(suite), activated, actorUserId],
    );
    await this.#audit(actorUserId, 'risk_gate_save', activated ? 'allow' : 'ask', { code, activated, warnings: validation.warnings, tool: 'risk_gate' });
    this.logger.log(JSON.stringify({ event: 'risk_gate_save', code, activated, passed: suite.passed, total: suite.total }));
    return { activated, warnings: validation.warnings, suite: { passed: suite.passed, total: suite.total, allPassed: suite.allPassed } };
  }

  async getRiskGateConfig(code = 'default'): Promise<unknown> {
    const { rows } = await appPool.query(`SELECT * FROM risk_gate_config WHERE org_id=$1 AND code=$2 AND deleted_at IS NULL`, [ORG_ID, code]);
    if (rows.length === 0) return { code, config: DEFAULT_RISK_GATE, active: false, note: '未配置，回落默认' };
    return rows[0];
  }

  // —— 熔断（circuit_breaker:engage）——
  async engageCircuitBreaker(engaged: boolean, actorUserId: number): Promise<{ engaged: boolean }> {
    if (engaged) {
      await appPool.query(
        `INSERT INTO agent_policy (org_id, code, tool, decision, is_hard_rule, note, active, updated_by)
         VALUES ($1,'circuit_breaker','*','deny',true,'全局熔断：暂停所有对外/写动作',true,$2)
         ON CONFLICT (org_id, code) DO UPDATE SET active=true, updated_at=now(), updated_by=$2`,
        [ORG_ID, actorUserId],
      );
    } else {
      await appPool.query(`UPDATE agent_policy SET active=false, updated_at=now(), updated_by=$2 WHERE org_id=$1 AND code='circuit_breaker'`, [ORG_ID, actorUserId]);
    }
    await this.#audit(actorUserId, 'circuit_breaker', engaged ? 'deny' : 'allow', { engaged, tool: 'guardrail' });
    this.logger.warn(JSON.stringify({ event: 'circuit_breaker', engaged, actorUserId }));
    return { engaged };
  }

  // —— 事后恢复：批量快照审批 + 整轮回滚（snapshot:rollback）——
  async createSnapshot(input: { scope: string; actorType?: string; actorId?: number; affectedCount: number; destructive: boolean; refs?: unknown[]; payload?: Record<string, unknown>; traceId?: string }): Promise<{ id: number; status: string; requiresApproval: boolean }> {
    const cfg = await this.#loadActiveRiskConfig();
    const batch = evaluateBatchAction({ count: input.affectedCount, destructive: input.destructive, threshold: cfg.batchApprovalThreshold });
    const status = batch.requiresApproval ? 'pending_approval' : 'committed';
    const { rows } = await appPool.query(
      `INSERT INTO data_snapshot (org_id, scope, actor_type, actor_id, affected_count, destructive, requires_approval, status, refs, payload, trace_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11) RETURNING id`,
      [ORG_ID, input.scope, input.actorType ?? 'user', input.actorId ?? null, input.affectedCount, input.destructive, batch.requiresApproval, status, JSON.stringify(input.refs ?? []), JSON.stringify(input.payload ?? {}), input.traceId ?? randomUUID()],
    );
    await this.#audit(input.actorId ?? 0, 'snapshot_create', batch.requiresApproval ? 'ask' : 'allow', { scope: input.scope, count: input.affectedCount, status, tool: 'snapshot' });
    return { id: Number(rows[0].id), status, requiresApproval: batch.requiresApproval };
  }

  async approveSnapshot(id: number, actorUserId: number): Promise<{ status: string }> {
    const cur = await this.#loadSnapshot(id);
    const ap = approveSnapshot(cur.status);
    if (!ap.ok) throw new ConflictException({ code: 'SNAPSHOT_NOT_APPROVABLE', message: ap.reason });
    await appPool.query(`UPDATE data_snapshot SET status='committed', approved_by=$2, approved_at=now(), updated_at=now() WHERE org_id=$1 AND id=$3`, [ORG_ID, actorUserId, id]);
    await this.#audit(actorUserId, 'snapshot_approve', 'allow', { id, tool: 'snapshot' });
    return { status: 'committed' };
  }

  async rollbackSnapshot(id: number, actorUserId: number): Promise<{ status: string }> {
    const cur = await this.#loadSnapshot(id);
    if (!canRollback(cur.status)) throw new ConflictException({ code: 'SNAPSHOT_NOT_ROLLBACKABLE', message: `${cur.status} 不可回滚（仅 committed）` });
    await appPool.query(`UPDATE data_snapshot SET status='rolled_back', rolled_back_at=now(), updated_at=now() WHERE org_id=$1 AND id=$2`, [ORG_ID, id]);
    await this.#audit(actorUserId, 'snapshot_rollback', 'allow', { id, refs: cur.affected_count, tool: 'snapshot' });
    this.logger.warn(JSON.stringify({ event: 'snapshot_rollback', id, actorUserId, affected: cur.affected_count }));
    return { status: 'rolled_back' };
  }

  // —— 全程留痕：审计导出（audit:export，≥2 年）——
  async exportAudit(limit = 500, traceId?: string): Promise<unknown[]> {
    const n = Math.min(Math.max(1, limit || 500), 5000);
    const { rows } = traceId
      ? await appPool.query(`SELECT * FROM agent_audit_event WHERE org_id=$1 AND trace_id=$2::uuid ORDER BY created_at ASC LIMIT $3`, [ORG_ID, traceId, n])
      : await appPool.query(`SELECT * FROM agent_audit_event WHERE org_id=$1 ORDER BY created_at DESC LIMIT $2`, [ORG_ID, n]);
    return rows;
  }

  // —— 内部加载 ——
  async #loadActivePolicies(): Promise<PolicyRule[]> {
    const { rows } = await appPool.query<PolicyRow>(`SELECT id, code, tool, decision, is_hard_rule, note, conditions, active FROM agent_policy WHERE org_id=$1 AND active=true AND deleted_at IS NULL ORDER BY priority`, [ORG_ID]);
    return rows.map((r) => ({ tool: r.tool, decision: r.decision, isHardRule: r.is_hard_rule, note: r.note ?? undefined }));
  }

  async #loadActiveRiskConfig(): Promise<RiskGateConfig> {
    const { rows } = await appPool.query(`SELECT config FROM risk_gate_config WHERE org_id=$1 AND active=true AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`, [ORG_ID]);
    if (rows.length === 0) return DEFAULT_RISK_GATE;
    const c = rows[0].config as Partial<RiskGateConfig>;
    return validateRiskGateConfig(c).effective;
  }

  async #loadSnapshot(id: number): Promise<{ status: SnapshotStatus; affected_count: number }> {
    const { rows } = await appPool.query(`SELECT status, affected_count FROM data_snapshot WHERE org_id=$1 AND id=$2`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`快照 ${id} 不存在`);
    return { status: rows[0].status as SnapshotStatus, affected_count: Number(rows[0].affected_count) };
  }

  async #audit(actorUserId: number, intent: string, authz: AuthzDecision, payload: Record<string, unknown>): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, plan, tool_id, authz, dlp_result, output_ref, payload)
         VALUES ($1,$2,'user',$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
        [ORG_ID, randomUUID(), actorUserId, intent, `guardrail:${String(payload.tool ?? 'guardrail')}`, String(payload.tool ?? 'guardrail'), authz, payload.categories ? 'masked' : 'clean', null, JSON.stringify(payload)].slice(0, 10),
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', error: (e as Error).message })));
  }
}

// 风控闸门 + 安全护栏编排（WP-14 / M6-07/06）。
// 四道防线落地：事前识别（入站注入清洗 + DLP）、事中拦截（执行前三态授权 + 熔断，硬规则不可降级）、
//   事后恢复（批量阈值审批 + 软删除留快照 + 整轮回滚）、全程留痕（agent_audit_event 仅追加，traceId 回放）。
// 判定口径全部下沉 @icap/domain security/*；本服务串联策略加载 + 配置"保存前跑通才生效" + 审计。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import { ApprovalRegistryService } from '../approval/approval-registry.service.js';
import { FeishuService } from '../feishu/feishu.service.js';
import {
  approveSnapshot,
  allowIntoContext,
  applyRiskGateItem,
  authorizeGuardrail,
  canRollback,
  coerceRiskGateValue,
  evaluateBatchAction,
  findRiskGateItem,
  formatRiskGateValue,
  gateOutbound,
  guardrailToolLabel,
  maskDlp,
  readRiskGateItemValue,
  riskGateLevelOptions,
  runGateTestSuite,
  sanitizeInbound,
  toRiskGateEditValue,
  validateRiskGateConfig,
  DEFAULT_RISK_GATE,
  RISK_GATE_ITEMS,
  type AuthzDecision,
  type GateDecision,
  type PolicyRule,
  type RiskGateConfig,
  type RiskGateItemValue,
  type SnapshotStatus,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
/** 闸门配置集编码（列表与审批统一走这一套）。 */
const RISK_GATE_CODE = 'default';
/** 变更申请在 rule_change_request 里的规则码（与 M6 规则变更共用表与三方留痕字段）。 */
const RISK_GATE_RULE_CODE = 'risk_gate';

interface RiskGateRow {
  config: Partial<RiskGateConfig>;
  active: boolean;
  version: number;
  updated_at: Date | string;
}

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

  constructor(
    @Optional() private readonly registry?: ApprovalRegistryService,
    @Optional() private readonly feishu?: FeishuService,
  ) {}

  // —— 事前识别：入站注入 + 出口 DLP ——
  /**
   * 入站扫描：命中高危拒绝入上下文；中危清洗后放行；全程留痕。
   * matchedNotes 为命中信号的中文说明（外贸工具箱面向业务人员展示，不直出规则码）。
   */
  async scanInbound(text: string, actorUserId?: number): Promise<{ allow: boolean; severity: string; confidence: number; cleaned: string; flagged: boolean; matched: string[]; matchedNotes: string[] }> {
    const ctx = allowIntoContext(text ?? '');
    const det = ctx.detection;
    const sanitized = ctx.allow ? sanitizeInbound(text ?? '', det) : null;
    const cleaned = ctx.allow ? (det.severity === 'medium' ? (sanitized?.cleaned ?? det.normalized) : det.normalized) : '';
    await this.#audit(actorUserId ?? 0, 'inbound_scan', ctx.allow ? 'allow' : 'deny', { severity: det.severity, confidence: det.confidence, matched: det.matched.map((m) => m.name), tool: 'inbound' });
    this.logger.log(JSON.stringify({ event: 'inbound_scan', allow: ctx.allow, severity: det.severity, confidence: det.confidence }));
    return {
      allow: ctx.allow,
      severity: det.severity,
      confidence: det.confidence,
      cleaned,
      flagged: det.severity === 'high',
      matched: det.matched.map((m) => m.name),
      matchedNotes: det.matched.map((m) => m.note),
    };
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
    // 意图固定记 authorize（页面「操作意图」列按字典转中文）；具体动作码放 payload，避免列表直出英文码。
    await this.#audit(actorUserId, 'authorize', res.decision, { tool: input.tool, reasons: res.reasons, hardRule: res.hardRule, tier: input.tier ?? 'info', phase: 'authorize' });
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

  /** 策略清单（列表页用）：含已停用行，逐行给出 策略名称 / 适用动作（中文）/ 决策 / 硬规则 / 状态。 */
  async listPolicyRows(): Promise<Array<Record<string, unknown>>> {
    const { rows } = await appPool.query<PolicyRow & { id: number; version: number; updated_at: Date | string }>(
      `SELECT id, code, tool, decision, is_hard_rule, note, active, version, updated_at
         FROM agent_policy WHERE org_id=$1 AND deleted_at IS NULL ORDER BY active DESC, priority, id`,
      [ORG_ID],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      code: r.code,
      tool: r.tool,
      tool_label: guardrailToolLabel(r.tool),
      decision: r.decision,
      is_hard_rule: r.is_hard_rule,
      note: r.note ?? '',
      active: r.active,
      version: Number(r.version),
      updated_at: r.updated_at,
    }));
  }

  /** 批量动作快照清单（列表页用）：按编号倒序，逐行给出 作用范围 / 影响条数 / 状态，供行内审批与回滚。 */
  async listSnapshots(limit = 50): Promise<Array<Record<string, unknown>>> {
    const n = Math.min(Math.max(1, Number(limit) || 50), 500);
    const { rows } = await appPool.query<{
      id: number;
      scope: string;
      actor_type: string;
      actor_id: number | null;
      affected_count: number;
      destructive: boolean;
      requires_approval: boolean;
      status: string;
      trace_id: string | null;
      created_at: Date | string;
    }>(
      `SELECT id, scope, actor_type, actor_id, affected_count, destructive, requires_approval, status, trace_id, created_at
         FROM data_snapshot WHERE org_id=$1 ORDER BY id DESC LIMIT $2`,
      [ORG_ID, n],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      scope: r.scope,
      // 展示用原文：作用范围是人工填写的业务名称，不参与枚举映射（避免与权限「数据范围」字典串味）。
      scope_label: r.scope,
      actor_type: r.actor_type,
      actor_id: r.actor_id === null ? null : Number(r.actor_id),
      affected_count: Number(r.affected_count),
      destructive: r.destructive,
      requires_approval: r.requires_approval,
      status: r.status,
      trace_id: r.trace_id,
      created_at: r.created_at,
    }));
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

  async getRiskGateConfig(code = RISK_GATE_CODE): Promise<unknown> {
    const { rows } = await appPool.query(`SELECT * FROM risk_gate_config WHERE org_id=$1 AND code=$2 AND deleted_at IS NULL`, [ORG_ID, code]);
    if (rows.length === 0) return { code, config: DEFAULT_RISK_GATE, active: false, note: '未配置，回落默认' };
    return rows[0];
  }

  // —— 闸门项目清单 + 变更审批（M6-07 列表 + 操作）——
  // 纪律：阈值只能经「申请 → 审批（不得自审）→ 跑测试集全通过才生效」变更；整包直存接口已从控制器撤下。
  /** 逐项列出闸门阈值（项目 / 阈值 / 状态），供列表页逐行操作。 */
  async listRiskGateItems(): Promise<Array<Record<string, unknown>>> {
    const row = await this.#readRiskGateRow();
    const current = validateRiskGateConfig(row?.config ?? {}).effective;
    const active = row?.active === true;
    const { rows: pendings } = await appPool.query<{ id: number; proposed_config: { item?: string; value?: RiskGateItemValue }; reason: string }>(
      `SELECT id, proposed_config, reason FROM rule_change_request
        WHERE org_id=$1 AND rule_code=$2 AND status='pending_review' ORDER BY id DESC`,
      [ORG_ID, RISK_GATE_RULE_CODE],
    );
    const pendingByItem = new Map<string, { id: number; value: RiskGateItemValue; reason: string }>();
    for (const p of pendings) {
      const item = p.proposed_config?.item;
      if (item && p.proposed_config.value !== undefined && !pendingByItem.has(item)) {
        pendingByItem.set(item, { id: Number(p.id), value: p.proposed_config.value, reason: p.reason });
      }
    }
    return RISK_GATE_ITEMS.map((def) => {
      const value = readRiskGateItemValue(current, def.key);
      const pending = pendingByItem.get(def.key);
      const shown = formatRiskGateValue(def, value);
      return {
        id: def.key,
        item: def.hardRule ? `${def.label}（硬规则）` : def.label,
        threshold: pending ? `${shown} → ${formatRiskGateValue(def, pending.value)}（待审批）` : shown,
        status: pending ? 'pending_review' : active ? 'active' : 'inactive',
        hard_rule: def.hardRule,
        value_type: def.valueType,
        // 弹窗初值：数值项给原值，档位/关键词项给中文名；提交后由 domain 归一回存储码，页面不露英文码。
        value: toRiskGateEditValue(def, value),
        options: def.valueType === 'levels' ? riskGateLevelOptions() : null,
        hint: def.hint,
        pending_id: pending?.id ?? null,
        pending_reason: pending?.reason ?? null,
        version: row?.version ?? null,
        updated_at: row?.updated_at ?? null,
      };
    });
  }

  /** 提交单项阈值变更申请（不立即生效）。 */
  async proposeRiskGateChange(input: { item: string; value: unknown; reason: string }, actorUserId: number): Promise<{ id: number; status: string }> {
    const def = findRiskGateItem(input.item ?? '');
    if (!def) throw new BadRequestException({ code: 'RISK_GATE_ITEM_UNKNOWN', message: `未知闸门项目 ${String(input.item)}` });
    const reason = String(input.reason ?? '').trim();
    if (!reason) throw new BadRequestException({ code: 'REASON_REQUIRED', message: '修改原因必填' });
    const coerced = coerceRiskGateValue(def, input.value);
    if (!coerced.ok) throw new BadRequestException({ code: 'RISK_GATE_VALUE_INVALID', message: coerced.message });
    const dup = await appPool.query<{ id: number }>(
      `SELECT id FROM rule_change_request
        WHERE org_id=$1 AND rule_code=$2 AND status='pending_review' AND proposed_config->>'item'=$3 LIMIT 1`,
      [ORG_ID, RISK_GATE_RULE_CODE, def.key],
    );
    const dupRow = dup.rows[0];
    if (dupRow) {
      throw new ConflictException({ code: 'ITEM_CHANGE_PENDING', message: `该项目已有待审批变更（#${Number(dupRow.id)}），请先审批或驳回` });
    }
    // M6-09 台账：risk_gate.change 停用 → 跳过审批环节，变更跑测试集后直接生效（申请行仍落库留痕 + 告警）
    if (this.registry && (await this.registry.actionFor('risk_gate.change')) === 'skip') {
      const ins = await appPool.query<{ id: number }>(
        `INSERT INTO rule_change_request (org_id, rule_code, proposed_config, reason, status, requested_by)
         VALUES ($1,$2,$3::jsonb,$4,'pending_review',$5) RETURNING id`,
        [ORG_ID, RISK_GATE_RULE_CODE, JSON.stringify({ item: def.key, value: coerced.value }), reason, actorUserId],
      );
      const reqId = Number(ins.rows[0]?.id ?? 0);
      this.logger.warn(
        JSON.stringify({ event: 'registry_gate_skipped', enforcerKey: 'risk_gate.change', requestId: reqId, item: def.key, note: '台账已停用「风控闸门阈值变更审批」，本次变更跳过审批直接生效（告警留痕）' }),
      );
      await this.#applyRiskGateItem(def.key, coerced.value, actorUserId, reqId, '台账停用·跳过审批直接生效');
      return { id: reqId, status: 'approved' };
    }
    const { rows } = await appPool.query<{ id: number; status: string }>(
      `INSERT INTO rule_change_request (org_id, rule_code, proposed_config, reason, status, requested_by)
       VALUES ($1,$2,$3::jsonb,$4,'pending_review',$5) RETURNING id, status`,
      [ORG_ID, RISK_GATE_RULE_CODE, JSON.stringify({ item: def.key, value: coerced.value }), reason, actorUserId],
    );
    await this.#audit(actorUserId, 'risk_gate_change_propose', 'ask', { item: def.key, tool: 'risk_gate' });
    const created = rows[0];
    if (!created) throw new Error('变更申请写入失败');
    if (this.feishu) {
      const reqId = Number(created.id);
      const capIds = await this.feishu.findUsersByCapability('risk_gate:edit', { excludeUserIds: [actorUserId] });
      const delegIds = await this.feishu.findDelegateeUserIds('risk_gate.change', { excludeUserIds: [actorUserId] });
      await this.feishu.notifyApprovalBatch([...new Set([...capIds, ...delegIds])].map((userId) => ({ userId })), {
        title: '风控阈值审批提醒：您有新的闸门阈值变更待审批',
        body: `风控阈值变更申请 #${reqId} 已提交待审批（申请人除外，禁止自审），变更理由：${reason}，请及时审批或驳回。`,
        link: '/app/M6/risk',
        traceId: `aq_rg_${reqId}`,
      });
    }
    return { id: Number(created.id), status: created.status };
  }

  /** 审批通过：合并新值 → 校验 → 跑测试集；全通过才激活，否则仅落库不生效。 */
  async approveRiskGateChange(id: number, actorUserId: number): Promise<{ status: string; version: number; activated: boolean; warnings: string[]; suite: { passed: number; total: number; allPassed: boolean } }> {
    const req = await this.#loadRiskGateChange(id);
    if (req.status !== 'pending_review') {
      throw new ConflictException({ code: 'CHANGE_NOT_PENDING', message: `变更 #${id} 当前为 ${req.status}，不可审批` });
    }
    if (req.requestedBy === actorUserId) {
      throw new ConflictException({ code: 'SELF_APPROVAL_FORBIDDEN', message: '不得审批自己提交的变更' });
    }
    const def = findRiskGateItem(req.item);
    if (!def) throw new BadRequestException({ code: 'RISK_GATE_ITEM_UNKNOWN', message: `未知闸门项目 ${req.item}` });
    const r = await this.#applyRiskGateItem(def.key, req.value, actorUserId, id, '审批通过');
    return { status: 'approved', ...r };
  }

  /** 应用单项阈值变更（审批通过 / 台账停用直接生效共用）：合并新值 → 校验 → 跑测试集；全通过才激活。 */
  async #applyRiskGateItem(
    itemKey: string,
    value: RiskGateItemValue,
    actorUserId: number,
    requestId: number | null,
    reviewNote: string,
  ): Promise<{ version: number; activated: boolean; warnings: string[]; suite: { passed: number; total: number; allPassed: boolean } }> {
    const row = await this.#readRiskGateRow();
    const current = validateRiskGateConfig(row?.config ?? {}).effective;
    const validation = validateRiskGateConfig(applyRiskGateItem(current, itemKey, value));
    const suite = runGateTestSuite(validation.effective);
    const activated = suite.allPassed;
    const version = await tx(async (q) => {
      const applied = (await q(
        `INSERT INTO risk_gate_config (org_id, code, config, suite_result, active, updated_by)
         VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6)
         ON CONFLICT (org_id, code) DO UPDATE
           SET config=EXCLUDED.config, suite_result=EXCLUDED.suite_result, active=EXCLUDED.active,
               updated_by=EXCLUDED.updated_by, version=risk_gate_config.version+1,
               deleted_at=NULL, updated_at=now()
         RETURNING version`,
        [ORG_ID, RISK_GATE_CODE, JSON.stringify(validation.effective), JSON.stringify(suite), activated, actorUserId],
      )) as { rows: Array<{ version: number }> };
      const appliedRow = applied.rows[0];
      if (!appliedRow) throw new Error('闸门配置写入失败');
      const ver = Number(appliedRow.version);
      if (requestId != null) {
        await q(
          `UPDATE rule_change_request
              SET status='approved', reviewed_by=$3, reviewed_at=now(), review_note=$5, applied_version=$4, updated_at=now()
            WHERE org_id=$1 AND id=$2`,
          [ORG_ID, requestId, actorUserId, ver, reviewNote],
        );
      }
      return ver;
    });
    await this.#audit(actorUserId, 'risk_gate_change_approve', activated ? 'allow' : 'ask', { id: requestId, item: itemKey, activated, warnings: validation.warnings, tool: 'risk_gate' });
    this.logger.log(JSON.stringify({ event: 'risk_gate_change_approve', id: requestId, item: itemKey, activated, passed: suite.passed, total: suite.total }));
    return { version, activated, warnings: validation.warnings, suite: { passed: suite.passed, total: suite.total, allPassed: suite.allPassed } };
  }

  /** 审批驳回：变更不生效，配置保持原值。 */
  async rejectRiskGateChange(id: number, actorUserId: number): Promise<{ status: string }> {
    const req = await this.#loadRiskGateChange(id);
    if (req.status !== 'pending_review') {
      throw new ConflictException({ code: 'CHANGE_NOT_PENDING', message: `变更 #${id} 当前为 ${req.status}，不可驳回` });
    }
    if (req.requestedBy === actorUserId) {
      throw new ConflictException({ code: 'SELF_APPROVAL_FORBIDDEN', message: '不得审批自己提交的变更' });
    }
    await appPool.query(
      `UPDATE rule_change_request SET status='rejected', reviewed_by=$3, reviewed_at=now(), review_note='审批驳回', updated_at=now()
        WHERE org_id=$1 AND id=$2`,
      [ORG_ID, id, actorUserId],
    );
    await this.#audit(actorUserId, 'risk_gate_change_reject', 'deny', { id, item: req.item, tool: 'risk_gate' });
    return { status: 'rejected' };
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
    if (batch.requiresApproval && this.feishu) {
      const snapId = Number(rows[0].id);
      const ids = await this.feishu.findUsersByCapability('snapshot:rollback', { excludeUserIds: input.actorId != null ? [input.actorId] : [] });
      await this.feishu.notifyApprovalBatch(ids.map((userId) => ({ userId })), {
        title: '快照审批提醒：有批量操作数据快照待审批',
        body: `数据快照 #${snapId}（范围 ${input.scope}，影响 ${input.affectedCount} 条${input.destructive ? '，破坏性批量操作' : ''}）超过批量阈值，须审批通过后方可继续，请及时处理。`,
        link: '/app/M9/guardrail',
        traceId: `aq_snap_${snapId}`,
      });
    }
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

  async #readRiskGateRow(): Promise<RiskGateRow | null> {
    const { rows } = await appPool.query<RiskGateRow>(
      `SELECT config, active, version, updated_at FROM risk_gate_config WHERE org_id=$1 AND code=$2 AND deleted_at IS NULL`,
      [ORG_ID, RISK_GATE_CODE],
    );
    return rows[0] ?? null;
  }

  async #loadRiskGateChange(id: number): Promise<{ item: string; value: RiskGateItemValue; status: string; requestedBy: number }> {
    const { rows } = await appPool.query<{ proposed_config: { item?: string; value?: RiskGateItemValue }; status: string; requested_by: number }>(
      `SELECT proposed_config, status, requested_by FROM rule_change_request WHERE org_id=$1 AND rule_code=$2 AND id=$3`,
      [ORG_ID, RISK_GATE_RULE_CODE, id],
    );
    const changeRow = rows[0];
    if (!changeRow) throw new NotFoundException(`变更 #${id} 不存在`);
    const cfg = changeRow.proposed_config ?? {};
    if (!cfg.item || cfg.value === undefined) throw new BadRequestException({ code: 'CHANGE_PAYLOAD_INVALID', message: `变更 #${id} 载荷不完整` });
    return { item: cfg.item, value: cfg.value, status: changeRow.status, requestedBy: Number(changeRow.requested_by) };
  }

  async #audit(actorUserId: number, intent: string, authz: AuthzDecision, payload: Record<string, unknown>): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, plan, tool_id, authz, dlp_result, output_ref, payload)
         VALUES ($1,$2,'user',$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
        [ORG_ID, randomUUID(), actorUserId, intent, `guardrail:${String(payload.tool ?? 'guardrail')}`, String(payload.tool ?? 'guardrail'), authz, payload.categories ? 'masked' : 'clean', null, JSON.stringify(payload)],
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', error: (e as Error).message })));
  }
}

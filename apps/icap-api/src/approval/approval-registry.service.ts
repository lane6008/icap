// M6-10 唯一定义入口的执行侧读源（迁移 0071/0072 配套）：业务执行必从这里读取审批规则与委托事项。
// 纪律：每次实时查库不缓存（台账保存即生效，与 M6 超时规则同款口径）；台账缺行（属主误删内置行）
//   一律回退词表默认并告警（fail-closed），不让定义缺失阻断业务；判定纯逻辑在 @icap/domain/approval。
//   0072 起 rules 为结构化定义 { when, then }——触发条件与执行动作均以台账为准（改这里＝改行为）。
import { Injectable, Logger } from '@nestjs/common';
import { appPool } from '@icap/db';
import { DEFAULT_QUOT_TIER_RULES, delegationMatches, enforcerSpecOf, gateAction, normalizeQuotTierRules, readEnforcerDefinition, type EnforcerDefinition, type GateAction, type QuotTierRules } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

// then 中"等价于跳过阻断环节"的动作（其余 require_*/escalate/block 均落到 enforce 分支）
const BYPASS_THEN: readonly GateAction[] = ['skip', 'auto_apply', 'self_decide'];

export interface GateRow {
  id: number;
  enabled: boolean;
  mandatory: boolean;
  rules: Record<string, unknown> | null;
}

export interface ActiveDelegation {
  id: number;
  delegatorId: number;
  delegateeId: number;
  /** 受托人关联的 person.id（发送门按 person 口径比对，沿用原事件委托表 COALESCE(du.person_id, delegatee_id)）。 */
  delegateePersonId: number;
  refType: string | null;
  refId: number | null;
  untilAt: Date | null;
}

/** 受托人可代行的范围：委托人账号 + 委托人持有的角色码（工作台按角色取待办时需用）。 */
export interface DelegateeScope {
  userIds: number[];
  roles: string[];
}

@Injectable()
export class ApprovalRegistryService {
  private readonly logger = new Logger(ApprovalRegistryService.name);

  /** 按执行点关联键取台账闸门行（内置行由 0071 回填；缺行返回 null，调用方按代码默认走）。 */
  async getGate(enforcerKey: string): Promise<GateRow | null> {
    const { rows } = await appPool.query(
      `SELECT a.id, a.enabled, a.mandatory, a.rules FROM approval_item a
        WHERE a.org_id=$1 AND a.enforcer_key=$2 AND a.deleted_at IS NULL LIMIT 1`,
      [ORG_ID, enforcerKey],
    );
    if (rows.length === 0) return null;
    const r = rows[0] as { id: number; enabled: boolean; mandatory: boolean; rules: Record<string, unknown> | null };
    return { id: Number(r.id), enabled: r.enabled === true, mandatory: r.mandatory === true, rules: r.rules ?? null };
  }

  /**
   * 报价档位规则（quotation.tier 执行点）：
   * · enforce + rules：台账启用，rules 为 NULL/非法时用代码默认（非法一并告警，不静默吞）；
   * · skip：内置行被停用 → 执行点跳过分级审批（全部按自决处理）但必须出告警留痕（调用方写审计）。
   */
  async quotTier(): Promise<{ action: 'enforce'; rules: QuotTierRules } | { action: 'skip' }> {
    const gate = await this.getGate('quotation.tier');
    if (gate == null) {
      this.logger.warn(JSON.stringify({ event: 'registry_gate_missing', enforcerKey: 'quotation.tier', fallback: 'defaults' }));
      return { action: 'enforce', rules: { ...DEFAULT_QUOT_TIER_RULES } };
    }
    if (gateAction(gate) === 'skip') return { action: 'skip' };
    // 0072 结构化：阈值落在 rules.when；then 锁定 require_approval（分档→审批链铁律，不改动作）
    const def = readEnforcerDefinition('quotation.tier', gate.rules);
    if (def == null) {
      this.logger.warn(JSON.stringify({ event: 'registry_rules_invalid', enforcerKey: 'quotation.tier', fallback: 'defaults' }));
      return { action: 'enforce', rules: { ...DEFAULT_QUOT_TIER_RULES } };
    }
    const norm = normalizeQuotTierRules(def.when);
    if (!norm.ok) {
      this.logger.warn(JSON.stringify({ event: 'registry_rules_invalid', enforcerKey: 'quotation.tier', message: norm.message, fallback: 'defaults' }));
      return { action: 'enforce', rules: { ...DEFAULT_QUOT_TIER_RULES } };
    }
    return { action: 'enforce', rules: norm.value };
  }

  /**
   * 通用闸门动作（台账驱动，所有可停用执行点共用）：
   * · enforce：闸门启用（或台账缺行，按 fail-closed 走既有纪律并告警）；
   * · skip：台账行被停用 → 执行点跳过该环节，调用方必须写告警留痕（日志 + 审计 reason）。
   */
  async actionFor(enforcerKey: string): Promise<'enforce' | 'skip'> {
    const gate = await this.getGate(enforcerKey);
    if (gate == null) {
      this.logger.warn(JSON.stringify({ event: 'registry_gate_missing', enforcerKey, fallback: 'enforce' }));
      return 'enforce';
    }
    // 停用优先（非强制行 enabled=false）
    if (gateAction(gate) === 'skip') {
      this.logger.warn(JSON.stringify({ event: 'registry_gate_skipped', enforcerKey, gateId: gate.id, note: '台账停用该闸门，本次执行跳过（告警留痕）' }));
      return 'skip';
    }
    // 台账 then 动作驱动：bypass 类动作（skip/auto_apply/self_decide）等价跳过该阻断环节（告警留痕）
    const def = readEnforcerDefinition(enforcerKey, gate.rules);
    if (def && BYPASS_THEN.includes(def.then)) {
      this.logger.warn(JSON.stringify({ event: 'registry_gate_action_bypass', enforcerKey, then: def.then, note: '台账执行动作为跳过/直接生效，本次执行跳过该环节（告警留痕）' }));
      return 'skip';
    }
    return 'enforce';
  }

  /**
   * 结构化执行定义（0072 权威形状 { when, then }）：执行侧「触发条件 + 执行动作」的唯一读源。
   * 缺行/非法 fail-closed 回词表默认（then=thenDefault、when={}＝各触发参数用代码默认），并告警留痕。
   */
  async definitionFor(enforcerKey: string): Promise<EnforcerDefinition> {
    const spec = enforcerSpecOf(enforcerKey);
    const fallback: EnforcerDefinition = { when: {}, then: spec?.thenDefault ?? 'require_approval' };
    const gate = await this.getGate(enforcerKey);
    if (gate == null) {
      this.logger.warn(JSON.stringify({ event: 'registry_gate_missing', enforcerKey, fallback: 'spec_default' }));
      return fallback;
    }
    const def = readEnforcerDefinition(enforcerKey, gate.rules);
    if (def == null) {
      this.logger.warn(JSON.stringify({ event: 'registry_rules_invalid', enforcerKey, fallback: 'spec_default' }));
      return fallback;
    }
    return def;
  }

  /** 触发条件参数（when）；无触发参数或非法回落时返回 {}（＝各参数用代码默认）。 */
  async triggerFor(enforcerKey: string): Promise<Record<string, unknown>> {
    return (await this.definitionFor(enforcerKey)).when;
  }

  /** 执行动作（then）：读台账结构化定义；铁律行锁死为词表缺省值。 */
  async actionSpecFor(enforcerKey: string): Promise<GateAction> {
    return (await this.definitionFor(enforcerKey)).then;
  }

  /** 会签触发面（quotation.countersign.*）：读台账 when.applyTo；缺省/非法返回 null（调用方用代码默认）。 */
  async countersignTrigger(enforcerKey: string): Promise<{ applyTo: 'all' | 'non_standard' } | null> {
    if (!enforcerKey.startsWith('quotation.countersign.')) return null;
    const def = await this.definitionFor(enforcerKey);
    const applyTo = (def.when as { applyTo?: unknown }).applyTo;
    return applyTo === 'all' || applyTo === 'non_standard' ? { applyTo } : null;
  }

  /** 某执行点的生效委托行（enabled + 未过期；范围过滤交调用方逐行 delegationMatches 或 here via ctx）。 */
  async activeDelegations(enforcerKey: string): Promise<ActiveDelegation[]> {
    const { rows } = await appPool.query(
      `SELECT d.id, d.delegator_id, d.delegatee_id, COALESCE(du.person_id, d.delegatee_id) AS delegatee_person_id,
              d.ref_type, d.ref_id, d.until_at
         FROM approval_item d
         JOIN approval_item t ON t.org_id = d.org_id AND t.id = d.target_item_id AND t.deleted_at IS NULL
         LEFT JOIN icap_user du ON du.org_id = d.org_id AND du.id = d.delegatee_id AND du.deleted_at IS NULL
        WHERE d.org_id=$1 AND t.enforcer_key=$2 AND d.kind = 'delegation' AND d.enabled AND d.deleted_at IS NULL
          AND (d.until_at IS NULL OR d.until_at >= now())
        ORDER BY d.id`,
      [ORG_ID, enforcerKey],
    );
    return rows.map((r: Record<string, unknown>) => ({
      id: Number(r.id),
      delegatorId: Number(r.delegator_id),
      delegateeId: Number(r.delegatee_id),
      delegateePersonId: Number(r.delegatee_person_id),
      refType: (r.ref_type as string | null) ?? null,
      refId: r.ref_id == null ? null : Number(r.ref_id),
      untilAt: (r.until_at as Date | null) ?? null,
    }));
  }

  /** 委托人的生效受托人集合（按业务上下文过滤范围/有效期；now 缺省取当前时间）。 */
  async delegateeIdsFor(enforcerKey: string, delegatorId: number, ctx: { customerId?: number | null; now?: Date } = {}): Promise<number[]> {
    const rows = await this.activeDelegations(enforcerKey);
    return this.matchDelegateeIds(rows, delegatorId, ctx);
  }

  /** 纯匹配（已取到委托行时复用，避免重复查库）。 */
  matchDelegateeIds(rows: ActiveDelegation[], delegatorId: number, ctx: { customerId?: number | null; now?: Date } = {}): number[] {
    const now = ctx.now ?? new Date();
    const ids = rows.filter((r) => r.delegatorId === delegatorId && delegationMatches(r, { now, customerId: ctx.customerId ?? null })).map((r) => r.delegateeId);
    return [...new Set(ids)];
  }

  /** 反查（某执行点）：我作为受托人可代行哪些委托人的职责（借委托人的权限过闸，须留「受委托代行」痕迹）。 */
  async principalsOf(enforcerKey: string, delegateeId: number, ctx: { customerId?: number | null; now?: Date } = {}): Promise<number[]> {
    const rows = await this.activeDelegations(enforcerKey);
    return this.matchPrincipalIds(rows, delegateeId, ctx);
  }

  /** 反查纯匹配（已取到委托行时复用）。 */
  matchPrincipalIds(rows: ActiveDelegation[], delegateeId: number, ctx: { customerId?: number | null; now?: Date } = {}): number[] {
    const now = ctx.now ?? new Date();
    const ids = rows.filter((r) => r.delegateeId === delegateeId && delegationMatches(r, { now, customerId: ctx.customerId ?? null })).map((r) => r.delegatorId);
    return [...new Set(ids)];
  }

  /**
   * 受托人可见性范围（工作台待办聚合用）：一次取回「我受托代行的委托人账号 + 这些账号持有的角色」，
   * 使按角色 / 按指派账号取数的队列都能把委托人的待办并入受托人视角。enforcerKeys 缺省=全部委托事项。
   */
  async scopeForDelegatee(delegateeId: number, enforcerKeys?: string[]): Promise<DelegateeScope> {
    const empty: DelegateeScope = { userIds: [], roles: [] };
    const { rows } = await appPool.query(
      `SELECT DISTINCT d.delegator_id
         FROM approval_item d
         JOIN approval_item t ON t.org_id = d.org_id AND t.id = d.target_item_id AND t.deleted_at IS NULL
        WHERE d.org_id=$1 AND d.kind='delegation' AND d.enabled AND d.deleted_at IS NULL AND d.delegatee_id=$2
          AND (d.until_at IS NULL OR d.until_at >= now())
          AND ($3::text[] IS NULL OR t.enforcer_key = ANY($3))`,
      [ORG_ID, delegateeId, enforcerKeys && enforcerKeys.length > 0 ? enforcerKeys : null],
    );
    const userIds = rows.map((r: Record<string, unknown>) => Number(r.delegator_id)).filter((n: number) => Number.isFinite(n) && n > 0 && n !== delegateeId);
    if (userIds.length === 0) return empty;
    const { rows: rs } = await appPool.query(
      `SELECT DISTINCT ur.role_code FROM icap_user_role ur WHERE ur.org_id=$1 AND ur.user_id = ANY($2::bigint[])`,
      [ORG_ID, userIds],
    );
    return { userIds, roles: rs.map((r: Record<string, unknown>) => String(r.role_code)) };
  }
}

// 报价单 + 审批流编排（WP-13 / M3-05-01/03/06/07）。
// 结构化报价（要素完整性缺项禁提审）→ 成本链（缺项仅待核价、禁 AI 补数字）→ 税则校验（含税术语降级强制人工确认）
//   → 审批流（预定价格政策与审批授权档位 resolveApprovalTier：自决/上级；财务会签必签，非标追加产品会签，
//     由 quotation_signer 指定账号、缺人升级 sales_manager→gm→owner 并告警、经飞书提醒；审批 SLA 走工作日历）。
// 已批准版本不可覆盖（新版本另起版本链）；税则/退税率仅引用 M7 已验证条目。判定口径下沉 @icap/domain。
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  approverValid,
  blocksAutoSend,
  buildQuotationPreview,
  canQuotTransition,
  checkElementsComplete,
  checkTariff,
  computeCostChain,
  isSelfDecision,
  isTaxInclusive,
  isVersionLocked,
  resolveApprovalTier,
  requiredCountersigns,
  DEFAULT_QUOT_TIER_RULES,
  gateAction,
  isEnforcerKey,
  QUOT_ELEMENT_LABELS,
  type ApprovalTier,
  type CostSnapshotInput,
  type ProductType,
  type QuotStatus,
  type QuotTierRules,
  type SignerFunction,
  type TariffCheckResult,
} from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { ApprovalRegistryService } from '../approval/approval-registry.service.js';
import { TripgateService } from '../triplegate/triplegate.service.js';
import { FeishuService } from '../feishu/feishu.service.js';
import { FunnelService } from '../funnel/funnel.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
// 本阶段反倾销/税则数据源未接入（P2），一律降级强制人工确认，绝不静默放行。
const TARIFF_AUTO = false;
const APPROVAL_SLA_WORK_HOURS = 8; // ≤1 工作日
// 进入报价环节的漏斗阶段：S5 商机跟进（首响已发）起可出单，S6/S7 仍可改价重出单；S1–S4 未到此环节，S8/lost 已闭环。
const QUOTE_STAGES = ['S5', 'S6', 'S7'];

// 逐询盘的报价进展（最新一版报价单 + 最小 seq 的待决职能会签节点 + 是否已有已批准单）。
// 上级（supervisor）待决节点不在此取：它由「报价单」列表的批准 / 驳回入口处理，与本列表的会签决定分属两种能力。
const QUOT_PROGRESS_SQL = `
  SELECT i.id                                                                 AS inquiry_id,
         c.company_name,
         lv.id                                                                AS quotation_id,
         lv.version                                                           AS quotation_version,
         lv.status                                                            AS quotation_status,
         lv.approval_tier                                                     AS quotation_tier,
         lv.product_type                                                      AS quotation_product_type,
         lv.amount_usd                                                        AS quotation_amount,
         lv.currency                                                          AS quotation_currency,
         lv.pending_pricing                                                   AS quotation_pending_pricing,
         (ap.x IS NOT NULL)                                                   AS has_approved,
         nd.id                                                                AS node_id,
         nd.signer_function                                                   AS node_signer_function,
         nd.sla_deadline                                                      AS node_sla_deadline
    FROM inquiry i
    LEFT JOIN customer c ON c.id = i.customer_id AND c.org_id = i.org_id
    LEFT JOIN LATERAL (
      SELECT q.id, q.version, q.status, q.approval_tier, q.product_type, q.amount_usd, q.currency, q.pending_pricing
        FROM quotation q
       WHERE q.org_id = i.org_id AND q.inquiry_id = i.id AND q.deleted_at IS NULL
       ORDER BY q.version DESC, q.id DESC LIMIT 1
    ) lv ON true
    LEFT JOIN LATERAL (
      SELECT 1 AS x FROM quotation q2
       WHERE q2.org_id = i.org_id AND q2.inquiry_id = i.id AND q2.status = 'approved' AND q2.deleted_at IS NULL LIMIT 1
    ) ap ON true
    LEFT JOIN LATERAL (
      SELECT a.id, a.signer_function, a.sla_deadline
        FROM approval_node a
        JOIN quotation q3 ON q3.id = a.quotation_id AND q3.org_id = a.org_id AND q3.deleted_at IS NULL
       WHERE q3.org_id = i.org_id AND q3.inquiry_id = i.id
         AND a.status = 'pending' AND a.node_kind = 'countersign'
       ORDER BY a.seq ASC, a.id ASC LIMIT 1
    ) nd ON true
   WHERE i.org_id = $1 AND i.deleted_at IS NULL AND i.id = ANY($2::bigint[])`;

export interface CreateQuotationInput {
  inquiryId: number;
  elements: Record<string, unknown>;
  currency?: string;
  amountUsd?: number;
  discountRate?: number;
  paymentRisk?: string | null;
  /** 产品类型：standard 标准品（仅财务会签）/ non_standard 非标（财务+产品会签）；缺省 standard。 */
  productType?: ProductType;
  cost?: CostSnapshotInput;
  actorUserId: number;
}

interface QuotRow {
  id: number;
  inquiry_id: number | null;
  customer_id: number | null;
  version: number;
  supersedes_id: number | null;
  status: QuotStatus;
  approval_tier: ApprovalTier;
  product_type?: ProductType;
  elements: Record<string, unknown>;
  cost_snapshot: Record<string, unknown>;
  pending_pricing: boolean;
  tariff_check: TariffCheckResult;
  knowledge_refs: { id: number; version: number; tier: string }[];
  submitter_id: number | null;
  approved_by: number | null;
  validity_days: number | null;
  tax_inclusive: boolean;
  [k: string]: unknown;
}

@Injectable()
export class QuotationService {
  private readonly logger = new Logger('quotation');

  constructor(
    private readonly cal: CalendarService,
    private readonly knowledge: KnowledgeService,
    /** 只复用其「本人有权查看的询盘」口径（inquiry:view 授予范围 × 职级收紧），待报价列表不另建一套可见性规则。 */
    @Optional() private readonly tripgate?: TripgateService,
    /** 会签人飞书提醒（可选依赖；未绑定/关闭/失败降级为仅系统内待办，不阻断审批）。 */
    @Optional() private readonly feishu?: FeishuService,
    /** 「取消」时把询盘退回前一状态（S6→S5）所需的漏斗事件写入服务（可选依赖；未注入则仅作废报价单、不改阶段）。 */
    @Optional() private readonly funnel?: FunnelService,
    /** M6-10 唯一定义入口（0071）：档位阈值/会签职能实时读台账（可选依赖；未注入回退代码默认，单测不受影响）。 */
    @Optional() private readonly registry?: ApprovalRegistryService,
  ) {}

  /** 档位规则读台账（唯一定义入口）：停用＝跳过分级审批（按自决处理）并告警留痕；缺行/非法回退代码默认。 */
  async #tierGate(): Promise<{ rules: QuotTierRules; skipped: boolean }> {
    if (!this.registry) return { rules: { ...DEFAULT_QUOT_TIER_RULES }, skipped: false };
    const g = await this.registry.quotTier();
    if (g.action === 'skip') {
      this.logger.warn(JSON.stringify({ event: 'quot_tier_gate_skipped', reason: 'M6-10「报价分级审批」内置行已停用，本次判档跳过（按自决留痕）' }));
      return { rules: { ...DEFAULT_QUOT_TIER_RULES }, skipped: true };
    }
    return { rules: g.rules, skipped: false };
  }

  /** 建报价草稿：判档 + 成本链（缺项禁数字）+ 税则校验（含税降级人工）+ 引用已验证税则/退税率；同一询盘重复出单接版本链。 */
  async create(input: CreateQuotationInput): Promise<{ id: number; version: number; supersedesId: number | null; tier: ApprovalTier; pendingPricing: boolean; tariffVerdict: string }> {
    const inq = await this.#loadInquiry(input.inquiryId);
    const el = input.elements ?? {};
    const incoterm = typeof el.incoterm === 'string' ? el.incoterm : undefined;
    const taxInclusive = isTaxInclusive(incoterm);
    const tierGate = await this.#tierGate();
    const tier = tierGate.skipped
      ? 'self'
      : resolveApprovalTier(
          {
            discountRate: input.discountRate ?? 0,
            amountUsd: input.amountUsd ?? 0,
            paymentRisk: input.paymentRisk ?? null,
            taxInclusive,
          },
          tierGate.rules,
        );
    const cost = computeCostChain(input.cost ?? {});
    const tariff = checkTariff({
      incoterm: incoterm ?? 'FOB',
      destCountry: typeof el.dest_country === 'string' ? el.dest_country : null,
      hsCode: typeof el.hs_code === 'string' ? el.hs_code : null,
      tableAvailable: false, // 本阶段税则源未接入
      tableExpired: false,
      hit: false,
      autoValidateEnabled: TARIFF_AUTO,
    });
    // 税则/退税率仅引用 M7 已验证条目（含税或有成本链时检索）
    let refs: { id: number; version: number; tier: string }[] = [];
    if (taxInclusive || !cost.pendingPricing) {
      const res = await this.knowledge.search(`${String(el.hs_code ?? 'product')} 关税 退税率 tariff rebate`, { commitment: true, context: { type: 'inquiry', id: input.inquiryId, userId: input.actorUserId } });
      if (res.outcome === 'usable') refs = res.results.map((r) => ({ id: r.id, version: r.version, tier: r.evidenceTier }));
    }
    const validityDays = typeof el.validity_days === 'number' ? el.validity_days : null;
    // 版本链：同一询盘再次出单不另起并行 v1，而是接在最新一版之后（与 revise 同口径，已批准版本只增不改）。
    const { rows: prevRows } = await appPool.query(
      `SELECT id, version FROM quotation WHERE org_id=$1 AND inquiry_id=$2 AND deleted_at IS NULL ORDER BY version DESC, id DESC LIMIT 1`,
      [ORG_ID, input.inquiryId],
    );
    const prev = prevRows[0] as { id: string | number; version: string | number } | undefined;
    const version = prev ? Number(prev.version) + 1 : 1;
    const supersedesId = prev ? Number(prev.id) : null;
    const productType: ProductType = input.productType === 'non_standard' ? 'non_standard' : 'standard';
    const { rows } = await appPool.query(
      `INSERT INTO quotation
         (org_id, inquiry_id, customer_id, version, supersedes_id, status, approval_tier, elements, currency, amount_usd, discount_rate,
          payment_risk, incoterm, tax_inclusive, dest_country, hs_code, cost_snapshot, pending_pricing, tariff_check,
          knowledge_refs, validity_days, created_by, created_agent, trace_id, product_type)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18::jsonb,$19::jsonb,$20,$21,'quotation.agent',$22,$23)
       RETURNING id`,
      [
        ORG_ID, input.inquiryId, inq.customer_id ?? null, version, supersedesId, tier, JSON.stringify(el), input.currency ?? 'USD',
        input.amountUsd ?? null, input.discountRate ?? null, input.paymentRisk ?? null, incoterm ?? null, taxInclusive,
        typeof el.dest_country === 'string' ? el.dest_country : null, typeof el.hs_code === 'string' ? el.hs_code : null,
        JSON.stringify(cost), cost.pendingPricing, JSON.stringify(tariff), JSON.stringify(refs), validityDays,
        input.actorUserId, randomUUID(), productType,
      ],
    );
    const id = Number(rows[0].id);
    this.logger.log(JSON.stringify({ event: 'quot_created', id, version, supersedesId, tier, productType, pendingPricing: cost.pendingPricing, tariff: tariff.verdict }));
    return { id, version, supersedesId, tier, pendingPricing: cost.pendingPricing, tariffVerdict: tariff.verdict };
  }

  /** 提交审批：要素完整性硬门（缺项禁提审）；自决→生成上级已批留痕节点但仍需财务会签通过后才终批；非自决→建上级 + 会签节点。 */
  async submit(id: number, actorUserId: number): Promise<{ status: QuotStatus; tier: ApprovalTier; nodes: number; selfDecision: boolean }> {
    const cur = await this.#load(id);
    if (!canQuotTransition(cur.status, 'pending_review')) throw new ConflictException({ code: 'ILLEGAL_SUBMIT', message: `${cur.status} 不能提审` });
    const el = checkElementsComplete(cur.elements);
    if (!el.ok) {
      const names = el.missing.map((k) => QUOT_ELEMENT_LABELS[k]).join('、');
      throw new ConflictException({ code: 'ELEMENTS_INCOMPLETE', message: `要素缺失，禁提审：${names}${el.invalidIncoterm ? '（含非法 Incoterms）' : ''}` });
    }

    const tierGate = await this.#tierGate();
    const tier = tierGate.skipped
      ? 'self'
      : resolveApprovalTier({ discountRate: Number(cur.discount_rate ?? 0), amountUsd: Number(cur.amount_usd ?? 0), paymentRisk: (cur.payment_risk as string | null) ?? null, taxInclusive: cur.tax_inclusive === true }, tierGate.rules);
    const self = isSelfDecision(tier);

    // supervisor 节点：自决→系统生成已批留痕（免上级）；非自决→待严格上级审批。
    if (self) {
      await this.#insertNode(id, { kind: 'supervisor', seq: 1, requiredRole: 'self', status: 'approved', decidedBy: actorUserId, reason: tierGate.skipped ? 'M6-10「报价分级审批」已停用，跳过分级审批（自决留痕）' : '阈值内自决（免上级审批，留痕）' });
    } else {
      const requiredRole = tier === 'manager_gm' ? 'gm' : 'sales_supervisor';
      await this.#insertNode(id, { kind: 'supervisor', seq: 1, requiredRole, status: 'pending' });
      // 上级审批人飞书提醒（事务外/写入后尽力投递，排除提交人本人，含 M6-10 生效受托人）
      if (this.feishu) {
        const roleUserIds = await this.feishu.findUsersByRoles([requiredRole], { excludeUserIds: [actorUserId] });
        const delegIds = await this.feishu.findDelegateeUserIds('quotation.tier', { delegatorIds: roleUserIds, excludeUserIds: [actorUserId] });
        const recipientIds = [...new Set([...roleUserIds, ...delegIds])];
        await this.feishu.notifyApprovalBatch(recipientIds.map((userId) => ({ userId })), {
          title: tier === 'manager_gm' ? '报价审批提醒：总经理档位报价待您审批' : '报价审批提醒：报价单待您上级审批',
          body: `报价单 #${id}（版本 v${Number(cur.version ?? 1)}，金额 ${cur.amount_usd ?? '—'} ${cur.currency ?? 'USD'}）已提交提审，审批要求：${tier === 'manager_gm' ? '总经理审批' : '上级主管审批'}，请及时处理。`,
          link: '/app/M3/quotation',
          traceId: `aq_qs_${id}_${Date.now()}`,
        });
      }
    }
    // 无论何档，财务会签恒为必签环节（拍定 1）：自决不再即时 approved，须会签全通过后终批。
    await appPool.query(`UPDATE quotation SET status='pending_review', submitter_id=$2, expires_at=$3, approval_tier=$5, updated_at=now() WHERE org_id=$1 AND id=$4`, [ORG_ID, actorUserId, this.#expiry(cur.validity_days), id, tier]);
    const csNodes = await this.#buildCountersigns(cur);
    this.logger.log(JSON.stringify({ event: 'quot_submitted', id, tier, actorUserId, selfDecision: self, nodes: 1 + csNodes }));
    return { status: 'pending_review', tier, nodes: 1 + csNodes, selfDecision: self };
  }

  /** 上级批准（非自决须严格上级）：先批 supervisor 节点；仅当全节点（含必签财务/产品会签）均通过才终批 approved，否则仍 pending_review 等会签。 */
  async approve(id: number, actorUserId: number): Promise<{ status: QuotStatus; sendable: boolean }> {
    const cur = await this.#load(id);
    if (!canQuotTransition(cur.status, 'approved')) throw new ConflictException({ code: 'ILLEGAL_APPROVE', message: `${cur.status} 不能批准` });
    const subs = await this.#subordinateIds(actorUserId);
    // pg 将 bigint 列以字符串返回，须归一为 number 才能命中闭包 Set<number>
    const submitterId = cur.submitter_id != null ? Number(cur.submitter_id) : actorUserId;
    const own = approverValid({ approverId: actorUserId, submitterId, tier: cur.approval_tier, approverSubordinateIds: subs });
    let delegatedFrom: number | null = null;
    if (!own.ok) {
      delegatedFrom = await this.#delegatedApprover('quotation.tier', actorUserId, async (p) => {
        if (!(await this.#nodeRoleOk(id, 'supervisor', p))) return false;
        const pSubs = await this.#subordinateIds(p);
        return approverValid({ approverId: p, submitterId, tier: cur.approval_tier, approverSubordinateIds: pSubs }).ok;
      });
      if (delegatedFrom == null) {
        await this.#audit(actorUserId, id, 'deny', `approve rejected: ${own.reason}`);
        throw new ForbiddenException({ code: 'APPROVER_INVALID', message: own.reason });
      }
      await this.#audit(actorUserId, id, 'ask', `approve via delegation: principal=${delegatedFrom}`);
    }
    await appPool.query(`UPDATE approval_node SET status='approved', decided_by=$2, decided_at=now(), reason=COALESCE(reason,$4), updated_at=now() WHERE org_id=$1 AND quotation_id=$3 AND node_kind='supervisor' AND status='pending'`, [ORG_ID, actorUserId, id, delegatedFrom != null ? `受委托代行（委托人 #${delegatedFrom}）上级批准` : '上级批准']);
    // 上级节点已批；若仍挂 pending 会签节点，整单保持 pending_review，由最后一条 decideNode 终批。
    if (!(await this.#allNodesApproved(id))) {
      await this.#audit(actorUserId, id, 'allow', 'supervisor approved, awaiting countersign');
      this.logger.log(JSON.stringify({ event: 'quot_supervisor_approved', id, actorUserId, delegatedFrom }));
      return { status: 'pending_review', sendable: false };
    }
    const tariffBlocks = blocksAutoSend(cur.tariff_check);
    const sendable = !cur.pending_pricing && !tariffBlocks;
    await appPool.query(
      `UPDATE quotation SET status='approved', approved_by=$2, approved_at=now(), sendable=$3, updated_at=now() WHERE org_id=$1 AND id=$4`,
      [ORG_ID, actorUserId, sendable, id],
    );
    await this.#audit(actorUserId, id, 'allow', 'approved');
    this.logger.log(JSON.stringify({ event: 'quot_approved', id, actorUserId, sendable }));
    return { status: 'approved', sendable };
  }

  /** 驳回回草稿（须严格上级；留理由）。 */
  async reject(id: number, reason: string, actorUserId: number): Promise<{ status: QuotStatus }> {
    const cur = await this.#load(id);
    if (!canQuotTransition(cur.status, 'rejected')) throw new ConflictException({ code: 'ILLEGAL_REJECT', message: `${cur.status} 不能驳回` });
    if (!reason) throw new BadRequestException('驳回必须附理由');
    const subs = await this.#subordinateIds(actorUserId);
    const submitterId = cur.submitter_id != null ? Number(cur.submitter_id) : actorUserId;
    const own = approverValid({ approverId: actorUserId, submitterId, tier: cur.approval_tier, approverSubordinateIds: subs });
    let delegatedFrom: number | null = null;
    if (!own.ok) {
      delegatedFrom = await this.#delegatedApprover('quotation.tier', actorUserId, async (p) => {
        if (!(await this.#nodeRoleOk(id, 'supervisor', p))) return false;
        const pSubs = await this.#subordinateIds(p);
        return approverValid({ approverId: p, submitterId, tier: cur.approval_tier, approverSubordinateIds: pSubs }).ok;
      });
      if (delegatedFrom == null) {
        await this.#audit(actorUserId, id, 'deny', `reject invalid: ${own.reason}`);
        throw new ForbiddenException({ code: 'APPROVER_INVALID', message: own.reason });
      }
      await this.#audit(actorUserId, id, 'ask', `reject via delegation: principal=${delegatedFrom}`);
    }
    await appPool.query(`UPDATE quotation SET status='rejected', reject_reason=$2, sendable=false, updated_at=now() WHERE org_id=$1 AND id=$3`, [ORG_ID, reason, id]);
    await appPool.query(`UPDATE approval_node SET status='rejected', decided_by=$2, decided_at=now(), reason=$3, updated_at=now() WHERE org_id=$1 AND quotation_id=$4 AND status='pending'`, [ORG_ID, actorUserId, delegatedFrom != null ? `${reason}（受委托代行：委托人 #${delegatedFrom}）` : reason, id]);
    await this.#audit(actorUserId, id, 'allow', `rejected: ${reason}`);
    return { status: 'rejected' };
  }

  /** 职能会签决定（quotation_signer 指派）：仅节点被指账号（或 gm/owner/system_admin 兜底）可操作；否决即整单 rejected；全节点放行且无待决则整单 approved。 */
  async decideNode(nodeId: number, to: 'approved' | 'rejected', reason: string | undefined, actor: { userId: number; roles: string[] }): Promise<{ nodeStatus: string; quotationStatus: QuotStatus }> {
    const actorUserId = actor.userId;
    const { rows } = await appPool.query(`SELECT * FROM approval_node WHERE org_id=$1 AND id=$2`, [ORG_ID, nodeId]);
    if (rows.length === 0) throw new NotFoundException(`审批节点 ${nodeId} 不存在`);
    const node = rows[0] as { quotation_id: number; status: string; node_kind: string; assignee_user_id: string | number | null; signer_function?: string | null; external_signee: unknown };
    if (node.status !== 'pending') throw new ConflictException({ code: 'NODE_DECIDED', message: '节点已处理' });
    if (to === 'rejected' && !reason) throw new BadRequestException('会签否决必须附理由');
    // 会签人人门：系统内节点—actor 须为节点被指账号，或 gm/owner/system_admin 兜底（防越权代签）；
    //   系统外节点（external_signee 非空、无系统登录）—仅 gm/owner/system_admin 可依飞书回复代为回录。
    const assignee = node.assignee_user_id != null ? Number(node.assignee_user_id) : null;
    const isFallback = actor.roles.some((r) => ['gm', 'owner', 'system_admin'].includes(r));
    const isExternal = node.external_signee != null;
    // M6-10 台账委托：被指会签账号已把该事项委托给我时，同样可签（结论仍记真实操作人 + 留痕）
    let delegatedFrom: number | null = null;
    if (!isExternal && assignee !== null && assignee !== actorUserId && !isFallback) {
      const principals = await this.#delegatedPrincipals(`quotation.countersign.${String(node.signer_function ?? '')}`, actorUserId);
      if (principals.includes(assignee)) delegatedFrom = assignee;
    }
    if (isExternal ? !isFallback : assignee !== null && assignee !== actorUserId && delegatedFrom == null && !isFallback) {
      await this.#audit(actorUserId, node.quotation_id, 'deny', isExternal ? `countersign decide rejected: external node needs fallback role` : `countersign decide rejected: not assignee`);
      throw new ForbiddenException({ code: isExternal ? 'EXTERNAL_COUNTERSIGN_FALLBACK' : 'NOT_ASSIGNEE', message: isExternal ? '系统外会签节点的结论只能由 gm/owner/system_admin 依飞书回复代为回录' : '仅该会签节点被指定的账号（或其台账受托人）可处理，或由 gm/owner/system_admin 兜底' });
    }
    if (delegatedFrom != null) {
      await this.#audit(actorUserId, node.quotation_id, 'ask', `countersign decide via delegation: principal=${delegatedFrom}`);
      this.logger.warn(JSON.stringify({ event: 'quot_countersign_delegated', nodeId, actorUserId, delegatedFrom }));
    }
    await appPool.query(`UPDATE approval_node SET status=$2, decided_by=$3, decided_at=now(), reason=$4, updated_at=now() WHERE org_id=$1 AND id=$5`, [ORG_ID, to, actorUserId, delegatedFrom != null ? `${reason ?? '会签放行'}（受委托代行：委托人 #${delegatedFrom}）` : reason ?? null, nodeId]);
    if (to === 'rejected') {
      await appPool.query(`UPDATE quotation SET status='rejected', reject_reason=$2, sendable=false, updated_at=now() WHERE org_id=$1 AND id=$3`, [ORG_ID, reason ?? '会签否决', node.quotation_id]);
      await this.#audit(actorUserId, node.quotation_id, 'allow', `countersign rejected: ${reason ?? ''}`);
      return { nodeStatus: to, quotationStatus: 'rejected' };
    }
    await this.#audit(actorUserId, node.quotation_id, 'allow', 'countersign approved');
    const stillPending = await appPool.query(`SELECT 1 FROM approval_node WHERE org_id=$1 AND quotation_id=$2 AND status='pending' LIMIT 1`, [ORG_ID, node.quotation_id]);
    let quotStatus: QuotStatus = 'pending_review';
    if (stillPending.rowCount === 0 && (await this.#allNodesApproved(node.quotation_id))) {
      const cur = await this.#load(node.quotation_id);
      const sendable = !cur.pending_pricing && !blocksAutoSend(cur.tariff_check);
      await appPool.query(`UPDATE quotation SET status='approved', approved_by=$2, approved_at=now(), sendable=$3, updated_at=now() WHERE org_id=$1 AND id=$4`, [ORG_ID, actorUserId, sendable, node.quotation_id]);
      quotStatus = 'approved';
    }
    return { nodeStatus: to, quotationStatus: quotStatus };
  }

  /** 修订：已批准版本不可覆盖 → 另起新版本行（supersedes 链，回 draft）。 */
  async revise(id: number, changes: Partial<CreateQuotationInput>, actorUserId: number): Promise<{ id: number; version: number }> {
    const cur = await this.#load(id);
    if (!isVersionLocked(cur.status) && cur.status !== 'rejected') {
      // 未批准/未驳回的草稿直接编辑无版本链意义 → 仍走新版本以保审计一致性
      throw new ConflictException({ code: 'REVISE_TARGET', message: `仅已批准(${cur.status})或已驳回版本可另起新版本` });
    }
    const el = changes.elements ?? cur.elements;
    const taxInclusive = isTaxInclusive(el.incoterm);
    const tierGate = await this.#tierGate();
    const tier = tierGate.skipped
      ? 'self'
      : resolveApprovalTier({ discountRate: changes.discountRate ?? Number(cur.discount_rate ?? 0), amountUsd: changes.amountUsd ?? Number(cur.amount_usd ?? 0), paymentRisk: changes.paymentRisk ?? (cur.payment_risk as string | null), taxInclusive }, tierGate.rules);
    const cost = computeCostChain(changes.cost ?? {});
    const tariff = checkTariff({ incoterm: typeof el.incoterm === 'string' ? el.incoterm : 'FOB', destCountry: typeof el.dest_country === 'string' ? el.dest_country : null, hsCode: typeof el.hs_code === 'string' ? el.hs_code : null, tableAvailable: false, tableExpired: false, hit: false, autoValidateEnabled: TARIFF_AUTO });
    const { rows } = await appPool.query(
      `INSERT INTO quotation
         (org_id, inquiry_id, customer_id, version, supersedes_id, status, approval_tier, elements, currency, amount_usd, discount_rate,
          payment_risk, incoterm, tax_inclusive, dest_country, hs_code, cost_snapshot, pending_pricing, tariff_check, knowledge_refs,
          validity_days, created_by, created_agent, trace_id, product_type)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18::jsonb,$19::jsonb,$20,$21,'quotation.agent',$22,$23)
       RETURNING id, version`,
      [
        ORG_ID, cur.inquiry_id, cur.customer_id, cur.version + 1, cur.id, tier, JSON.stringify(el), cur.currency,
        changes.amountUsd ?? cur.amount_usd, changes.discountRate ?? cur.discount_rate, changes.paymentRisk ?? cur.payment_risk,
        el.incoterm ?? null, taxInclusive, el.dest_country ?? null, el.hs_code ?? null, JSON.stringify(cost), cost.pendingPricing,
        JSON.stringify(tariff), JSON.stringify(cur.knowledge_refs), typeof el.validity_days === 'number' ? el.validity_days : cur.validity_days,
        actorUserId, randomUUID(), changes.productType ?? cur.product_type ?? 'standard',
      ],
    );
    this.logger.log(JSON.stringify({ event: 'quot_revise', fromId: cur.id, newId: Number(rows[0].id), version: Number(rows[0].version), actorUserId }));
    return { id: Number(rows[0].id), version: Number(rows[0].version) };
  }

  /**
   * 就地修改并重新提交会签（M3-05「待报价询盘」行内「修改」）：
   *  调出已有报价单（同版本）改要素 / 金额 / 折扣 / 付款风险 / 产品类型 → 清掉该单全部审批节点（旧会签作废）
   *  → 重过要素完整性硬门 → 复用 submit() 重建上级 + 职能会签节点、回到 pending_review。
   * 已批准版本不可就地改（isVersionLocked → 请走「重新报价」另起新版）；已作废为终态。
   */
  async modifyAndResubmit(id: number, changes: Partial<CreateQuotationInput>, actorUserId: number): Promise<{ status: QuotStatus; tier: ApprovalTier; nodes: number; selfDecision: boolean }> {
    const cur = await this.#load(id);
    if (isVersionLocked(cur.status)) throw new ConflictException({ code: 'MODIFY_LOCKED', message: '已批准报价单不能就地修改；请到「已报价询盘」用「重新报价」另起新版本' });
    if (cur.status === 'voided') throw new ConflictException({ code: 'MODIFY_VOIDED', message: '已作废（已取消）报价单不能修改' });
    const el = (changes.elements ?? cur.elements ?? {}) as Record<string, unknown>;
    const complete = checkElementsComplete(el);
    if (!complete.ok) {
      const names = complete.missing.map((k) => QUOT_ELEMENT_LABELS[k]).join('、');
      throw new ConflictException({ code: 'ELEMENTS_INCOMPLETE', message: `要素缺失，禁提审：${names}${complete.invalidIncoterm ? '（含非法 Incoterms）' : ''}` });
    }
    const incoterm = typeof el.incoterm === 'string' ? el.incoterm : undefined;
    const taxInclusive = isTaxInclusive(incoterm);
    const tierGate = await this.#tierGate();
    const tier = tierGate.skipped
      ? 'self'
      : resolveApprovalTier(
          {
            discountRate: changes.discountRate != null ? Number(changes.discountRate) : Number(cur.discount_rate ?? 0),
            amountUsd: changes.amountUsd != null ? Number(changes.amountUsd) : Number(cur.amount_usd ?? 0),
            paymentRisk: changes.paymentRisk ?? (cur.payment_risk as string | null),
            taxInclusive,
          },
          tierGate.rules,
        );
    let costJson: string;
    let pendingPricing: boolean;
    if (changes.cost) {
      const cc = computeCostChain(changes.cost);
      costJson = JSON.stringify(cc);
      pendingPricing = (cc as { pendingPricing?: boolean }).pendingPricing === true;
    } else {
      costJson = JSON.stringify(cur.cost_snapshot ?? {});
      pendingPricing = cur.pending_pricing === true;
    }
    const tariff = checkTariff({
      incoterm: incoterm ?? 'FOB',
      destCountry: typeof el.dest_country === 'string' ? el.dest_country : null,
      hsCode: typeof el.hs_code === 'string' ? el.hs_code : null,
      tableAvailable: false,
      tableExpired: false,
      hit: false,
      autoValidateEnabled: TARIFF_AUTO,
    });
    const productType: ProductType = changes.productType
      ? changes.productType === 'non_standard' ? 'non_standard' : 'standard'
      : cur.product_type === 'non_standard' ? 'non_standard' : 'standard';
    const validityDays = typeof el.validity_days === 'number' ? el.validity_days : cur.validity_days;
    await appPool.query(
      `UPDATE quotation SET
         elements=$2::jsonb, currency=$3, amount_usd=$4, discount_rate=$5, payment_risk=$6, product_type=$7,
         approval_tier=$8, incoterm=$9, tax_inclusive=$10, dest_country=$11, hs_code=$12,
         cost_snapshot=$13::jsonb, pending_pricing=$14, tariff_check=$15::jsonb, validity_days=$16,
         status='draft', updated_at=now()
       WHERE org_id=$1 AND id=$17 AND status NOT IN ('approved','voided')`,
      [
        ORG_ID, JSON.stringify(el), changes.currency ?? cur.currency ?? 'USD',
        changes.amountUsd ?? cur.amount_usd, changes.discountRate ?? cur.discount_rate, changes.paymentRisk ?? (cur.payment_risk as string | null),
        productType, tier, incoterm ?? null, taxInclusive, typeof el.dest_country === 'string' ? el.dest_country : null,
        typeof el.hs_code === 'string' ? el.hs_code : null, costJson, pendingPricing, JSON.stringify(tariff), validityDays, id,
      ],
    );
    // 清掉该单全部审批节点（旧会签/上级留痕一并作废），随后由 submit() 重建——修改后是一轮全新会签。
    await appPool.query(`DELETE FROM approval_node WHERE org_id=$1 AND quotation_id=$2`, [ORG_ID, id]);
    this.logger.log(JSON.stringify({ event: 'quot_modify', id, inquiryId: cur.inquiry_id, tier, productType, actorUserId }));
    return this.submit(id, actorUserId);
  }

  /**
   * 取消（作废）报价单（M3-05「待报价询盘」行内「取消」）：
   *  置 voided（终态）+ 撤销未决审批节点 + 审计留痕；若该询盘已推进到 S6 已报价、且取消后已无其它「已批准」报价单支撑 S6，
   *  则提交回退事件 S6→S5（落末档 S5-3），询盘「回到前一个状态」。回退只走 funnel 事件投影（不直写阶段），与全站口径一致。
   */
  async cancel(id: number, reason: string, actorUserId: number): Promise<{ status: QuotStatus; rolledBack: boolean; stage?: string }> {
    const cur = await this.#load(id);
    if (cur.status === 'voided') throw new ConflictException({ code: 'ALREADY_VOIDED', message: '该报价单已取消（作废）' });
    const trimmed = String(reason ?? '').trim();
    if (!trimmed) throw new BadRequestException('取消必须填写理由（留痕）');
    await appPool.query(`UPDATE quotation SET status='voided', sendable=false, updated_at=now() WHERE org_id=$1 AND id=$2`, [ORG_ID, id]);
    // 撤销该单未决节点（保留已决节点留痕）。
    await appPool.query(`DELETE FROM approval_node WHERE org_id=$1 AND quotation_id=$2 AND status='pending'`, [ORG_ID, id]);
    await this.#audit(actorUserId, id, 'allow', `cancelled: ${trimmed}`);
    let rolledBack = false;
    let stage: string | undefined;
    if (cur.inquiry_id != null && this.funnel) {
      const inquiryId = Number(cur.inquiry_id);
      const { rows: st } = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
      const curStage = st[0]?.funnel_stage as string | undefined;
      const { rows: ap } = await appPool.query(`SELECT 1 AS x FROM quotation WHERE org_id=$1 AND inquiry_id=$2 AND status='approved' AND deleted_at IS NULL LIMIT 1`, [ORG_ID, inquiryId]);
      const stillApproved = (ap as unknown[]).length > 0;
      if (curStage === 'S6' && !stillApproved) {
        await this.funnel.submitStageEvent(inquiryId, { toStage: 'S5', toSubStage: 'S5-3', reason: `报价单 #${id} 取消，退回线索跟进：${trimmed}`, actorUserId, triggerType: 'manual' });
        rolledBack = true;
        stage = 'S5';
      }
    }
    this.logger.log(JSON.stringify({ event: 'quot_cancel', id, inquiryId: cur.inquiry_id, actorUserId, rolledBack, reason: trimmed }));
    return { status: 'voided', rolledBack, stage };
  }

  /** 修改表单初值回显（只读）：把报价单当前值映射为「修改」表单字段同名键（elements 转 JSON 文本进 json 框）。 */
  async editPreview(id: number): Promise<Record<string, unknown>> {
    const cur = await this.#load(id);
    return {
      quotation_id: Number(cur.id),
      inquiry_id: cur.inquiry_id != null ? Number(cur.inquiry_id) : null,
      version: Number(cur.version),
      status: cur.status,
      elements: JSON.stringify(cur.elements ?? {}, null, 2),
      currency: cur.currency ?? 'USD',
      amountUsd: cur.amount_usd != null ? Number(cur.amount_usd) : null,
      discountRate: cur.discount_rate != null ? Number(cur.discount_rate) : null,
      paymentRisk: cur.payment_risk ?? null,
      productType: cur.product_type ?? 'standard',
    };
  }

  // —— 查询 / 脱敏 ——
  /**
   * 报价单详情：额外带出该单当前待决的职能会签节点（node_id / signer_function / node_sla_deadline）。
   * 页面据此在「报价单（按编号查询后操作）」行内直接执行会签决定：待报价询盘列表按本人可见范围与 S5–S7 收窄，
   * 按单号查询是不受该口径影响的兜底入口（节点取 seq 最小的一条，与待办列表同口径）。
   */
  async getQuotation(id: number): Promise<unknown> {
    const cur = await this.#load(id);
    const { rows } = await appPool.query(
      `SELECT id AS node_id, signer_function, sla_deadline AS node_sla_deadline
         FROM approval_node
        WHERE org_id=$1 AND quotation_id=$2 AND node_kind='countersign' AND status='pending'
        ORDER BY seq ASC, id ASC LIMIT 1`,
      [ORG_ID, id],
    );
    const node = rows[0] as { node_id: number | string; signer_function: string | null; node_sla_deadline: Date | null } | undefined;
    return {
      ...cur,
      node_id: node ? Number(node.node_id) : null,
      signer_function: node?.signer_function ?? null,
      node_sla_deadline: node?.node_sla_deadline ?? null,
    };
  }

  /** 核价视图：成本链按 scope 脱敏（仅销售主管及以上 / 财务会签相关角色见全成本，其余隐藏成本明细）。 */
  async viewCost(id: number, roles: string[]): Promise<Record<string, unknown>> {
    const cur = await this.#load(id);
    const canSee = roles.some((r) => ['sales_supervisor', 'sales_manager', 'gm', 'owner'].includes(r));
    if (!canSee) return { pendingPricing: cur.pending_pricing, detail: 'redacted', note: '核价明细按 scope 脱敏（需销售主管及以上）' };
    return { pendingPricing: cur.pending_pricing, cost: cur.cost_snapshot };
  }

  /**
   * 待报价询盘（报价环节全部待办，一行一询盘）：
   *  - 待出单：已进入报价环节但尚无已批准报价单（无单 / 仅草稿 / 待审 / 已驳回）；
   *  - 待会签：报价单挂着 pending 的职能会签节点（财务 / 法务 / 技术）。
   * 可见行直接复用 TripgateService.listValid(mine)，不在此重定义权限口径；无该服务（单测未注入）时空集。
   */
  async listPendingInquiries(actorUserId: number, limit = 100): Promise<Record<string, unknown>[]> {
    if (!this.tripgate) return [];
    const visible = (await this.tripgate.listValid({ mine: true, actorUserId, limit })) as Record<string, unknown>[];
    const ids = visible.map((r) => Number(r.id)).filter((n) => Number.isFinite(n));
    if (ids.length === 0) return [];
    const { rows } = await appPool.query(QUOT_PROGRESS_SQL, [ORG_ID, ids]);
    const progress = new Map<number, Record<string, unknown>>(rows.map((r) => [Number(r.inquiry_id), r as Record<string, unknown>]));
    const out: Record<string, unknown>[] = [];
    for (const r of visible) {
      if (!QUOTE_STAGES.includes(String(r.funnel_stage ?? ''))) continue;
      const p = progress.get(Number(r.id)) ?? {};
      const needsQuote = p.has_approved !== true;
      const needsCountersign = p.node_id != null;
      if (!needsQuote && !needsCountersign) continue;
      out.push({
        ...r,
        ...p,
        inquiry_id: Number(r.id),
        needs_quote: needsQuote,
        needs_countersign: needsCountersign,
        // 待办类型（前端列级中文映射）：已有进行中的单（草稿 / 待审）时不能再开新单，只能先处理该单
        pending_task: needsQuote && needsCountersign ? 'both' : needsQuote ? 'quote' : 'countersign',
      });
    }
    return out;
  }

  /**
   * 已报价商机列表（M3-05 页面下部）：本人有权查看、且已出过报价单（任意版本）的询盘，一行一询盘。
   * 与「待报价询盘」互补：这里给出标品/非标、版本、状态、金额、待决会签，行内可看报价单 / 重新报价（另起新版）。
   * 可见范围同样复用 TripgateService.listValid(mine)，不另建一套权限口径；以最新一版报价单代表该询盘。
   */
  async listQuotedInquiries(actorUserId: number, limit = 100): Promise<Record<string, unknown>[]> {
    if (!this.tripgate) return [];
    const visible = (await this.tripgate.listValid({ mine: true, actorUserId, limit })) as Record<string, unknown>[];
    const ids = visible.map((r) => Number(r.id)).filter((n) => Number.isFinite(n));
    if (ids.length === 0) return [];
    const { rows } = await appPool.query(QUOT_PROGRESS_SQL, [ORG_ID, ids]);
    const progress = new Map<number, Record<string, unknown>>(rows.map((r) => [Number(r.inquiry_id), r as Record<string, unknown>]));
    const out: Record<string, unknown>[] = [];
    for (const r of visible) {
      const p = progress.get(Number(r.id)) ?? {};
      if (p.quotation_id == null) continue; // 未出过报价单 → 不属已报价商机
      out.push({
        ...r,
        ...p,
        inquiry_id: Number(r.id),
        quotation_id: Number(p.quotation_id),
      });
    }
    // 最近报价优先（报价单号倒序）
    out.sort((a, b) => Number(b.quotation_id) - Number(a.quotation_id));
    return out;
  }

  /** 报价要素预填回显（只读）：询盘要素 → 报价要素初值（json 文本，可直接进表单）+ 缺项清单 + 中文提示 + 该询盘报价进展。 */
  async draftPreview(inquiryId: number): Promise<Record<string, unknown>> {
    const inq = (await this.#loadInquiry(inquiryId)) as { elements?: Record<string, unknown>; external_ref?: string | null; funnel_stage?: string; funnel_sub_stage?: string };
    const preview = buildQuotationPreview(inq.elements ?? {});
    const { rows } = await appPool.query(QUOT_PROGRESS_SQL, [ORG_ID, [inquiryId]]);
    const p = (rows[0] ?? {}) as Record<string, unknown>;
    return {
      inquiry_id: inquiryId,
      external_ref: inq.external_ref ?? null,
      company_name: p.company_name ?? null,
      // 与表单字段 elements 同名 → 弹窗打开即预填进 json 文本框
      elements: JSON.stringify(preview.elements, null, 2),
      filled_text: preview.filledText,
      missing_text: preview.missingText || '无（要素已齐）',
      notes: preview.notes,
      quotation_id: p.quotation_id ?? null,
      quotation_version: p.quotation_version ?? null,
      quotation_status: p.quotation_status ?? null,
      has_approved: p.has_approved === true,
      open_quotation: ['draft', 'pending_review'].includes(String(p.quotation_status ?? '')),
    };
  }

  // —— 内部 ——
  async #insertNode(
    quotationId: number,
    n: { kind: 'supervisor' | 'countersign'; seq: number; requiredRole?: string; signerFunction?: SignerFunction; assigneeUserId?: number | null; externalSignee?: { department: string | null; name: string | null; feishuAccount: string | null } | null; escalated?: boolean; escalateTo?: string; status: 'pending' | 'approved' | 'rejected'; decidedBy?: number; reason?: string },
  ): Promise<void> {
    let sla: Date | null = null;
    if (n.status === 'pending') {
      try {
        sla = (await this.cal.computeDeadline(new Date(), APPROVAL_SLA_WORK_HOURS)).deadline;
      } catch {
        sla = null;
      }
    }
    await appPool.query(
      `INSERT INTO approval_node (org_id, quotation_id, node_kind, seq, signer_function, assignee_user_id, external_signee, required_role, status, decided_by, reason, escalated, escalate_to, sla_deadline)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14)`,
      [ORG_ID, quotationId, n.kind, n.seq, n.signerFunction ?? null, n.assigneeUserId ?? null, n.externalSignee ? JSON.stringify(n.externalSignee) : null, n.requiredRole ?? null, n.status, n.decidedBy ?? null, n.reason ?? null, n.escalated ?? false, n.escalateTo ?? null, sla],
    );
  }

  /** 依产品类型建职能会签节点（财务必签，非标追加产品）；handle 从 quotation_signer 取指定会签人（系统内账号 / 系统外人员），缺人升级 sales_manager→gm→owner 并告警；建成后飞书提醒。
   *  唯一定义入口（0071）：是否需签与停用与否实时读 M6-10 台账行（quotation.countersign.*）：停用＝跳过该会签并告警留痕；rules.applyTo 覆盖代码默认触发面。 */
  async #buildCountersigns(cur: QuotRow): Promise<number> {
    const productType: ProductType = cur.product_type === 'non_standard' ? 'non_standard' : 'standard';
    const cs = requiredCountersigns({ productType });
    let seq = 2;
    let count = 0;
    for (const need of cs) {
      let required = need.required;
      const key = `quotation.countersign.${need.tag}`;
      const gate = this.registry ? await this.registry.getGate(key) : null;
      if (gate) {
        if (gateAction(gate) === 'skip') {
          this.logger.warn(JSON.stringify({ event: 'quot_countersign_skipped', quotationId: cur.id, tag: need.tag, reason: `M6-10「${need.tag === 'finance' ? '财务' : '产品'}会签」内置行已停用，本次跳过该会签（告警留痕）` }));
          continue;
        }
        // 0072 结构化：触发面落在台账 when.applyTo（经 registry 实时读，缺省/非法回落代码默认）
        const trig = this.registry ? await this.registry.countersignTrigger(key) : null;
        if (trig) required = trig.applyTo === 'all' || productType === 'non_standard';
      }
      if (!required) continue;
      const signer = await this.#resolveSigner(need.tag);
      const external = signer.kind === 'external' ? { department: signer.department, name: signer.signerName, feishuAccount: signer.feishuAccount } : null;
      await this.#insertNode(cur.id, { kind: 'countersign', seq: seq++, signerFunction: need.tag, assigneeUserId: signer.userId, externalSignee: external, escalated: signer.escalated, escalateTo: signer.escalateTo, status: 'pending', reason: signer.reason });
      count++;
      await this.#notifySigner(cur.id, signer, need.tag);
      // M6-10 授权会签人 + M9-11 登记该会签事项的会签人同步飞书提醒（排除已单独提醒的指定会签人）
      if (this.feishu) {
        const fnLabel = need.tag === 'finance' ? '财务' : '产品';
        const extra = await this.feishu.findCountersignRecipients(key, { excludeUserIds: signer.userId != null ? [signer.userId] : [] });
        const list = extra.filter((t) => !(t.userId == null && signer.feishuAccount != null && t.feishuAccount === signer.feishuAccount));
        if (list.length > 0) {
          await this.feishu.notifyApprovalBatch(list, {
            title: `会签提醒：报价单 #${cur.id} 待${fnLabel}会签（授权会签）`,
            body: `您已被授权/登记为「${fnLabel}会签」会签人，报价单 #${cur.id}（版本 v${Number(cur.version ?? 1)}）当前有${fnLabel}会签待处理，请登录系统处理。`,
            link: '/app/M3/quotation',
          });
        }
      }
    }
    return count;
  }

  /** 解析会签人：优先 quotation_signer 中该职能且启用的指定（系统内账号或系统外人员）；缺指定时沿升级链 sales_manager→gm→owner 取首个有效账号并标记 escalated。 */
  async #resolveSigner(fn: SignerFunction): Promise<{ kind: 'user' | 'external'; userId: number | null; feishuAccount: string | null; signerName: string | null; department: string | null; escalated: boolean; escalateTo?: string; reason: string }> {
    const { rows } = await appPool.query(
      `SELECT signer_kind, user_id, feishu_account, signer_name, department FROM quotation_signer WHERE org_id=$1 AND "function"=$2 AND enabled=true AND deleted_at IS NULL ORDER BY id LIMIT 1`,
      [ORG_ID, fn],
    );
    if (rows.length > 0) {
      const r = rows[0] as { signer_kind: string; user_id: string | number | null; feishu_account: string | null; signer_name: string | null; department: string | null };
      if (r.signer_kind === 'external') {
        return { kind: 'external', userId: null, feishuAccount: r.feishu_account ?? null, signerName: r.signer_name ?? null, department: r.department ?? null, escalated: false, reason: `${fn} 会签人依 quotation_signer 指定（系统外：${r.signer_name ?? ''}／${r.feishu_account ?? ''}）` };
      }
      return { kind: 'user', userId: r.user_id == null ? null : Number(r.user_id), feishuAccount: null, signerName: null, department: null, escalated: false, reason: `${fn} 会签人依 quotation_signer 指定` };
    }
    // 缺指定账号 → 升级链 sales_manager → gm → owner，取首个启用账号；均留告警（escalated）。
    for (const role of ['sales_manager', 'gm', 'owner']) {
      const { rows: eRows } = await appPool.query(
        `SELECT u.id FROM icap_user u JOIN icap_user_role ur ON ur.org_id=u.org_id AND ur.user_id=u.id
          WHERE u.org_id=$1 AND ur.role_code=$2 AND u.status='active' AND u.deleted_at IS NULL ORDER BY u.id LIMIT 1`,
        [ORG_ID, role],
      );
      if (eRows.length > 0) {
        this.logger.warn(JSON.stringify({ event: 'quot_signer_escalated', fn, escalateTo: role }));
        return { kind: 'user', userId: Number(eRows[0].id), feishuAccount: null, signerName: null, department: null, escalated: true, escalateTo: role, reason: `未指定 ${fn} 会签账号 → 升级至 ${role}` };
      }
    }
    this.logger.warn(JSON.stringify({ event: 'quot_signer_unassigned', fn }));
    return { kind: 'user', userId: null, feishuAccount: null, signerName: null, department: null, escalated: true, escalateTo: 'owner', reason: `未指定 ${fn} 会签账号且无升级目标（待 gm/owner 兜底处理）` };
  }

  /** 会签人飞书提醒（尽力投递：系统内取账号绑定 open_id、系统外直接按登记的飞书账号；未绑定/关闭/失败降级为仅系统内待办，绝不阻断审批）。 */
  async #notifySigner(quotationId: number, signer: { kind: 'user' | 'external'; userId: number | null; feishuAccount: string | null; signerName: string | null; escalated?: boolean }, fn: SignerFunction): Promise<void> {
    if (!this.feishu) return;
    const fnLabel = fn === 'finance' ? '财务' : '产品';
    try {
      if (signer.kind === 'external') {
        if (!signer.feishuAccount) return;
        await this.feishu.notifyApprovalReminder({ feishuAccount: signer.feishuAccount }, {
          title: `${signer.escalated ? '升级会签提醒：' : '会签提醒：'}报价单 #${quotationId} 待${fnLabel}会签`,
          body: `${signer.signerName ?? '您'}有一条报价需${fnLabel}会签，请通过飞书回复会签结论（同意/否决+理由），由管理员回录入系统。`,
          link: `/app/M3/quotation?id=${quotationId}`,
        });
        return;
      }
      if (signer.userId == null && !signer.feishuAccount) return;
      await this.feishu.notifyApprovalReminder({ userId: signer.userId, feishuAccount: signer.feishuAccount }, {
        title: `${signer.escalated ? '升级会签提醒：' : '会签提醒：'}报价单 #${quotationId} 待${fnLabel}会签`,
        body: `您有一条报价需${fnLabel}会签${signer.escalated ? '（原会签账号缺人，已升级指派）' : ''}，请登录系统处理。`,
        link: `/app/M3/quotation?id=${quotationId}`,
      });
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'quot_signer_notify_skip', quotationId, userId: signer.userId, error: (e as Error).message }));
    }
  }

  async #allNodesApproved(quotationId: number): Promise<boolean> {
    const { rows } = await appPool.query(`SELECT count(*)::int AS pending FROM approval_node WHERE org_id=$1 AND quotation_id=$2 AND status <> 'approved'`, [ORG_ID, quotationId]);
    return Number(rows[0]?.pending ?? 0) === 0;
  }

  async #subordinateIds(userId: number): Promise<Set<number>> {
    const { rows } = await appPool.query(`SELECT user_id FROM icap_user_closure WHERE org_id=$1 AND ancestor_id=$2`, [ORG_ID, userId]);
    return new Set<number>(rows.map((r) => Number(r.user_id)));
  }

  /** 账号持有的角色码（委托代行时用于比对节点 required_role）。 */
  async #rolesOf(userId: number): Promise<string[]> {
    const { rows } = await appPool.query(`SELECT role_code FROM icap_user_role WHERE org_id=$1 AND user_id=$2`, [ORG_ID, userId]);
    return rows.map((r) => String(r.role_code));
  }

  /**
   * M6-10 台账委托代行（唯一读源）：本人过不了审批人硬闸时，查我受托的委托人（enforcer_key 命中）
   * 中谁本身合法（由 check 判定，含严格上级/非自决等纪律），命中则借其权限放行。
   * 纪律不变：审批人合法性仍在 domain 判定，台账只回答“谁能代行”；操作人记真实账号 + 「受委托代行」留痕。
   */
  async #delegatedApprover(enforcerKey: string, actorUserId: number, check: (principalId: number) => Promise<boolean>): Promise<number | null> {
    if (!this.registry) return null;
    let principals: number[] = [];
    try {
      principals = await this.registry.principalsOf(enforcerKey, actorUserId);
    } catch (err) {
      this.logger.warn(JSON.stringify({ event: 'registry_delegation_read_failed', enforcerKey, message: (err as Error).message }));
      return null;
    }
    for (const p of principals) {
      if (p === actorUserId) continue;
      if (await check(p)) return p;
    }
    return null;
  }

  /** 台账委托反查（我受托的委托人集合）：读取失败当无委托处理（宁拦不误放行）。 */
  async #delegatedPrincipals(enforcerKey: string, actorUserId: number): Promise<number[]> {
    if (!this.registry || !isEnforcerKey(enforcerKey)) return [];
    try {
      return await this.registry.principalsOf(enforcerKey, actorUserId);
    } catch (err) {
      this.logger.warn(JSON.stringify({ event: 'registry_delegation_read_failed', enforcerKey, message: (err as Error).message }));
      return [];
    }
  }

  /** 委托人是否持有该上级节点要求的角色（self/无节点不算可代行）。 */
  async #nodeRoleOk(quotationId: number, nodeKind: 'supervisor', userId: number): Promise<boolean> {
    const { rows } = await appPool.query(
      `SELECT required_role FROM approval_node WHERE org_id=$1 AND quotation_id=$2 AND node_kind=$3 AND status='pending' ORDER BY seq LIMIT 1`,
      [ORG_ID, quotationId, nodeKind],
    );
    const role = rows[0]?.required_role != null ? String(rows[0].required_role) : null;
    if (!role || role === 'self') return false;
    return (await this.#rolesOf(userId)).includes(role);
  }

  #expiry(validityDays: number | null): Date | null {
    if (validityDays == null || validityDays <= 0) return null;
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + validityDays);
    return d;
  }

  async #loadInquiry(id: number): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(`SELECT * FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`inquiry ${id} 不存在`);
    return rows[0] as Record<string, unknown>;
  }

  async #load(id: number): Promise<QuotRow> {
    const { rows } = await appPool.query(`SELECT * FROM quotation WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`报价单 ${id} 不存在`);
    return rows[0] as QuotRow;
  }

  async #audit(actorUserId: number, quotationId: number, authz: 'allow' | 'ask' | 'deny', detail: string): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
         VALUES ($1,$2,'user',$3,'quotation_approve','quotation.agent',$4,$5,$6::jsonb)`,
        [ORG_ID, randomUUID(), actorUserId, authz, String(quotationId), JSON.stringify({ quotationId, detail })],
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', error: (e as Error).message })));
  }
}

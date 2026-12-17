// 报价单 + 审批流编排（WP-13 / M3-03-01/03/06/07）。
// 结构化报价（要素完整性缺项禁提审）→ 成本链（缺项仅待核价、禁 AI 补数字）→ 税则校验（含税术语降级强制人工确认）
//   → 审批流（自决=生成已批记录 / 非自决=严格上级 / 职能会签 duty_tag 派单，缺人升级告警，审批 SLA 走工作日历）。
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
  assignCountersign,
  QUOT_ELEMENT_LABELS,
  type ApprovalTier,
  type CostSnapshotInput,
  type DutyUser,
  type QuotStatus,
  type TariffCheckResult,
} from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { TripgateService } from '../triplegate/triplegate.service.js';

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
         lv.amount_usd                                                        AS quotation_amount,
         lv.currency                                                          AS quotation_currency,
         lv.pending_pricing                                                   AS quotation_pending_pricing,
         (ap.x IS NOT NULL)                                                   AS has_approved,
         nd.id                                                                AS node_id,
         nd.duty_tag                                                          AS node_duty_tag,
         nd.sla_deadline                                                      AS node_sla_deadline
    FROM inquiry i
    LEFT JOIN customer c ON c.id = i.customer_id AND c.org_id = i.org_id
    LEFT JOIN LATERAL (
      SELECT q.id, q.version, q.status, q.approval_tier, q.amount_usd, q.currency, q.pending_pricing
        FROM quotation q
       WHERE q.org_id = i.org_id AND q.inquiry_id = i.id AND q.deleted_at IS NULL
       ORDER BY q.version DESC, q.id DESC LIMIT 1
    ) lv ON true
    LEFT JOIN LATERAL (
      SELECT 1 AS x FROM quotation q2
       WHERE q2.org_id = i.org_id AND q2.inquiry_id = i.id AND q2.status = 'approved' AND q2.deleted_at IS NULL LIMIT 1
    ) ap ON true
    LEFT JOIN LATERAL (
      SELECT a.id, a.duty_tag, a.sla_deadline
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
  ) {}

  /** 建报价草稿：判档 + 成本链（缺项禁数字）+ 税则校验（含税降级人工）+ 引用已验证税则/退税率；同一询盘重复出单接版本链。 */
  async create(input: CreateQuotationInput): Promise<{ id: number; version: number; supersedesId: number | null; tier: ApprovalTier; pendingPricing: boolean; tariffVerdict: string }> {
    const inq = await this.#loadInquiry(input.inquiryId);
    const el = input.elements ?? {};
    const incoterm = typeof el.incoterm === 'string' ? el.incoterm : undefined;
    const taxInclusive = isTaxInclusive(incoterm);
    const tier = resolveApprovalTier({
      discountRate: input.discountRate ?? 0,
      amountUsd: input.amountUsd ?? 0,
      paymentRisk: input.paymentRisk ?? null,
      taxInclusive,
    });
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
    const { rows } = await appPool.query(
      `INSERT INTO quotation
         (org_id, inquiry_id, customer_id, version, supersedes_id, status, approval_tier, elements, currency, amount_usd, discount_rate,
          payment_risk, incoterm, tax_inclusive, dest_country, hs_code, cost_snapshot, pending_pricing, tariff_check,
          knowledge_refs, validity_days, created_by, created_agent, trace_id)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18::jsonb,$19::jsonb,$20,$21,'quotation.agent',$22)
       RETURNING id`,
      [
        ORG_ID, input.inquiryId, inq.customer_id ?? null, version, supersedesId, tier, JSON.stringify(el), input.currency ?? 'USD',
        input.amountUsd ?? null, input.discountRate ?? null, input.paymentRisk ?? null, incoterm ?? null, taxInclusive,
        typeof el.dest_country === 'string' ? el.dest_country : null, typeof el.hs_code === 'string' ? el.hs_code : null,
        JSON.stringify(cost), cost.pendingPricing, JSON.stringify(tariff), JSON.stringify(refs), validityDays,
        input.actorUserId, randomUUID(),
      ],
    );
    const id = Number(rows[0].id);
    this.logger.log(JSON.stringify({ event: 'quot_created', id, version, supersedesId, tier, pendingPricing: cost.pendingPricing, tariff: tariff.verdict }));
    return { id, version, supersedesId, tier, pendingPricing: cost.pendingPricing, tariffVerdict: tariff.verdict };
  }

  /** 提交审批：要素完整性硬门（缺项禁提审）；自决→生成已批记录直接批准；非自决→建上级 + 职能会签节点。 */
  async submit(id: number, actorUserId: number): Promise<{ status: QuotStatus; tier: ApprovalTier; nodes: number; selfDecision: boolean }> {
    const cur = await this.#load(id);
    if (!canQuotTransition(cur.status, 'pending_review')) throw new ConflictException({ code: 'ILLEGAL_SUBMIT', message: `${cur.status} 不能提审` });
    const el = checkElementsComplete(cur.elements);
    if (!el.ok) {
      const names = el.missing.map((k) => QUOT_ELEMENT_LABELS[k]).join('、');
      throw new ConflictException({ code: 'ELEMENTS_INCOMPLETE', message: `要素缺失，禁提审：${names}${el.invalidIncoterm ? '（含非法 Incoterms）' : ''}` });
    }

    const tier = cur.approval_tier;
    const tariffBlocks = blocksAutoSend(cur.tariff_check);
    const sendable = !cur.pending_pricing && !tariffBlocks;

    if (isSelfDecision(tier)) {
      // 自决=免提审但必须留痕：自动生成 supervisor 已批记录 + quotation.approved_by=本人
      await this.#insertNode(id, { kind: 'supervisor', seq: 1, requiredRole: 'self', status: 'approved', decidedBy: actorUserId, reason: '阈值内自决（免上级审批，留痕）' });
      await appPool.query(
        `UPDATE quotation SET status='approved', submitter_id=$2, approved_by=$2, approved_at=now(), sendable=$3, expires_at=$4, updated_at=now() WHERE org_id=$1 AND id=$5`,
        [ORG_ID, actorUserId, sendable, this.#expiry(cur.validity_days), id],
      );
      this.logger.log(JSON.stringify({ event: 'quot_self_approved', id, actorUserId, sendable }));
      return { status: 'approved', tier, nodes: 1, selfDecision: true };
    }

    await appPool.query(`UPDATE quotation SET status='pending_review', submitter_id=$2, expires_at=$3, updated_at=now() WHERE org_id=$1 AND id=$4`, [ORG_ID, actorUserId, this.#expiry(cur.validity_days), id]);
    const requiredRole = tier === 'manager_gm' ? 'gm' : 'sales_supervisor';
    await this.#insertNode(id, { kind: 'supervisor', seq: 1, requiredRole, status: 'pending' });
    const csNodes = await this.#buildCountersigns(cur);
    this.logger.log(JSON.stringify({ event: 'quot_submitted', id, tier, actorUserId, nodes: 1 + csNodes }));
    return { status: 'pending_review', tier, nodes: 1 + csNodes, selfDecision: false };
  }

  /** 审批批准（非自决须严格上级）：全节点通过 → approved + 锁版本；sendable 受待核价/税则人工确认约束。 */
  async approve(id: number, actorUserId: number): Promise<{ status: QuotStatus; sendable: boolean }> {
    const cur = await this.#load(id);
    if (!canQuotTransition(cur.status, 'approved')) throw new ConflictException({ code: 'ILLEGAL_APPROVE', message: `${cur.status} 不能批准` });
    const subs = await this.#subordinateIds(actorUserId);
    // pg 将 bigint 列以字符串返回，须归一为 number 才能命中闭包 Set<number>
    const submitterId = cur.submitter_id != null ? Number(cur.submitter_id) : actorUserId;
    const av = approverValid({ approverId: actorUserId, submitterId, tier: cur.approval_tier, approverSubordinateIds: subs });
    if (!av.ok) {
      await this.#audit(actorUserId, id, 'deny', `approve rejected: ${av.reason}`);
      throw new ForbiddenException({ code: 'APPROVER_INVALID', message: av.reason });
    }
    const tariffBlocks = blocksAutoSend(cur.tariff_check);
    const sendable = !cur.pending_pricing && !tariffBlocks && (await this.#allNodesApproved(id));
    await appPool.query(
      `UPDATE quotation SET status='approved', approved_by=$2, approved_at=now(), sendable=$3, updated_at=now() WHERE org_id=$1 AND id=$4`,
      [ORG_ID, actorUserId, sendable, id],
    );
    await appPool.query(`UPDATE approval_node SET status='approved', decided_by=$2, decided_at=now(), reason=COALESCE(reason,'上级批准'), updated_at=now() WHERE org_id=$1 AND quotation_id=$3 AND node_kind='supervisor' AND status='pending'`, [ORG_ID, actorUserId, id]);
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
    const av = approverValid({ approverId: actorUserId, submitterId, tier: cur.approval_tier, approverSubordinateIds: subs });
    if (!av.ok) {
      await this.#audit(actorUserId, id, 'deny', `reject invalid: ${av.reason}`);
      throw new ForbiddenException({ code: 'APPROVER_INVALID', message: av.reason });
    }
    await appPool.query(`UPDATE quotation SET status='rejected', reject_reason=$2, sendable=false, updated_at=now() WHERE org_id=$1 AND id=$3`, [ORG_ID, reason, id]);
    await appPool.query(`UPDATE approval_node SET status='rejected', decided_by=$2, decided_at=now(), reason=$3, updated_at=now() WHERE org_id=$1 AND quotation_id=$4 AND status='pending'`, [ORG_ID, actorUserId, reason, id]);
    await this.#audit(actorUserId, id, 'allow', `rejected: ${reason}`);
    return { status: 'rejected' };
  }

  /** 职能会签决定（duty_tag 派单）：否决即整单 rejected；放行且无待决上级节点则整单 approved。 */
  async decideNode(nodeId: number, to: 'approved' | 'rejected', reason: string | undefined, actorUserId: number): Promise<{ nodeStatus: string; quotationStatus: QuotStatus }> {
    const { rows } = await appPool.query(`SELECT * FROM approval_node WHERE org_id=$1 AND id=$2`, [ORG_ID, nodeId]);
    if (rows.length === 0) throw new NotFoundException(`审批节点 ${nodeId} 不存在`);
    const node = rows[0] as { quotation_id: number; status: string; node_kind: string };
    if (node.status !== 'pending') throw new ConflictException({ code: 'NODE_DECIDED', message: '节点已处理' });
    if (to === 'rejected' && !reason) throw new BadRequestException('会签否决必须附理由');
    await appPool.query(`UPDATE approval_node SET status=$2, decided_by=$3, decided_at=now(), reason=$4, updated_at=now() WHERE org_id=$1 AND id=$5`, [ORG_ID, to, actorUserId, reason ?? null, nodeId]);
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
      await appPool.query(`UPDATE quotation SET status='approved', sendable=$2, updated_at=now() WHERE org_id=$1 AND id=$3`, [ORG_ID, sendable, node.quotation_id]);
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
    const tier = resolveApprovalTier({ discountRate: changes.discountRate ?? Number(cur.discount_rate ?? 0), amountUsd: changes.amountUsd ?? Number(cur.amount_usd ?? 0), paymentRisk: changes.paymentRisk ?? (cur.payment_risk as string | null), taxInclusive });
    const cost = computeCostChain(changes.cost ?? {});
    const tariff = checkTariff({ incoterm: typeof el.incoterm === 'string' ? el.incoterm : 'FOB', destCountry: typeof el.dest_country === 'string' ? el.dest_country : null, hsCode: typeof el.hs_code === 'string' ? el.hs_code : null, tableAvailable: false, tableExpired: false, hit: false, autoValidateEnabled: TARIFF_AUTO });
    const { rows } = await appPool.query(
      `INSERT INTO quotation
         (org_id, inquiry_id, customer_id, version, supersedes_id, status, approval_tier, elements, currency, amount_usd, discount_rate,
          payment_risk, incoterm, tax_inclusive, dest_country, hs_code, cost_snapshot, pending_pricing, tariff_check, knowledge_refs,
          validity_days, created_by, created_agent, trace_id)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18::jsonb,$19::jsonb,$20,$21,'quotation.agent',$22)
       RETURNING id, version`,
      [
        ORG_ID, cur.inquiry_id, cur.customer_id, cur.version + 1, cur.id, tier, JSON.stringify(el), cur.currency,
        changes.amountUsd ?? cur.amount_usd, changes.discountRate ?? cur.discount_rate, changes.paymentRisk ?? cur.payment_risk,
        el.incoterm ?? null, taxInclusive, el.dest_country ?? null, el.hs_code ?? null, JSON.stringify(cost), cost.pendingPricing,
        JSON.stringify(tariff), JSON.stringify(cur.knowledge_refs), typeof el.validity_days === 'number' ? el.validity_days : cur.validity_days,
        actorUserId, randomUUID(),
      ],
    );
    this.logger.log(JSON.stringify({ event: 'quot_revise', fromId: cur.id, newId: Number(rows[0].id), version: Number(rows[0].version), actorUserId }));
    return { id: Number(rows[0].id), version: Number(rows[0].version) };
  }

  // —— 查询 / 脱敏 ——
  /**
   * 报价单详情：额外带出该单当前待决的职能会签节点（node_id / duty_tag / node_sla_deadline）。
   * 页面据此在「报价单（按编号查询后操作）」行内直接执行会签决定：待报价询盘列表按本人可见范围与 S5–S7 收窄，
   * 按单号查询是不受该口径影响的兜底入口（节点取 seq 最小的一条，与待办列表同口径）。
   */
  async getQuotation(id: number): Promise<unknown> {
    const cur = await this.#load(id);
    const { rows } = await appPool.query(
      `SELECT id AS node_id, duty_tag, sla_deadline AS node_sla_deadline
         FROM approval_node
        WHERE org_id=$1 AND quotation_id=$2 AND node_kind='countersign' AND status='pending'
        ORDER BY seq ASC, id ASC LIMIT 1`,
      [ORG_ID, id],
    );
    const node = rows[0] as { node_id: number | string; duty_tag: string | null; node_sla_deadline: Date | null } | undefined;
    return {
      ...cur,
      node_id: node ? Number(node.node_id) : null,
      duty_tag: node?.duty_tag ?? null,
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
    n: { kind: 'supervisor' | 'countersign'; seq: number; requiredRole?: string; dutyTag?: string; assigneeUserId?: number | null; escalated?: boolean; escalateTo?: string; status: 'pending' | 'approved' | 'rejected'; decidedBy?: number; reason?: string },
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
      `INSERT INTO approval_node (org_id, quotation_id, node_kind, seq, duty_tag, assignee_user_id, required_role, status, decided_by, reason, escalated, escalate_to, sla_deadline)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [ORG_ID, quotationId, n.kind, n.seq, n.dutyTag ?? null, n.assigneeUserId ?? null, n.requiredRole ?? null, n.status, n.decidedBy ?? null, n.reason ?? null, n.escalated ?? false, n.escalateTo ?? null, sla],
    );
  }

  /** 依 duty_tag 建职能会签节点（财务/法务/技术）；缺人升级 sales_manager→gm→owner 并留告警。 */
  async #buildCountersigns(cur: QuotRow): Promise<number> {
    const el = cur.elements;
    const cs = requiredCountersignsFor(cur, el);
    const { rows } = await appPool.query(`SELECT id, duty_tag FROM icap_user WHERE org_id=$1 AND duty_tag IS NOT NULL AND deleted_at IS NULL`, [ORG_ID]);
    // 注：domain 的 DutyUser.personId 为历史命名，本链路口径实为 icap_user.id（与 assignee_user_id/decided_by 同体系，0030 已正名列）
    const candidates: DutyUser[] = rows.map((r) => ({ personId: Number(r.id), roles: [], dutyTag: r.duty_tag as DutyUser['dutyTag'] }));
    let seq = 2;
    let count = 0;
    for (const need of cs.filter((x) => x.required)) {
      const res = assignCountersign(candidates, need.tag);
      await this.#insertNode(cur.id, { kind: 'countersign', seq: seq++, dutyTag: need.tag, assigneeUserId: res.assigneePersonIds[0] ?? null, escalated: res.escalated, escalateTo: res.escalateTo, status: 'pending', reason: res.reason });
      count++;
    }
    return count;
  }

  async #allNodesApproved(quotationId: number): Promise<boolean> {
    const { rows } = await appPool.query(`SELECT count(*)::int AS pending FROM approval_node WHERE org_id=$1 AND quotation_id=$2 AND status <> 'approved'`, [ORG_ID, quotationId]);
    return Number(rows[0]?.pending ?? 0) === 0;
  }

  async #subordinateIds(userId: number): Promise<Set<number>> {
    const { rows } = await appPool.query(`SELECT user_id FROM icap_user_closure WHERE org_id=$1 AND ancestor_id=$2`, [ORG_ID, userId]);
    return new Set<number>(rows.map((r) => Number(r.user_id)));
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

  async #audit(actorUserId: number, quotationId: number, authz: 'allow' | 'deny', detail: string): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
         VALUES ($1,$2,'user',$3,'quotation_approve','quotation.agent',$4,$5,$6::jsonb)`,
        [ORG_ID, randomUUID(), actorUserId, authz, String(quotationId), JSON.stringify({ quotationId, detail })],
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', error: (e as Error).message })));
  }
}

// 会签需求（服务侧组装 domain 参数，成本链/含税/税则命中 → 财务/法务/技术）
function requiredCountersignsFor(cur: QuotRow, el: Record<string, unknown>) {
  const hasCostChain = !cur.pending_pricing;
  const antiDumpHit = cur.tariff_check?.verdict === 'block_manual';
  const hasCertClaim = !!el.cert_requirement && String(el.cert_requirement).trim() !== '';
  return requiredCountersigns({ hasCostChain, taxInclusive: cur.tax_inclusive, antiDumpHit, hasCertClaim, exportControlled: false });
}

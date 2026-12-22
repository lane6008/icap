// 外贸工具箱（WP-18 / M8-01-01…05）—— 只读计算，不新增表/角色/能力，不落业务库。
// 复用所属单据既有 capability（workbench:view / quotation:view / won:confirm）；结果仅回填草稿或展示。
// 每次调用与结果入 agent_audit_event（intent='toolbox'，仅追加）；缺参数/待核价返回 pending_*（不臆造数字）。
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  diffQuotations,
  estimateContainer,
  estimateLeadTime,
  evaluateWonGate,
  firstResponseCountdown,
  type CartonSpec,
  type ToolOutcome,
  type WonGateResult,
} from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

interface InquiryRow {
  level: 'A' | 'B' | 'C' | 'D' | null;
  created_at: Date;
}
interface QuotRow {
  id: number;
  version: number;
  supersedes_id: number | null;
  currency: string;
  amount_usd: string | number | null;
  incoterm: string | null;
  validity_days: number | null;
  pending_pricing: boolean;
  elements: Record<string, unknown>;
}
interface CountdownView {
  inquiryId: number;
  result: ReturnType<typeof firstResponseCountdown>;
}

@Injectable()
export class ToolboxService {
  private readonly logger = new Logger('toolbox');

  constructor(private readonly cal: CalendarService) {}

  /** M8-01-01 首响 SLA 倒计时（锚点=有效询盘入库 created_at，工作日历口径与工作台同源）。 */
  async firstResponse(inquiryId: number, actorUserId: number): Promise<CountdownView> {
    const { rows } = await appPool.query(`SELECT level, created_at FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL LIMIT 1`, [ORG_ID, inquiryId]);
    const r = rows[0] as InquiryRow | undefined;
    if (!r) throw new NotFoundException({ code: 'INQUIRY_NOT_FOUND', message: `询盘 ${inquiryId} 不存在` });
    const calendar = await this.cal.calendar();
    const result = firstResponseCountdown({ level: r.level ?? null, anchor: r.created_at ?? null, now: new Date(), calendar });
    await this.#audit(actorUserId, 'first_response_countdown', result.status);
    return { inquiryId, result };
  }

  /** M8-02-01 赢单凭证 Checklist（从现有表推导可判定的凭证；未归档者如实计为缺失）。 */
  async wonChecklist(inquiryId: number, actorUserId: number): Promise<{ inquiryId: number } & WonGateResult> {
    const { rows: q } = await appPool.query(`SELECT 1 FROM quotation WHERE org_id=$1 AND inquiry_id=$2 AND status='approved' AND deleted_at IS NULL LIMIT 1`, [ORG_ID, inquiryId]);
    const { rows: b } = await appPool.query(`SELECT review_status, redline FROM background_report WHERE org_id=$1 AND inquiry_id=$2 ORDER BY created_at DESC LIMIT 1`, [ORG_ID, inquiryId]);
    const br = b[0] as { review_status: string; redline: boolean } | undefined;
    // 合同/PI 归档：以 won_pi_record 存在有效归档为权威事实源（M3-07 校验/确认赢单必传，见 0061）。
    const { rows: pi } = await appPool.query(`SELECT 1 FROM won_pi_record WHERE org_id=$1 AND inquiry_id=$2 AND deleted_at IS NULL LIMIT 1`, [ORG_ID, inquiryId]);
    const ev = evaluateWonGate({
      quotationApproved: q.length > 0,
      backgroundCleared: Boolean(br && !br.redline && (br.review_status === 'approved' || br.review_status === 'overridden')),
      // 收款确认、发货方案：赢单门禁列随 P2 M-07，当前无权威源 → 如实未勾（不得凭空判定可赢单）
      contractArchived: pi.length > 0,
      paymentTermsConfirmed: false,
      depositReceived: false,
      shipmentPlanReady: false,
    });
    await this.#audit(actorUserId, 'won_checklist', ev.passed ? 'passed' : 'incomplete');
    return { inquiryId, ...ev };
  }

  /** M8-03-01 报价版本 Diff（沿 supersedes_id 取上一版本比对；待核价不臆造价格方向）。 */
  async quotationDiff(quotationId: number, actorUserId: number): Promise<ToolOutcome<unknown> & { quotationId: number }> {
    const cur = await this.#loadQuotation(quotationId);
    if (!cur.supersedes_id) {
      const empty: ToolOutcome<unknown> = { status: 'pending_param', missing: ['supersedes_id'] };
      await this.#audit(actorUserId, 'quotation_diff', empty.status);
      return { ...empty, quotationId };
    }
    const base = await this.#loadQuotation(cur.supersedes_id);
    const result = diffQuotations(this.#toView(base), this.#toView(cur));
    await this.#audit(actorUserId, 'quotation_diff', result.status);
    return { ...result, quotationId };
  }

  /** M8-04-01 交期试算（纯参数计算，缺项返回 pending_param）。 */
  async leadTime(input: { orderDate?: string | null; productionDays?: number | null; transitDays?: number | null }, actorUserId: number): Promise<ToolOutcome<unknown>> {
    const parsed = input.orderDate ? new Date(input.orderDate) : null;
    const result = estimateLeadTime({
      orderDate: parsed && !Number.isNaN(parsed.getTime()) ? parsed : null,
      productionDays: input.productionDays ?? null,
      transitDays: input.transitDays ?? null,
    });
    await this.#audit(actorUserId, 'lead_time', result.status);
    return result;
  }

  /** M8-05-01 CBM 与柜型估算（缺体积/毛重返回 pending_param，不臆造柜数）。 */
  async container(carton: CartonSpec, actorUserId: number): Promise<ToolOutcome<unknown>> {
    const result = estimateContainer(carton);
    await this.#audit(actorUserId, 'container_estimate', result.status);
    return result;
  }

  async #loadQuotation(id: number): Promise<QuotRow> {
    const { rows } = await appPool.query(
      `SELECT id, version, supersedes_id, currency, amount_usd, incoterm, validity_days, pending_pricing, elements
         FROM quotation WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL LIMIT 1`,
      [ORG_ID, id],
    );
    const r = rows[0] as QuotRow | undefined;
    if (!r) throw new NotFoundException({ code: 'QUOTATION_NOT_FOUND', message: `报价 ${id} 不存在` });
    return r;
  }

  #toView(r: QuotRow) {
    const el = r.elements ?? {};
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    return {
      version: r.version,
      currency: r.currency ?? null,
      unitPrice: num(el.unit_price),
      quantity: num(el.quantity),
      totalPrice: num(r.amount_usd),
      incoterm: r.incoterm ?? (typeof el.incoterm === 'string' ? el.incoterm : null),
      paymentTerms: typeof el.payment_term === 'string' ? el.payment_term : null,
      validityDays: r.validity_days ?? null,
      pendingPricing: r.pending_pricing,
    };
  }

  async #audit(actorId: number, tool: string, outcome: string): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref)
         VALUES ($1,$2,'user',$3,'toolbox',$4,'allow',$5)`,
        [ORG_ID, randomUUID(), actorId, tool, `tool=${tool};outcome=${outcome}`],
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', tool, error: (e as Error).message })));
  }
}

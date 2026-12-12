// 背调 + 合规 + 审核编排（WP-11 / M3-01-01…04、M8-02）。
// 背调 Agent 本阶段为 mock（分渠道快调方案），制裁名单源为 mock/人工清单：
//   命中即红线；覆盖局限明示、绝不静默放行；红线 → 冻结 + 首响钟挂起（pause）；
//   未"确认可开发"（review_status=approved）不进入主动触达（供 WP-12 首响调 checkOutreachGate）。
// 判定口径全部下沉 @icap/domain（可单测），本服务只做编排 + 落库 + 审计。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import {
  PAYMENT_RISK_MATRIX,
  assessReport,
  canReviewTransition,
  chooseScheme,
  EVIDENCE_LAYERS,
  evaluateOutreach,
  GEMINI_QUERY_ANGLES,
  paymentTermAdvice,
  requiresCrossBorderFerry,
  resolveDiligencePlan,
  screenSanctions,
  type Coverage,
  type DiligenceScheme,
  type EvidenceItem,
  type EvidenceLayer,
  type ExportManifestItem,
  type PaymentType,
  type ReportAssessment,
  type ReviewStatus,
  type RiskLight,
  type SanctionRecord,
  type ScreeningResult,
} from '@icap/domain';
import { FerryService } from '../ferry/ferry.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
// 本阶段制裁名单：mock / 人工清单（覆盖局限，未查到 ≠ 无风险）。P2 换权威源（UN/OFAC/EU…）。
const MANUAL_SANCTIONS: SanctionRecord[] = [
  { list: 'OFAC_SDN', kind: 'sanction', matchKey: 'acmetrading', displayName: 'ACME TRADING LLC' },
  { list: 'ENTITY_LIST', kind: 'export_control', matchKey: 'badco', displayName: 'BAD CO' },
  { list: 'UNRELIABLE_ENTITY', kind: 'unreliable', matchKey: 'riskimport', displayName: 'RISK IMPORT CO' },
  { list: 'FATF_BLACK', kind: 'high_risk_country', matchKey: 'nowhere', displayName: 'FATF Blacklist Jurisdiction', country: 'NW' },
];
const SANCTIONS_COVERAGE: Coverage = (process.env.SANCTION_COVERAGE as Coverage) || 'manual';

export interface RunDiligenceInput {
  inquiryId?: number;
  customerId?: number;
  channel?: string;
  company?: { name?: string; domain?: string; contactName?: string; destinationCountry?: string; publicProfileUrl?: string };
  paymentType?: PaymentType;
  isNewCustomer?: boolean;
  redlineFlags?: string[];
  evidence?: EvidenceItem[]; // 背调 Agent 产出（缺省 → mock 生成，字段级标未查到）
  /** M3 背调页选定的数据源（collection_source.id）；不传则沿用分渠道默认方案（向后兼容）。 */
  sourceIds?: number[];
  actorUserId?: number;
}

/** 本次背调用到的数据源快照（落 background_report.sources，报告可追溯“这条结论靠哪个源取证”）。 */
export interface DiligenceSourceSnapshot {
  id: number;
  channel: string;
  label: string;
  region: string;
  accessMode: string;
  /** 该源在分渠道背调方案中承担的数据源组合。 */
  dataSources: string[];
  /** 仅 Gemini 联网搜索：本次拆定的检索角度。 */
  angles?: string[];
}

/** 跨境联动入队结果（境外源需在新加坡前置区执行，经过去程摆渡下发）。 */
export interface DiligenceFerryTask {
  taskId: string;
  sourceId: number;
  allowed: number;
  blocked: number;
  dedup: boolean;
}

export interface DiligenceReport {
  id: number;
  light: RiskLight;
  redline: boolean;
  reviewStatus: ReviewStatus;
  scheme: DiligenceScheme;
  assessment: ReportAssessment;
  screening: ScreeningResult;
  paymentRisk?: PaymentRisk;
  outreach: { canOutreach: boolean; freeze: boolean; slaPause: boolean; reason: string };
  termAdvice: string;
  durationMs: number;
  /** 本次选用的数据源快照（未选源时为空数组）。 */
  sources: DiligenceSourceSnapshot[];
  /** 跨境联动入队的摆渡任务（仅境外源；未入队时为空数组）。 */
  ferryTasks: DiligenceFerryTask[];
  /** 跨境联动失败原因（副作用失败不阻断报告出具，但必须显式留痕）。 */
  ferryErrors: { sourceId: number; reason: string }[];
}

type PaymentRisk = 'low' | 'low_medium' | 'medium' | 'high' | 'extreme';

/** mock 背调 Agent 证据生成：有公司名/域名 → 企业主体+交易身份记已验证；其余"未查到"（明示局限）。 */
function mockEvidence(input: RunDiligenceInput): EvidenceItem[] {
  const hasIdentity = !!(input.company?.name || input.company?.domain);
  const now = new Date().toISOString();
  return EVIDENCE_LAYERS.map((layer) => {
    const known = hasIdentity && (layer === 'entity' || layer === 'identity');
    return {
      layer,
      conclusion: known ? `公开渠道已核（${input.company?.name ?? input.company?.domain}）` : '未查到',
      source: known ? 'web_mock' : 'none',
      observedAt: now,
      verified: known,
      notFound: !known,
    };
  });
}

/**
 * 把证据层归因到选定数据源（Agent 汇总口径）。
 * 本阶段不发起真实外呼/检索：仅将应由该源补证的层标注为「待取证」并写明角度，
 * 绝不把未取证层伪造成已验证（verified 保持 false、notFound 保持 true）。
 */
export function attributeToSources(evidence: EvidenceItem[], sources: DiligenceSourceSnapshot[]): EvidenceItem[] {
  const gemini = sources.find((s) => s.channel === 'gemini_search');
  if (!gemini) return evidence;
  const angleOf = new Map<EvidenceLayer, string>();
  for (const angle of GEMINI_QUERY_ANGLES) {
    const layer = angle.layers[0];
    if (layer) angleOf.set(layer, angle.key);
  }
  return evidence.map((e) => {
    if (e.verified) return e;
    return {
      ...e,
      conclusion: `待「${gemini.label}」联网检索取证（本阶段未接入真实检索）`,
      source: `gemini_web_search:${angleOf.get(e.layer) ?? 'general'}`,
    };
  });
}

@Injectable()
export class DiligenceService {
  private readonly logger = new Logger('diligence');

  constructor(private readonly ferry: FerryService) {}

  /**
   * 解析并快照 M3 背调页选定的数据源：仅接受已启用、且关联「背调采集」场景的源。
   * 传了 sourceIds 却一个都不命中→直接拒（不静默降级为不选源，否则用户以为已用该源取证）。
   */
  async #resolveSources(sourceIds?: number[]): Promise<DiligenceSourceSnapshot[]> {
    const ids = (Array.isArray(sourceIds) ? sourceIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) return [];
    const { rows } = await appPool.query(
      `SELECT id, channel_type, label, region, access_mode, enabled, scenarios
         FROM collection_source WHERE org_id=$1 AND deleted_at IS NULL AND id = ANY($2::bigint[])`,
      [ORG_ID, ids],
    );
    const byId = new Map<number, Record<string, unknown>>(rows.map((r) => [Number(r.id), r]));
    const picked: DiligenceSourceSnapshot[] = [];
    const skipped: { id: number; reason: string }[] = [];
    for (const id of ids) {
      const r = byId.get(id);
      if (!r) {
        skipped.push({ id, reason: '数据源不存在' });
        continue;
      }
      if (!r.enabled) {
        skipped.push({ id, reason: `数据源「${r.label}」已停用` });
        continue;
      }
      const scenarios = Array.isArray(r.scenarios) ? (r.scenarios as string[]) : [];
      if (!scenarios.includes('background_check')) {
        skipped.push({ id, reason: `数据源「${r.label}」未关联背调采集场景` });
        continue;
      }
      const channel = String(r.channel_type);
      const plan = resolveDiligencePlan(channel);
      picked.push({
        id,
        channel,
        label: String(r.label),
        region: String(r.region),
        accessMode: String(r.access_mode),
        dataSources: [...plan.dataSources],
        ...(channel === 'gemini_search' ? { angles: GEMINI_QUERY_ANGLES.map((a) => a.key) } : {}),
      });
    }
    if (picked.length === 0) {
      throw new BadRequestException({
        code: 'DILIGENCE_SOURCE_UNAVAILABLE',
        message: `选定的背调数据源均不可用：${skipped.map((s) => s.reason).join('；')}`,
      });
    }
    if (skipped.length > 0) {
      this.logger.warn(JSON.stringify({ event: 'diligence_sources_skipped', skipped }));
    }
    return picked;
  }

  /**
   * 跨境联动：选中的境外（region='sg'）数据源需在新加坡前置区执行，按「背调采集 + 单次手动」入队去程摆渡任务。
   * 出境清单只放公开检索键（域名/公开企业名/公开主页）；单个源入队失败不阻断报告出具，但逐条留痕回传。
   */
  async #enqueueCrossBorder(
    sources: DiligenceSourceSnapshot[],
    company: RunDiligenceInput['company'],
    reportId: number,
  ): Promise<{ tasks: DiligenceFerryTask[]; errors: { sourceId: number; reason: string }[] }> {
    const tasks: DiligenceFerryTask[] = [];
    const errors: { sourceId: number; reason: string }[] = [];
    if (sources.length === 0) return { tasks, errors };
    const targets = (
      [
        company?.domain ? { field: 'domain', value: company.domain } : null,
        company?.name ? { field: 'publicCompanyName', value: company.name } : null,
        company?.publicProfileUrl ? { field: 'publicProfileUrl', value: company.publicProfileUrl } : null,
      ].filter(Boolean) as ExportManifestItem[]
    ).filter((t) => !!t.value);
    for (const s of sources) {
      if (!requiresCrossBorderFerry(s.region)) continue; // 境内源直接取证，无需出境
      try {
        const r = await this.ferry.enqueueCollect({
          sourceId: s.id,
          scenario: 'background_check',
          triggerMode: 'manual',
          targets,
          scope: `${s.id}.r${reportId}`,
        });
        tasks.push({ taskId: r.taskId, sourceId: s.id, allowed: r.allowed, blocked: r.blocked, dedup: r.dedup });
      } catch (e) {
        errors.push({ sourceId: s.id, reason: (e as Error).message });
        this.logger.warn(JSON.stringify({ event: 'diligence_ferry_enqueue_error', reportId, sourceId: s.id, reason: (e as Error).message }));
      }
    }
    return { tasks, errors };
  }

  /** 执行背调（快/深调）：Agent 证据 + 合规筛查 + 评级 + 红线冻结/挂起判定 → 落库 + 审计 + 人工队列。 */
  async run(input: RunDiligenceInput): Promise<DiligenceReport> {
    if (!input.inquiryId && !input.customerId) throw new BadRequestException('inquiryId 或 customerId 必填其一');
    const t0 = Date.now();
    const sources = await this.#resolveSources(input.sourceIds);
    const baseEvidence = input.evidence && input.evidence.length > 0 ? input.evidence : mockEvidence(input);
    const evidence = attributeToSources(baseEvidence, sources);
    const screening = screenSanctions(
      {
        companyName: input.company?.name,
        domain: input.company?.domain,
        contactName: input.company?.contactName,
        destinationCountry: input.company?.destinationCountry,
      },
      MANUAL_SANCTIONS,
      SANCTIONS_COVERAGE,
    );
    const paymentRisk = input.paymentType ? PAYMENT_RISK_MATRIX[input.paymentType] : undefined;
    const deepRequired = requiresDeep(screening, paymentRisk);
    const scheme = chooseScheme({ isNewCustomer: input.isNewCustomer ?? true, deepRequired });
    const assessment = assessReport({ evidence, screening, paymentRisk, redlineFlags: input.redlineFlags });
    const outreach = evaluateOutreach({ light: assessment.light, reviewStatus: 'pending' });
    const termAdvice = paymentTermAdvice({ isNewCustomer: input.isNewCustomer ?? true, risk: paymentRisk });
    const durationMs = Date.now() - t0;
    const traceId = randomUUID();

    const id = await tx(async (q) => {
      const r = await q(
        `INSERT INTO background_report
           (org_id, customer_id, inquiry_id, channel, scheme, light, redline, review_status, evidence, screening,
            pending_verify, reasons, payment_type, payment_risk, deep_diligence, coverage, coverage_note,
            sla_paused, pause_reason, duration_ms, trace_id, created_by, created_agent, sources)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'diligence.agent',$22::jsonb)
         RETURNING id`,
        [
          ORG_ID, input.customerId ?? null, input.inquiryId ?? null, input.channel ?? null, scheme, assessment.light,
          assessment.redline, JSON.stringify(evidence), JSON.stringify(screening), JSON.stringify(assessment.pendingVerify),
          JSON.stringify(assessment.reasons), input.paymentType ?? null, paymentRisk ?? null, assessment.deepDiligence,
          screening.coverage, screening.coverageNote, outreach.slaPause, outreach.slaPause ? outreach.reason.slice(0, 120) : null,
          durationMs, traceId, input.actorUserId ?? null, JSON.stringify(sources),
        ],
      );
      const reportId = Number(r.rows[0].id);
      // 红线 / 需人工 → 入统一人工队列（diligence_review），附确认可开发待办
      if (assessment.requiresManualReview || assessment.redline) {
        await q(
          `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, reason, sla_paused, pause_reason)
           VALUES ($1,'diligence_review',$2,$3,$4,'sales_supervisor',$5,$6,$7)`,
          [
            ORG_ID,
            input.inquiryId ? 'inquiry' : 'customer',
            input.inquiryId ?? input.customerId,
            assessment.redline ? 1 : 3,
            assessment.reasons.join('；') || '背调待人工确认可开发',
            outreach.slaPause,
            outreach.slaPause ? 'redline_freeze' : null,
          ],
        );
      }
      return reportId;
    });

    // 跨境联动：境外数据源按「背调采集」场景入队去程摆渡任务（报告已落库，以 reportId 作幂等粒度）
    const ferry = await this.#enqueueCrossBorder(sources, input.company, id);

    // Agent 全链路审计（仅追加）：意图→授权→产出
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'agent',$3,'diligence_screen','diligence.agent','allow',$4,$5::jsonb)`,
      [
        ORG_ID, traceId, input.actorUserId ?? null, String(id),
        JSON.stringify({
          light: assessment.light,
          redline: assessment.redline,
          coverage: screening.coverage,
          scheme,
          durationMs,
          sourceIds: sources.map((s) => s.id),
          ferryTasks: ferry.tasks.map((t) => t.taskId),
          ferryErrors: ferry.errors,
        }),
      ],
    );
    this.logger.log(JSON.stringify({ event: 'diligence_run', id, light: assessment.light, redline: assessment.redline, scheme, durationMs, coverage: screening.coverage, sources: sources.length, ferryTasks: ferry.tasks.length, ferryErrors: ferry.errors.length }));

    return {
      id,
      light: assessment.light,
      redline: assessment.redline,
      reviewStatus: 'pending',
      scheme,
      assessment,
      screening,
      paymentRisk,
      outreach,
      termAdvice,
      durationMs,
      sources,
      ferryTasks: ferry.tasks,
      ferryErrors: ferry.errors,
    };
  }

  /** 人工审核状态机：pending→approved（确认可开发）/overridden（改判留痕）；红线不得直接批准。 */
  async review(id: number, to: ReviewStatus, reason: string | undefined, actorUserId: number): Promise<{ reviewStatus: ReviewStatus }> {
    if (!canReviewTransition('pending', to) && !canReviewTransition('approved', to) && !canReviewTransition('overridden', to)) {
      throw new BadRequestException(`非法审核状态：${to}`);
    }
    const { rows } = await appPool.query(`SELECT id, review_status, redline, sla_paused FROM background_report WHERE org_id=$1 AND id=$2`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`背调报告 ${id} 不存在`);
    const cur = rows[0] as { id: number; review_status: ReviewStatus; redline: boolean; sla_paused: boolean };
    if (!canReviewTransition(cur.review_status, to)) {
      throw new ConflictException({ code: 'ILLEGAL_REVIEW', message: `${cur.review_status}→${to} 非法` });
    }
    if (to === 'approved' && cur.redline) {
      throw new ConflictException({ code: 'REDLINE_REQUIRES_OVERRIDE', message: '红线报告不得直接确认可开发，须改判(overridden)并附理由' });
    }
    if (to === 'overridden' && !reason) throw new BadRequestException('改判必须附理由（留痕）');
    const release = to === 'approved' || (to === 'overridden' && !cur.redline);
    await tx(async (q) => {
      await q(
        `UPDATE background_report SET review_status=$2, reviewed_by=$3, reviewed_at=now(), review_reason=$4,
             sla_paused=CASE WHEN $5::boolean THEN false ELSE sla_paused END,
             pause_reason=CASE WHEN $5::boolean THEN NULL ELSE pause_reason END, updated_at=now()
           WHERE org_id=$1 AND id=$6`,
        [ORG_ID, to, actorUserId, reason ?? null, release, id],
      );
      await q(
        `UPDATE review_queue SET closed_at=now(), outcome=$3::jsonb
          WHERE org_id=$1 AND queue_type='diligence_review' AND ref_id=(SELECT COALESCE(inquiry_id, customer_id) FROM background_report WHERE org_id=$1 AND id=$2) AND closed_at IS NULL`,
        [ORG_ID, id, JSON.stringify({ reviewStatus: to, reason: reason ?? null })],
      );
    });
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'diligence_review','diligence.review',$4,$5,$6::jsonb)`,
      [ORG_ID, randomUUID(), actorUserId, to === 'approved' ? 'allow' : 'ask', String(id), JSON.stringify({ from: cur.review_status, to, reason: reason ?? null, released: release })],
    );
    this.logger.log(JSON.stringify({ event: 'diligence_review', id, to, actorUserId, released: release }));
    return { reviewStatus: to };
  }

  /** 主动触达门（供 WP-12 首响执行前调用）：取最新报告，未"确认可开发"或红线 → 不可触达。 */
  async checkOutreachGate(ref: { inquiryId?: number; customerId?: number }): Promise<{ canOutreach: boolean; freeze: boolean; reason: string }> {
    if (!ref.inquiryId && !ref.customerId) throw new BadRequestException('inquiryId 或 customerId 必填其一');
    const { rows } = await appPool.query(
      `SELECT light, review_status FROM background_report
        WHERE org_id=$1 AND (($2::bigint IS NOT NULL AND inquiry_id=$2) OR ($3::bigint IS NOT NULL AND customer_id=$3))
        ORDER BY created_at DESC LIMIT 1`,
      [ORG_ID, ref.inquiryId ?? null, ref.customerId ?? null],
    );
    if (rows.length === 0) return { canOutreach: false, freeze: false, reason: '尚未背调：未确认可开发，不进入主动触达' };
    const r = rows[0] as { light: RiskLight; review_status: ReviewStatus };
    const d = evaluateOutreach({ light: r.light, reviewStatus: r.review_status });
    return { canOutreach: d.canOutreach, freeze: d.freeze, reason: d.reason };
  }

  async getReport(id: number): Promise<unknown> {
    const { rows } = await appPool.query(`SELECT * FROM background_report WHERE org_id=$1 AND id=$2`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`背调报告 ${id} 不存在`);
    return rows[0];
  }

  async listPending(limit = 50): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, customer_id, inquiry_id, light, redline, scheme, review_status, coverage, created_at
         FROM background_report WHERE org_id=$1 AND review_status='pending' ORDER BY redline DESC, created_at ASC LIMIT $2`,
      [ORG_ID, limit],
    );
    return rows;
  }
}

function requiresDeep(screening: ScreeningResult, paymentRisk?: PaymentRisk): boolean {
  if (paymentRisk === 'high' || paymentRisk === 'extreme') return true;
  return screening.hits.some((h) => h.kind === 'high_risk_country');
}

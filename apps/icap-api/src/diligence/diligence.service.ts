// 背调 + 合规 + 审核编排（WP-11 / M3-01-01…04、M9-01）。
// 背调 Agent 本阶段为 mock（分渠道快调方案），制裁名单源为 mock/人工清单：
//   命中即红线；覆盖局限明示、绝不静默放行；红线 → 冻结 + 首响钟挂起（pause）；
//   未"确认可开发"（review_status=approved）不进入主动触达（供 WP-12 首响调 checkOutreachGate）。
// 人工审核统一为一个「改判」动作（通过 / 不通过 / 提交上级审核 / 红线人工放行），理由必填留痕。
// 判定口径全部下沉 @icap/domain（可单测），本服务只做编排 + 落库 + 审计。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import {
  PAYMENT_RISK_MATRIX,
  applySupplementEvidence,
  assessReport,
  canReviewTransition,
  chooseScheme,
  diligenceStatusLabel,
  EVIDENCE_LAYERS,
  evaluateOutreach,
  GEMINI_QUERY_ANGLES,
  isReviewTarget,
  normalizeSupplementSources,
  paymentTermAdvice,
  requiresCrossBorderFerry,
  resolveDiligencePlan,
  REVIEW_STATUS_CN,
  screenSanctions,
  SUPPLEMENT_CHANNEL,
  validateDiligenceVerdictRule,
  type Coverage,
  type DiligenceScheme,
  type DiligenceVerdictRule,
  type EvidenceItem,
  type EvidenceLayer,
  type ExportManifestItem,
  type PaymentType,
  type ReportAssessment,
  type ReviewStatus,
  type RiskLight,
  type SanctionRecord,
  type ScreeningResult,
  type SupplementSource,
} from '@icap/domain';
import { FerryService } from '../ferry/ferry.service.js';
import { TripgateService } from '../triplegate/triplegate.service.js';
import { WorkbenchService } from '../workbench/workbench.service.js';
import { ApprovalRegistryService } from '../approval/approval-registry.service.js';
import { FeishuService } from '../feishu/feishu.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
// 本阶段制裁名单：mock / 人工清单（覆盖局限，未查到 ≠ 无风险）。P2 换权威源（UN/OFAC/EU…）。
const MANUAL_SANCTIONS: SanctionRecord[] = [
  { list: 'OFAC_SDN', kind: 'sanction', matchKey: 'acmetrading', displayName: 'ACME TRADING LLC' },
  { list: 'ENTITY_LIST', kind: 'export_control', matchKey: 'badco', displayName: 'BAD CO' },
  { list: 'UNRELIABLE_ENTITY', kind: 'unreliable', matchKey: 'riskimport', displayName: 'RISK IMPORT CO' },
  { list: 'FATF_BLACK', kind: 'high_risk_country', matchKey: 'nowhere', displayName: 'FATF Blacklist Jurisdiction', country: 'NW' },
];
const SANCTIONS_COVERAGE: Coverage = (process.env.SANCTION_COVERAGE as Coverage) || 'manual';

/**
 * 红线清单 → 本次纳入筛查的名单类别范围（M3 发起背调表单逐单选择，原 M6-04-01 分渠道方案迁入）。
 * 与 domain SanctionKind 对齐：sanction/export_control/unreliable 命中即红线，high_risk_country 触发深调（黄）。
 * 缺省（未选清单 / 未知标识）走全量筛查，保持既有口径不变（向后兼容）。
 */
const REDLINE_SCOPE: Record<string, readonly string[]> = {
  sanction_basic: ['sanction', 'export_control'],
  sanction_full: ['sanction', 'export_control', 'unreliable', 'high_risk_country'],
  denied_party: ['export_control', 'unreliable'],
  pep: [],
};

/** 按选定的红线清单裁剪待筛查名单记录；未选或未知清单原样返回（全量）。 */
function scopeSanctionRecords(records: SanctionRecord[], redlineList?: string): SanctionRecord[] {
  const kinds = redlineList ? REDLINE_SCOPE[redlineList] : undefined;
  if (!kinds) return records;
  return records.filter((r) => kinds.includes(r.kind));
}

export interface RunDiligenceInput {
  inquiryId?: number;
  customerId?: number;
  channel?: string;
  company?: { name?: string; domain?: string; contactName?: string; destinationCountry?: string; publicProfileUrl?: string };
  paymentType?: PaymentType;
  isNewCustomer?: boolean;
  redlineFlags?: string[];
  evidence?: EvidenceItem[]; // 背调 Agent 产出（缺省 → mock 生成，字段级标未查到）
  /**
   * M3 发起背调表单逐单选定的「背调方案」（原 M6-04-01 分渠道方案迁入）。
   * 传 quick/deep 时覆盖 chooseScheme 推导（deepRequired 仍强制深调兜底，不下探）；不传则沿用既有推导（向后兼容）。
   */
  plan?: DiligenceScheme;
  /**
   * M3 发起背调表单逐单选定的「背调数据源」（取证维度键，如 domain_registry/business_registration）。
   * 非空时写入本次各数据源快照的取证维度；不传则沿用分渠道默认（resolveDiligencePlan）。
   */
  dataSources?: string[];
  /**
   * M3 发起背调表单逐单选定的「红线清单」（sanction_basic/sanction_full/denied_party/pep）。
   * 决定本次名单筛查纳入的类别范围（见 REDLINE_SCOPE）；不传/未知则全量筛查（向后兼容）。
   */
  redlineList?: string;
  /** M3 背调页选定的数据源（collection_source.id）；不传则沿用分渠道默认方案（向后兼容）。 */
  sourceIds?: number[];
  /**
   * M3 背调页「其他数据源」临时补充的取证网址（仅本次报告留痕，不登记为 M9 数据源）。
   * region 缺省由 domain 按 TLD 启发式判定；境外网址的取证指令随已勾选的境外数据源一并下发。
   */
  supplements?: { url: string; layer?: string | null; region?: string }[];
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
  /** 仅人工补充网址（channel='supplement'）：目标 URL 与其拟补证的证据层（null=不限层）。此类快照无 collection_source 行，id 固定为 0。 */
  url?: string;
  layer?: string | null;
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
  /** 本次发起背调表单逐单选定的方案/数据源/红线清单（未选时分别回落 null / 空数组 / null，供页面回显）。 */
  plan: DiligenceScheme | null;
  dataSources: string[];
  redlineList: string | null;
  /** 本次选用的数据源快照（未选源时为空数组）。 */
  sources: DiligenceSourceSnapshot[];
  /** 跨境联动入队的摆渡任务（仅境外源；未入队时为空数组）。 */
  ferryTasks: DiligenceFerryTask[];
  /** 跨境联动失败原因（副作用失败不阻断报告出具，但必须显式留痕）。 */
  ferryErrors: { sourceId: number; reason: string }[];
  /** 本次选定但未能采用的数据源（停用 / 未关联背调场景 / 不存在）——前端据此列「失败渠道」并可只对这些源重试。 */
  sourceSkips: { id: number; reason: string }[];
  /** 本次被拒的补充取证网址（格式非法 / 超上限）；去重不算失败。 */
  supplementRejections: { url: string; reason: string }[];
  /** 补充网址的下发口径说明（如境外网址但本次未勾选任何境外源 → 本次仅登记不出境）。 */
  supplementNotes: string[];
}

type PaymentRisk = 'low' | 'low_medium' | 'medium' | 'high' | 'extreme';

/** 取网址主机名作为补充取证源的展示名（解析失败回落原串截断，不抛错）。 */
function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 40);
  }
}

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
  const customs = sources.find((s) => s.channel === 'customs_data');
  if (!gemini && !customs) return evidence;
  const angleOf = new Map<EvidenceLayer, string>();
  for (const angle of GEMINI_QUERY_ANGLES) {
    const layer = angle.layers[0];
    if (layer) angleOf.set(layer, angle.key);
  }
  return evidence.map((e) => {
    if (e.verified) return e;
    // 海关数据只承担「贸易真实性（trade）」层补证，不越界改写其他证据层。
    if (customs && e.layer === 'trade') {
      return {
        ...e,
        conclusion: `待「${customs.label}」按目标企业名称查询海关提单/关单记录取证（本阶段未接入真实海关接口外呼）`,
        source: 'customs_data:trade_history',
      };
    }
    if (!gemini) return e;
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

  constructor(
    private readonly ferry: FerryService,
    /** 只复用其「本人有权查看的询盘」口径（含 inquiry:view 授予范围 × 职级收紧），避免背调列表另建一套可见性规则。 */
    @Optional() private readonly tripgate?: TripgateService,
    /** 「提交上级审核」复用工作台升级链（直接上级承接、≤4 工作小时），不另建一套升级路由。 */
    @Optional() private readonly workbench?: WorkbenchService,
    /** M6-09 审批台账（唯一定义入口）：「背调结论复核」闸门启用状态从这里读。 */
    @Optional() private readonly registry?: ApprovalRegistryService,
    @Optional() private readonly feishu?: FeishuService,
  ) {}

  /**
   * 解析并快照 M3 背调页选定的数据源：仅接受已启用、且关联「背调采集」场景的源。
   * 传了 sourceIds 却一个都不命中→直接拒（不静默降级为不选源，否则用户以为已用该源取证）。
   * 部分命中时不拒：跳过的源随报告回传（sourceSkips），供页面列「失败渠道」并单独重试。
   */
  async #resolveSources(
    sourceIds?: number[],
    chosenDataSources?: string[],
  ): Promise<{ picked: DiligenceSourceSnapshot[]; skipped: { id: number; reason: string }[] }> {
    const ids = (Array.isArray(sourceIds) ? sourceIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) return { picked: [], skipped: [] };
    // M3 发起背调表单逐单选定的取证维度（非空时覆盖分渠道默认方案）。
    const chosen = Array.isArray(chosenDataSources) ? chosenDataSources.filter((d) => typeof d === 'string' && d.length > 0) : [];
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
        dataSources: chosen.length > 0 ? [...chosen] : [...plan.dataSources],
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
    return { picked, skipped };
  }

  /**
   * 跨境联动：选中的境外（region='sg'）数据源需在新加坡前置区执行，按「背调采集 + 单次手动」入队去程摆渡任务。
   * 出境清单只放公开检索键（域名/公开企业名/公开主页）；单个源入队失败不阻断报告出具，但逐条留痕回传。
   * 人工补充网址（不新建 M9 数据源）按同一口径分流：境内网址本地直连仅登记；
   *   境外网址以 publicProfileUrl（已在出境最小化白名单）追加到本次已勾选境外源的取证指令里，
   *   不凭空产生新出境通道（无境外源可挂时就只登记、如实回传说明）。
   */
  async #enqueueCrossBorder(
    sources: DiligenceSourceSnapshot[],
    company: RunDiligenceInput['company'],
    reportId: number,
    supplements: SupplementSource[] = [],
  ): Promise<{ tasks: DiligenceFerryTask[]; errors: { sourceId: number; reason: string }[]; notes: string[] }> {
    const tasks: DiligenceFerryTask[] = [];
    const errors: { sourceId: number; reason: string }[] = [];
    const notes: string[] = [];
    const overseas = supplements.filter((s) => s.region === 'sg');
    const local = supplements.filter((s) => s.region === 'cn');
    if (local.length > 0) {
      notes.push(`${String(local.length)} 条境内补充网址已随报告登记（境内页面本地直连，不涉及出境取证）`);
    }
    if (sources.length === 0) {
      if (overseas.length > 0) {
        notes.push(`${String(overseas.length)} 条境外补充网址本次仅登记未下发取证：需同时勾选至少一个位于新加坡前置区的背调数据源`);
      }
      return { tasks, errors, notes };
    }
    const supplementTargets: ExportManifestItem[] = overseas.map((s) => ({ field: 'publicProfileUrl', value: s.url }));
    const targets = (
      [
        company?.domain ? { field: 'domain', value: company.domain } : null,
        company?.name ? { field: 'publicCompanyName', value: company.name } : null,
        company?.publicProfileUrl ? { field: 'publicProfileUrl', value: company.publicProfileUrl } : null,
        ...supplementTargets,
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
    if (overseas.length > 0 && tasks.length === 0) {
      notes.push(`${String(overseas.length)} 条境外补充网址本次未随取证指令下发（境外数据源入队未成功），已在报告内如实登记为待取证`);
    } else if (overseas.length > 0) {
      notes.push(`${String(overseas.length)} 条境外补充网址已随境外数据源的取证指令一并下发（仅公开主页链接入出境清单）`);
    }
    return { tasks, errors, notes };
  }

  /**
   * 读取生效的「通过与不通过」判定规则（M6-04 compliance_rule.code='diligence_verdict'）。
   * 行缺失或项非法时逐项回落领域默认（= 历史硬编码口径），不拒执行背调。
   */
  async #verdictRule(): Promise<DiligenceVerdictRule> {
    const { rows } = await appPool.query(
      `SELECT config FROM compliance_rule WHERE org_id=$1 AND code='diligence_verdict' LIMIT 1`,
      [ORG_ID],
    );
    return validateDiligenceVerdictRule(rows[0]?.config).rule;
  }

  /** 执行背调（快/深调）：Agent 证据 + 合规筛查 + 评级 + 红线冻结/挂起判定 → 落库 + 审计 + 人工队列。 */
  async run(input: RunDiligenceInput): Promise<DiligenceReport> {
    if (!input.inquiryId && !input.customerId) throw new BadRequestException('inquiryId 或 customerId 必填其一');
    const t0 = Date.now();
    const { picked: sources, skipped: sourceSkips } = await this.#resolveSources(input.sourceIds, input.dataSources);
    // 人工补充取证网址（「其他数据源」表单）：最多 SUPPLEMENT_URL_MAX 条，非法项不静默丢弃而是随报告回传。
    const supplement = normalizeSupplementSources(input.supplements);
    const supplementSnapshots: DiligenceSourceSnapshot[] = supplement.items.map((s) => ({
      id: 0, // 不占 collection_source，快照内固定 0（前端按 channel==='supplement' + url 区分）
      channel: SUPPLEMENT_CHANNEL,
      label: hostnameOf(s.url),
      region: s.region,
      accessMode: 'manual_url',
      dataSources: ['manual_supplement_url'],
      url: s.url,
      layer: s.layer,
    }));
    const snapshots = [...sources, ...supplementSnapshots];
    const baseEvidence = input.evidence && input.evidence.length > 0 ? input.evidence : mockEvidence(input);
    const evidence = applySupplementEvidence(attributeToSources(baseEvidence, sources), supplement.items);
    const screening = screenSanctions(
      {
        companyName: input.company?.name,
        domain: input.company?.domain,
        contactName: input.company?.contactName,
        destinationCountry: input.company?.destinationCountry,
      },
      // M3 发起背调表单逐单选定的红线清单决定本次纳入筛查的名单类别（未选则全量）。
      scopeSanctionRecords(MANUAL_SANCTIONS, input.redlineList),
      SANCTIONS_COVERAGE,
    );
    const paymentRisk = input.paymentType ? PAYMENT_RISK_MATRIX[input.paymentType] : undefined;
    const deepRequired = requiresDeep(screening, paymentRisk);
    // 逐单选定的背调方案优先：deep 恒深调；quick 仅在不强制深调（无高付款风险/高风险国家）时生效；未选则沿用推导。
    const scheme: DiligenceScheme =
      input.plan === 'deep'
        ? 'deep'
        : input.plan === 'quick'
          ? deepRequired
            ? 'deep'
            : 'quick'
          : chooseScheme({ isNewCustomer: input.isNewCustomer ?? true, deepRequired });
    const assessment = assessReport({ evidence, screening, paymentRisk, redlineFlags: input.redlineFlags }, await this.#verdictRule());
    const outreach = evaluateOutreach({ light: assessment.light, reviewStatus: 'pending' });
    const termAdvice = paymentTermAdvice({ isNewCustomer: input.isNewCustomer ?? true, risk: paymentRisk });
    const durationMs = Date.now() - t0;
    const traceId = randomUUID();

    let reviewQueueId: number | null = null;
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
          durationMs, traceId, input.actorUserId ?? null, JSON.stringify(snapshots),
        ],
      );
      const reportId = Number(r.rows[0].id);
      // 红线 / 需人工 → 入统一人工队列（diligence_review），附确认可开发待办
      if (assessment.requiresManualReview || assessment.redline) {
        const rq = await q(
          `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, reason, sla_paused, pause_reason)
           VALUES ($1,'diligence_review',$2,$3,$4,'sales_supervisor',$5,$6,$7) RETURNING id`,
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
        if (rq.rows[0]?.id != null) reviewQueueId = Number(rq.rows[0].id);
      }
      return reportId;
    });
    if (this.feishu && reviewQueueId != null) {
      await this.feishu.notifyReviewQueueTask(reviewQueueId, {
        title: assessment.redline ? '背调复核提醒（红线）：有背调报告需上级复核确认' : '背调复核提醒：背调报告需人工确认可开发',
        enforcerKey: 'diligence.review',
        fallbackRoles: ['sales_supervisor'],
        excludeUserIds: input.actorUserId ? [input.actorUserId] : [],
        link: '/app/M3/diligence',
      });
    }

    // 跨境联动：境外数据源按「背调采集」场景入队去程摆渡任务（报告已落库，以 reportId 作幂等粒度）
    const ferry = await this.#enqueueCrossBorder(sources, input.company, id, supplement.items);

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
          verifiedLayers: assessment.verifiedLayers,
          verdictRule: assessment.verdictRule,
          plan: input.plan ?? null,
          dataSources: input.dataSources ?? [],
          redlineList: input.redlineList ?? null,
          sourceIds: sources.map((s) => s.id),
          sourceSkips,
          supplements: supplement.items,
          supplementRejections: supplement.rejected,
          ferryTasks: ferry.tasks.map((t) => t.taskId),
          ferryErrors: ferry.errors,
        }),
      ],
    );
    this.logger.log(JSON.stringify({ event: 'diligence_run', id, light: assessment.light, redline: assessment.redline, scheme, durationMs, coverage: screening.coverage, sources: sources.length, supplements: supplement.items.length, ferryTasks: ferry.tasks.length, ferryErrors: ferry.errors.length }));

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
      plan: input.plan ?? null,
      dataSources: Array.isArray(input.dataSources) ? input.dataSources : [],
      redlineList: input.redlineList ?? null,
      sources: snapshots,
      ferryTasks: ferry.tasks,
      ferryErrors: ferry.errors,
      sourceSkips,
      supplementRejections: supplement.rejected,
      supplementNotes: ferry.notes,
    };
  }

  /**
   * 境外（新加坡）取证回流：把 SG 侧审核合格的公司级结论写入**既有**背调报告并重新定级（用户定稿 2026-12-14）。
   * 纪律：
   *  - 报告必须落库保存；只更新既有报告，不新建第二条事实；
   *  - **不重新入队去程摆渡**（本方法就是回程结果，再入队会形成 SG↔广州回环）；
   *  - 新出现红线 → 已「确认可开发」的报告强制回落 pending（须重新人工核定）并挂起首响钟；
   *  - 逐条留痕：证据来源带 `sg:<渠道>:<源>` 前缀，变更入 agent_audit_event。
   */
  async applySgEvidence(
    reportId: number,
    input: {
      evidence: EvidenceItem[];
      company?: RunDiligenceInput['company'];
      sourceNote: string;
      traceId?: string;
    },
  ): Promise<{
    id: number;
    light: RiskLight;
    redline: boolean;
    reviewStatus: ReviewStatus;
    pendingVerify: string[];
    reasons: string[];
    coverage: Coverage;
  }> {
    const { rows } = await appPool.query(
      `SELECT id, customer_id, inquiry_id, review_status, payment_type FROM background_report WHERE org_id=$1 AND id=$2`,
      [ORG_ID, reportId],
    );
    if (rows.length === 0) throw new NotFoundException(`背调报告 ${reportId} 不存在`);
    const row = rows[0] as {
      id: number;
      customer_id: number | null;
      inquiry_id: number | null;
      review_status: ReviewStatus;
      payment_type: PaymentType | null;
    };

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
    const paymentRisk = row.payment_type ? PAYMENT_RISK_MATRIX[row.payment_type] : undefined;
    const assessment = assessReport({ evidence: input.evidence, screening, paymentRisk }, await this.#verdictRule());
    // 红线新出现 → 不得沿用「已确认可开发」，强制回落待人工重新核定（fail-closed）
    const nextStatus: ReviewStatus = assessment.redline && row.review_status === 'approved' ? 'pending' : row.review_status;
    const outreach = evaluateOutreach({ light: assessment.light, reviewStatus: nextStatus });
    const traceId = input.traceId ?? randomUUID();
    // M6-09 台账：背调结论复核环节停用 → 不再产生复核待办（只告警留痕）；
    //   触达门（approved 才可发信）与红线回落属 domain 铁律，不受台账控制。
    const reviewGate = this.registry ? await this.registry.actionFor('diligence.review') : 'enforce';

    let reviewQueueId: number | null = null;
    await tx(async (q) => {
      await q(
        `UPDATE background_report
            SET evidence=$2::jsonb, screening=$3::jsonb, light=$4, redline=$5, pending_verify=$6::jsonb, reasons=$7::jsonb,
                coverage=$8, coverage_note=$9, deep_diligence=$10, review_status=$11,
                sla_paused=$12, pause_reason=$13, updated_at=now()
          WHERE org_id=$1 AND id=$14`,
        [
          ORG_ID,
          JSON.stringify(input.evidence),
          JSON.stringify(screening),
          assessment.light,
          assessment.redline,
          JSON.stringify(assessment.pendingVerify),
          JSON.stringify(assessment.reasons),
          screening.coverage,
          screening.coverageNote,
          assessment.deepDiligence,
          nextStatus,
          outreach.slaPause,
          outreach.slaPause ? outreach.reason.slice(0, 120) : null,
          reportId,
        ],
      );
      // 需人工 / 红线 → 确保存在未关闭的 diligence_review 队列项（已存在则不重复入队）
      const refType = row.inquiry_id ? 'inquiry' : 'customer';
      const refId = row.inquiry_id ?? row.customer_id;
      if ((assessment.requiresManualReview || assessment.redline) && refId != null && reviewGate === 'skip') {
        this.logger.warn(
          JSON.stringify({ event: 'registry_gate_skipped', enforcerKey: 'diligence.review', reportId, refType, refId, note: '台账已停用「背调结论复核」，本次不入复核待办（告警留痕）' }),
        );
      } else if ((assessment.requiresManualReview || assessment.redline) && refId != null) {
        const open = await q(
          `SELECT id FROM review_queue
            WHERE org_id=$1 AND queue_type='diligence_review' AND ref_type=$2 AND ref_id=$3 AND closed_at IS NULL LIMIT 1`,
          [ORG_ID, refType, refId],
        );
        if (open.rows.length === 0) {
          const rq = await q(
            `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, reason, sla_paused, pause_reason)
             VALUES ($1,'diligence_review',$2,$3,$4,'sales_supervisor',$5,$6,$7) RETURNING id`,
            [
              ORG_ID,
              refType,
              refId,
              assessment.redline ? 1 : 3,
              assessment.reasons.join('；') || '境外取证回流，待人工确认可开发',
              outreach.slaPause,
              outreach.slaPause ? 'redline_freeze' : null,
            ],
          );
          if (rq.rows[0]?.id != null) reviewQueueId = Number(rq.rows[0].id);
        }
      }
    });
    if (this.feishu && reviewQueueId != null) {
      await this.feishu.notifyReviewQueueTask(reviewQueueId, {
        title: '背调复核提醒：境外取证回流，报告待人工确认可开发',
        enforcerKey: 'diligence.review',
        fallbackRoles: ['sales_supervisor'],
        link: '/app/M3/diligence',
      });
    }

    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'agent',NULL,'diligence_sg_evidence','diligence.agent','allow',$3,$4::jsonb)`,
      [
        ORG_ID,
        traceId,
        String(reportId),
        JSON.stringify({
          sourceNote: input.sourceNote,
          evidenceLayers: input.evidence.length,
          light: assessment.light,
          redline: assessment.redline,
          reviewStatus: nextStatus,
          coverage: screening.coverage,
        }),
      ],
    );
    this.logger.log(
      JSON.stringify({ event: 'diligence_sg_evidence', id: reportId, light: assessment.light, redline: assessment.redline, reviewStatus: nextStatus, evidenceLayers: input.evidence.length, traceId }),
    );

    return {
      id: reportId,
      light: assessment.light,
      redline: assessment.redline,
      reviewStatus: nextStatus,
      pendingVerify: assessment.pendingVerify,
      reasons: assessment.reasons,
      coverage: screening.coverage,
    };
  }

  /**
   * 人工改判（统一入口，四种结论与落库状态一对一）：
   *   approved 通过（确认可开发）/ rejected 不通过（不可开发）/ escalated 提交上级审核 / overridden 人工放行（解除红线）。
   * 纪律：
   *   - 迁移合法性由 domain 状态机判定（同态重复提交不算改判）；pending 不是人工结论，不可被改判回去；
   *   - 理由一律必填（留痕）；红线报告不得判为「通过」（fail-closed，只能人工放行或不通过）；
   *   - 解除首响挂起只在「通过 / 人工放行」时发生；不通过与上级审核保持原挂起状态（结论未定不静默恢复计时）；
   *   - 提交上级走工作台升级链（escalate_leader，直接上级承接，≤4 工作小时），本条结论暂不生效；
   *   - 出终论时同时闭环本单的背调复核待办与上级审核待办，避免上级队列遗留僵尸项；
   *   - 「通过 / 人工放行」即触发客户入册（写 customer.admitted_at，进 M5-03 客户主数据），见 #admitCustomer。
   */
  async review(
    id: number,
    to: ReviewStatus,
    reason: string | undefined,
    actorUserId: number,
    actorRoles: string[] = [],
  ): Promise<{ reviewStatus: ReviewStatus; statusLabel: string; admittedCustomerId: number | null; escalation?: { queueId: number; assignedRole: string; dueAt: string | null } }> {
    if (!isReviewTarget(to)) throw new BadRequestException(`非法审核结论：${String(to)}`);
    const trimmed = String(reason ?? '').trim();
    if (!trimmed) throw new BadRequestException('改判必须填写理由（留痕）');
    const { rows } = await appPool.query(
      `SELECT id, review_status, redline, sla_paused, inquiry_id, customer_id FROM background_report WHERE org_id=$1 AND id=$2`,
      [ORG_ID, id],
    );
    if (rows.length === 0) throw new NotFoundException(`背调报告 ${id} 不存在`);
    const cur = rows[0] as {
      id: number;
      review_status: ReviewStatus;
      redline: boolean;
      sla_paused: boolean;
      inquiry_id: number | null;
      customer_id: number | null;
    };
    if (!canReviewTransition(cur.review_status, to)) {
      throw new ConflictException({
        code: 'ILLEGAL_REVIEW',
        message: `${diligenceStatusLabel(cur.review_status, cur.redline)}→${REVIEW_STATUS_CN[to]} 不是合法的改判路径`,
      });
    }
    if (to === 'approved' && cur.redline) {
      throw new ConflictException({
        code: 'REDLINE_REQUIRES_OVERRIDE',
        message: '红线报告不得判为通过：请选「人工放行（解除红线）」或「不通过」',
      });
    }
    const release = to === 'approved' || to === 'overridden';
    const refId = cur.inquiry_id != null ? Number(cur.inquiry_id) : cur.customer_id != null ? Number(cur.customer_id) : 0;
    // 提交上级审核（不改结论，只换人判）：先走工作台升级链落待办，通道未启用 / 无关联对象一律拒写，
    //   不得把状态停在无人接手的「上级审核中」。escalate 本身幂等（同人同对象同类未闭环不重落），
    //   故即使后续状态写入失败，重试不会堆重复待办。
    let escalation: { queueId: number; assignedRole: string; dueAt: string | null } | undefined;
    if (to === 'escalated') {
      const wb = this.workbench;
      if (!wb) throw new BadRequestException('提交上级通道未启用，请联系系统管理员');
      if (!refId) throw new BadRequestException('该报告未关联询盘或客户，无法提交上级');
      const r = await wb.escalate(
        { kind: 'leader', refType: cur.inquiry_id != null ? 'inquiry' : 'customer', refId, reason: `背调提交上级审核：${trimmed}` },
        { userId: actorUserId, roles: actorRoles },
      );
      escalation = { queueId: r.queueId, assignedRole: r.assignedRole, dueAt: r.dueAt };
    }

    await tx(async (q) => {
      await q(
        `UPDATE background_report SET review_status=$2, reviewed_by=$3, reviewed_at=now(), review_reason=$4,
             sla_paused=CASE WHEN $5::boolean THEN false ELSE sla_paused END,
             pause_reason=CASE WHEN $5::boolean THEN NULL ELSE pause_reason END, updated_at=now()
           WHERE org_id=$1 AND id=$6`,
        [ORG_ID, to, actorUserId, trimmed, release, id],
      );
      // 出终论（非送上级）才闭环待办；送上级时要保留背调复核项，否则上级看不到原队列上下文。
      // 注：参数一律要出现在 SQL 里（多传一个未引用的 $n 会被 PG 报「无法确定参数 $n 的数据类型」）。
      if (to !== 'escalated') {
        const outcome = JSON.stringify({ reviewStatus: to, reason: trimmed, actorUserId });
        await q(
          `UPDATE review_queue SET closed_at=now(), outcome=$2::jsonb
            WHERE org_id=$1 AND queue_type='diligence_review' AND ref_id=$3 AND closed_at IS NULL`,
          [ORG_ID, outcome, refId],
        );
        await q(
          `UPDATE review_queue SET closed_at=now(), outcome=$2::jsonb
            WHERE org_id=$1 AND ref_type=$3 AND ref_id=$4 AND queue_type IN ('escalate_leader','escalate_admin') AND closed_at IS NULL`,
          [ORG_ID, outcome, cur.inquiry_id != null ? 'inquiry' : 'customer', refId],
        );
      }
    });

    // 入册（M5-03 客户主数据）：用户 2026-12-21 口径——进客户台账的闸门是「背调通过」，不是三道关通过。
    //   approved 与 overridden 都解除了触达门、等同确认可开发，故同口径入册；rejected / escalated 结论未定不入册。
    const admittedCustomerId = release ? await this.#admitCustomer(cur, actorUserId) : null;

    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'diligence_review','diligence.review',$4,$5,$6::jsonb)`,
      [
        ORG_ID,
        randomUUID(),
        actorUserId,
        to === 'approved' ? 'allow' : to === 'rejected' ? 'deny' : 'ask',
        String(id),
        JSON.stringify({ from: cur.review_status, to, reason: trimmed, released: release, escalated: escalation?.queueId ?? null, admittedCustomerId }),
      ],
    );
    this.logger.log(
      JSON.stringify({ event: 'diligence_review', id, from: cur.review_status, to, actorUserId, released: release, escalated: escalation?.queueId ?? null, admittedCustomerId }),
    );
    return { reviewStatus: to, statusLabel: REVIEW_STATUS_CN[to], admittedCustomerId, ...(escalation ? { escalation } : {}) };
  }

  /** 客户入册：背调「确认可开发 / 红线人工放行」时写 admitted_at，自此出现在 M5-03 客户主数据列表。
   *  三道关放行只建查重锚点（admitted_at 为空、列表不展示），本方法是自动链路上唯一的入册出口。
   *  幂等：已入册的行不刷时刻（保留首次入册时间供审计）。历史行为 NULL 时由本方法补写。
   *  兜底：报告与询盘均未挂客户（无强键未建档的漏网件）→ 先复用三道关同一套建档启发式补建，再入册。 */
  async #admitCustomer(
    cur: { inquiry_id: number | null; customer_id: number | null },
    actorUserId: number,
  ): Promise<number | null> {
    let customerId = cur.customer_id != null ? Number(cur.customer_id) : null;
    const inquiryId = cur.inquiry_id != null ? Number(cur.inquiry_id) : null;
    if (customerId == null && inquiryId != null) {
      const { rows } = await appPool.query(
        `SELECT customer_id FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
        [ORG_ID, inquiryId],
      );
      if (rows[0]?.customer_id != null) customerId = Number(rows[0].customer_id);
    }
    if (customerId == null && inquiryId != null && this.tripgate) {
      customerId = await this.tripgate.ensureCustomerForInquiry(inquiryId);
    }
    if (customerId == null) return null;
    await appPool.query(
      `UPDATE customer
          SET admitted_at=now(), admitted_by=$2, admitted_source='diligence',
              lifecycle_stage = COALESCE(lifecycle_stage, 'lead'),
              updated_at=now()
        WHERE org_id=$1 AND id=$3 AND deleted_at IS NULL AND admitted_at IS NULL`,
      [ORG_ID, actorUserId, customerId],
    );
    return customerId;
  }

  /** 主动触达门（供 WP-12 首响执行前调用）：取最新报告，未"确认可开发"或红线 → 不可触达。 */
  async checkOutreachGate(ref: {
    inquiryId?: number;
    customerId?: number;
  }): Promise<{ canOutreach: boolean; freeze: boolean; slaPause: boolean; reason: string }> {
    if (!ref.inquiryId && !ref.customerId) throw new BadRequestException('inquiryId 或 customerId 必填其一');
    const { rows } = await appPool.query(
      `SELECT light, review_status FROM background_report
        WHERE org_id=$1 AND (($2::bigint IS NOT NULL AND inquiry_id=$2) OR ($3::bigint IS NOT NULL AND customer_id=$3))
        ORDER BY created_at DESC LIMIT 1`,
      [ORG_ID, ref.inquiryId ?? null, ref.customerId ?? null],
    );
    if (rows.length === 0) return { canOutreach: false, freeze: false, slaPause: false, reason: '尚未背调：未确认可开发，不进入主动触达' };
    const r = rows[0] as { light: RiskLight; review_status: ReviewStatus };
    const d = evaluateOutreach({ light: r.light, reviewStatus: r.review_status });
    return { canOutreach: d.canOutreach, freeze: d.freeze, slaPause: d.slaPause, reason: d.reason };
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

  /**
   * 已背调询盘列表（M3 背调页「已背调的询盘线索」区）：范围沿用「本人有权查看的询盘」，
   * 只保留有背调报告的（未背调的线索留在「转化漏斗」看），附最新一份报告的灯色/红线/审核状态。
   * 背调状态中文由 domain diligenceStatusLabel 统一派生（与列表 current_status 同口径，前端只读不拼）。
   */
  async listReported(filter: { actorUserId?: number; limit?: number } = {}): Promise<unknown[]> {
    const scope = await this.#visibleInquiries(filter);
    const ids = scope.map((r) => Number(r.id)).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) return [];
    const { rows } = await appPool.query(
      `SELECT DISTINCT ON (b.inquiry_id) b.id, b.inquiry_id, b.customer_id, b.light, b.redline, b.review_status,
              b.scheme, b.coverage, b.created_at, b.reviewed_at
         FROM background_report b
        WHERE b.org_id=$1 AND b.inquiry_id = ANY($2::bigint[])
        ORDER BY b.inquiry_id, b.created_at DESC, b.id DESC`,
      [ORG_ID, ids],
    );
    const byInquiry = new Map<number, Record<string, unknown>>(rows.map((r) => [Number(r.inquiry_id), r]));
    return scope
      .filter((r) => byInquiry.has(Number(r.id)))
      .map((r) => {
        const b = byInquiry.get(Number(r.id)) as Record<string, unknown>;
        return {
          inquiry_id: Number(r.id),
          raw_id: r.raw_id ?? null,
          subject: r.subject ?? null,
          channel: r.channel ?? null,
          level: r.level ?? null,
          customer_id: r.customer_id ?? null,
          owner_name: r.owner_name ?? '未分配',
          current_status: r.current_status ?? null,
          report_id: Number(b.id),
          light: b.light,
          redline: b.redline,
          review_status: b.review_status,
          scheme: b.scheme,
          coverage: b.coverage,
          report_created_at: b.created_at,
          diligence_status: diligenceStatusCn(b.review_status, b.redline),
        };
      });
  }

  /**
   * 按询盘取最新一份背调报告（含证据链原文）：M3 背调页顶部“本条线索”回显用。
   * 未背调返回 null（不报错）——页面据此改出「发起背调」而不是报告内容。
   */
  async latestReport(inquiryId: number): Promise<Record<string, unknown> | null> {
    const { rows } = await appPool.query(
      `SELECT * FROM background_report WHERE org_id=$1 AND inquiry_id=$2 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [ORG_ID, inquiryId],
    );
    return rows.length === 0 ? null : (rows[0] as Record<string, unknown>);
  }

  /**
   * 有权查看的询盘行：优先复用 TripgateService.listValid(mine)（inquiry:view 授予范围 × 职级收紧 + 已派生中文列），
   * 未注入 / 无操作人时回落本 org 全量 active 询盘（与待人工审核队列同口径，不因装配缺失而空页）。
   */
  async #visibleInquiries(filter: { actorUserId?: number; limit?: number }): Promise<Record<string, unknown>[]> {
    const limit = Math.min(filter.limit ?? 100, 200);
    if (!this.tripgate || filter.actorUserId == null) {
      const { rows } = await appPool.query(
        `SELECT i.id, i.raw_id, r.raw_subject AS subject, i.channel, i.level, i.customer_id, i.owner_person_id,
                COALESCE(per.real_name, '未分配') AS owner_name
           FROM inquiry i
           LEFT JOIN inquiry_raw r ON r.id = i.raw_id AND r.org_id = i.org_id
           LEFT JOIN person per ON per.id = i.owner_person_id
          WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active'
          ORDER BY i.created_at DESC LIMIT $2`,
        [ORG_ID, limit],
      );
      return rows as Record<string, unknown>[];
    }
    return (await this.tripgate.listValid({ mine: true, actorUserId: filter.actorUserId, limit })) as Record<string, unknown>[];
  }
}

/** 背调状态中文：统一走 domain（页面与服务端共用一份，不再两处各写一遍）。 */
const diligenceStatusCn = diligenceStatusLabel;

function requiresDeep(screening: ScreeningResult, paymentRisk?: PaymentRisk): boolean {
  if (paymentRisk === 'high' || paymentRisk === 'extreme') return true;
  return screening.hits.some((h) => h.kind === 'high_risk_country');
}

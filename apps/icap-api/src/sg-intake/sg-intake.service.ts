// 新加坡前置区回传入站（SG → 广州）。用户定稿 2026-12-14：
//  A 询盘：SG 侧 Agent 审核合格的境外询盘 → 落 inquiry_raw（仅追加）→ 过权威三道关：
//          accepted 自动分派进销售转化漏斗；review 提交人工；rejected 废单（可申诉）。
//  B 背调：SG 侧剔除 PII 后的公司级取证 → **原始数据不落广州**，只把结论写入既有背调报告
//          （报告落库保存）并重新定级；不重新入队去程摆渡（防 SG↔广州回环）。
//
// 纪律：
//  - 入站一律 HMAC 校验（时间窗 + 常量时间比对）；未配置密钥一律拒收（fail-closed）。
//  - 载荷含纯个人身份字段 / 未登记身份字段 → 硬拦拒收（SG 侧已剔除，此处为兜底）。
//  - 判定口径全部下沉 @icap/domain；本服务只做编排 + 落库 + 审计。
import { BadRequestException, ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  EVIDENCE_LAYERS,
  hasPersonalIdentity,
  isChannel,
  type AgentReviewRule,
  type EvidenceItem,
  type EvidenceLayer,
  type KeptIdentity,
  type SgFerryDiligencePayload,
  type SgFerryInquiryPayload,
  type SgFerryPayload,
} from '@icap/domain';
import { ComplianceService } from '../compliance/compliance.service.js';
import { DiligenceService } from '../diligence/diligence.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { TripgateService } from '../triplegate/triplegate.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

/** 签名有效窗（毫秒）：超出即判重放/时钟漂移，拒收。 */
const SIGNATURE_WINDOW_MS = 300_000;

/** 取证结论中表示「没查到」的写法 → 计入待核实清单，不静默当作通过。 */
const NOT_FOUND_RE = /未查到|无记录|not\s*found|no\s*record|none\s*found/i;

/** reportRef 口径：背调去程摆渡 scope = `${sourceId}.r${reportId}`；兼容裸 r123 / 123。 */
const REPORT_REF_RE = /^(?:\d+\.)?r?(\d+)$/i;

function identityValue(identities: KeptIdentity[] | undefined, field: string): string | null {
  const v = identities?.find((i) => i?.field === field)?.value;
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

/** 解析背调报告号（reportRef → reportId）；无法解析返回 null（由上层拒收）。 */
export function parseReportRef(ref: string | null | undefined): number | null {
  const m = REPORT_REF_RE.exec((ref ?? '').trim());
  const n = m?.[1] ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * SG 取证结论 → 8 层证据项。
 *  - 缺失层一律明示「境外取证未覆盖该层」（notFound），绝不静默当作通过；
 *  - 境外结论由 SG Agent 审核产出、未经人工核验 → verified 恒为 false（报告仍须人工确认可开发）。
 */
function toEvidence(findings: SgFerryDiligencePayload['findings'], channel: string, now: string): EvidenceItem[] {
  const byLayer = new Map<EvidenceLayer, { conclusion: string; source: string; observedAt: string }>();
  for (const f of findings ?? []) {
    if (!f || !(EVIDENCE_LAYERS as readonly string[]).includes(f.layer)) continue;
    const conclusion = (f.conclusion ?? '').trim();
    if (conclusion === '' || byLayer.has(f.layer)) continue;
    const observedAt = f.observedAt && !Number.isNaN(new Date(f.observedAt).getTime()) ? new Date(f.observedAt).toISOString() : now;
    byLayer.set(f.layer, { conclusion, source: (f.source ?? 'sg_agent').trim() || 'sg_agent', observedAt });
  }
  return EVIDENCE_LAYERS.map((layer): EvidenceItem => {
    const f = byLayer.get(layer);
    if (!f) {
      return { layer, conclusion: '境外取证未覆盖该层', source: `sg:${channel}:none`, observedAt: now, verified: false, notFound: true };
    }
    return {
      layer,
      conclusion: f.conclusion,
      source: `sg:${channel}:${f.source}`,
      observedAt: f.observedAt,
      verified: false,
      notFound: NOT_FOUND_RE.test(f.conclusion),
    };
  });
}

@Injectable()
export class SgIntakeService {
  private readonly logger = new Logger('sg-intake');

  constructor(
    private readonly ingest: IngestService,
    private readonly tripgate: TripgateService,
    private readonly diligence: DiligenceService,
    private readonly compliance: ComplianceService,
  ) {}

  /** HMAC-SHA256 校验（原文 = `${timestamp}.${rawBody}`）；未配置密钥 / 超窗 / 签名不符一律拒收。 */
  verifySignature(input: { rawBody: string; timestamp?: string; signature?: string }): void {
    const secret = process.env.ICAP_SG_INTAKE_SECRET;
    if (!secret) {
      throw new ServiceUnavailableException({ code: 'SG_INTAKE_SECRET_MISSING', message: '未配置 ICAP_SG_INTAKE_SECRET，境外回传一律拒收' });
    }
    const ts = Number(input.timestamp ?? '');
    if (!Number.isFinite(ts) || ts <= 0) {
      throw new ForbiddenException({ code: 'SG_TIMESTAMP_INVALID', message: '缺少或非法的时间戳，拒收' });
    }
    if (Math.abs(Date.now() - ts) > SIGNATURE_WINDOW_MS) {
      throw new ForbiddenException({ code: 'SG_SIGNATURE_EXPIRED', message: '签名超出有效窗（疑似重放），拒收' });
    }
    const expected = createHmac('sha256', secret).update(`${input.timestamp}.${input.rawBody}`).digest('hex');
    const got = Buffer.from((input.signature ?? '').trim(), 'utf8');
    const want = Buffer.from(expected, 'utf8');
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      throw new ForbiddenException({ code: 'SG_SIGNATURE_INVALID', message: '签名校验失败，拒收' });
    }
  }

  /** 硬拦：载荷身份字段必须全部为「代表公司」的登记字段；纯个人身份字段一律拒收。 */
  #assertCompanyOnly(payload: SgFerryPayload, rule: AgentReviewRule): void {
    if (!Array.isArray(payload.identities)) {
      throw new BadRequestException({ code: 'IDENTITIES_INVALID', message: 'identities 必须为数组' });
    }
    if (hasPersonalIdentity(payload, rule)) {
      throw new BadRequestException({ code: 'PERSONAL_IDENTITY_REJECTED', message: '载荷含纯个人身份字段，拒收' });
    }
    for (const i of payload.identities) {
      if (!i || !rule.companyFields.includes(i.field)) {
        throw new BadRequestException({ code: 'UNKNOWN_IDENTITY_FIELD', message: `身份字段 ${String(i?.field)} 未登记为代表公司的身份字段，拒收` });
      }
      if (typeof i.value !== 'string' || i.value.trim() === '') {
        throw new BadRequestException({ code: 'EMPTY_IDENTITY_VALUE', message: `身份字段 ${i.field} 值为空，拒收` });
      }
    }
  }

  /** A 境外询盘：落 inquiry_raw → 过三道关（accepted 自动分派 / review 转人工 / rejected 废单）。 */
  async intakeInquiry(p: SgFerryInquiryPayload): Promise<Record<string, unknown>> {
    const { rule } = await this.compliance.getAgentReviewRule();
    this.#assertCompanyOnly(p, rule);
    if (!isChannel(p.channel)) throw new BadRequestException(`未知渠道: ${String(p.channel)}`);
    const body = (p.body ?? '').trim();
    if (body === '') {
      throw new BadRequestException({ code: 'EMPTY_BODY', message: '询盘正文为空（剔除纯个人身份后必须仍有内容）' });
    }
    const companyName = identityValue(p.identities, 'companyName');
    if (!companyName) {
      throw new BadRequestException({ code: 'COMPANY_NAME_REQUIRED', message: '缺少公司名（代表公司的身份必须有）' });
    }

    const raw = await this.ingest.ingestRaw(
      {
        channel: p.channel,
        externalRef: p.externalRef ?? null,
        rawSubject: p.rawSubject ?? null,
        rawBody: body,
        lang: p.lang ?? null,
        receivedAt: p.receivedAt ?? null,
        fetchedAt: new Date().toISOString(),
        sourceId: p.sourceId ?? null,
        attachments: [],
      },
      p.sourceId ?? null,
    );
    if (raw.rawId == null) throw new BadRequestException({ code: 'RAW_INGEST_FAILED', message: '原始件入库失败' });

    const outcome = await this.tripgate.processRaw(raw.rawId, {
      identityHints: {
        companyName,
        domain: identityValue(p.identities, 'domain'),
        email: identityValue(p.identities, 'companyEmail'),
        phone: identityValue(p.identities, 'companyPhone'),
      },
    });

    await this.#audit('sg_intake_inquiry', 'allow', String(raw.rawId), {
      channel: p.channel,
      sourceId: p.sourceId ?? null,
      externalRef: p.externalRef ?? null,
      dedup: raw.dedup,
      disposition: outcome.disposition,
      inquiryId: outcome.inquiryId,
      agentModel: p.agentModel,
      agentConfidence: p.agentConfidence,
      traceId: p.traceId,
    });
    this.logger.log(
      JSON.stringify({ event: 'sg_intake_inquiry', rawId: raw.rawId, dedup: raw.dedup, disposition: outcome.disposition, inquiryId: outcome.inquiryId, traceId: p.traceId }),
    );
    return { dedup: raw.dedup, ...outcome };
  }

  /** B 境外背调：原始数据不落广州，只把公司级结论写入既有背调报告（报告落库保存）并重新定级。 */
  async intakeDiligence(p: SgFerryDiligencePayload): Promise<Record<string, unknown>> {
    const { rule } = await this.compliance.getAgentReviewRule();
    this.#assertCompanyOnly(p, rule);
    const companyName = (p.companyName ?? '').trim();
    if (companyName === '') {
      throw new BadRequestException({ code: 'COMPANY_NAME_REQUIRED', message: '缺少公司名（代表公司的身份必须有）' });
    }
    const reportId = parseReportRef(p.reportRef);
    if (reportId == null) {
      throw new BadRequestException({ code: 'REPORT_REF_INVALID', message: `reportRef 无法定位背调报告：${p.reportRef ?? '(空)'}` });
    }

    const channel = p.channel ?? 'sg';
    const evidence = toEvidence(p.findings, channel, new Date().toISOString());
    const result = await this.diligence.applySgEvidence(reportId, {
      evidence,
      company: {
        name: companyName,
        domain: p.domain ?? undefined,
        contactName: identityValue(p.identities, 'contactName') ?? undefined,
        publicProfileUrl: p.website ?? undefined,
      },
      sourceNote: `sg:${channel}`,
      traceId: p.traceId,
    });

    await this.#audit('sg_intake_diligence', 'allow', String(reportId), {
      channel,
      sourceId: p.sourceId ?? null,
      reportRef: p.reportRef ?? null,
      evidenceLayers: evidence.length,
      agentModel: p.agentModel,
      agentConfidence: p.agentConfidence,
      traceId: p.traceId,
    });
    this.logger.log(JSON.stringify({ event: 'sg_intake_diligence', reportId, light: result.light, redline: result.redline, traceId: p.traceId }));
    return { reportId, ...result };
  }

  async #audit(intent: string, authz: 'allow' | 'ask' | 'deny', outputRef: string, payload: Record<string, unknown>): Promise<void> {
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'agent',NULL,$3,'sg_intake',$4,$5,$6::jsonb)`,
      [ORG_ID, randomUUID(), intent, authz, outputRef, JSON.stringify(payload)],
    );
  }
}

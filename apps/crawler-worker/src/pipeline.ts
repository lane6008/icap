// 新加坡前置区处理流水线：采集件 → OSS 存原文 → Agent 审核 → 判定留痕 → 合格者落 RDS → 摆渡回广州。
//
// 纪律（用户定稿 2026-12-14）：
//  - A 询盘：必须是询盘 + 必须代表公司 + 去掉纯个人身份；**判断不了就整条舍弃**（fail-closed）。
//  - B 背调：剔除 PII 与「不能判定为非 PII 的个人信息」（字段级剔除），公司级信息落库并摆渡。
//  - 原文只留 SG OSS；摆渡只送审核合格的派生产物（代表公司的身份 + 已剔除正文 / 公司级结论）。
//  - 判定与放行全部由 @icap/domain 确定性完成；Agent 不可用一律按舍弃处理，绝不静默放行。
import { createHash, createHmac, randomUUID } from 'node:crypto';
import {
  EVIDENCE_LAYERS,
  decideAgentReview,
  hasPersonalIdentity,
  type AgentJudgement,
  type AgentReviewRule,
  type EvidenceLayer,
  type KeptIdentity,
  type SgFerryDiligencePayload,
  type SgFerryInquiryPayload,
} from '@icap/domain';
import type { AgentCandidate, AgentProvider } from './agent.js';
import type { ObjectStore, SgStore } from './store.js';

export interface RawFinding {
  layer: string;
  conclusion: string;
  source: string;
  observedAt: string;
}

export interface RawItem {
  scope: 'inquiry' | 'diligence';
  sourceId: number | null;
  channel: string;
  externalRef?: string | null;
  reportRef?: string | null;
  rawSubject?: string | null;
  rawBody: string;
  lang?: string | null;
  receivedAt?: string | null;
  companyName?: string | null;
  domain?: string | null;
  website?: string | null;
  candidates: AgentCandidate[];
  findings?: RawFinding[];
}

export interface PipelineDeps {
  provider: AgentProvider;
  store: SgStore;
  objects: ObjectStore;
  rule: AgentReviewRule;
  push: (path: string, payload: unknown) => Promise<void>;
}

export interface ProcessResult {
  accepted: boolean;
  reason: string | null;
  stagingId: number | null;
  pushed: boolean;
  traceId: string;
}

const EMPTY_JUDGEMENT = (model: string, promptVersion: string): AgentJudgement => ({
  isProductInquiry: false,
  isProductInquiryConfidence: 0,
  representsCompany: false,
  representsCompanyConfidence: 0,
  identities: [],
  redactedBody: '',
  redactionConfidence: 0,
  residualPersonal: 0,
  model,
  promptVersion,
});

function pickIdentity(kept: KeptIdentity[], field: string): string | null {
  return kept.find((k) => k.field === field)?.value ?? null;
}

function validFindings(findings: RawFinding[] | undefined): { layer: EvidenceLayer; conclusion: string; source: string; observedAt: string }[] {
  const out: { layer: EvidenceLayer; conclusion: string; source: string; observedAt: string }[] = [];
  for (const f of findings ?? []) {
    if (!f || !(EVIDENCE_LAYERS as readonly string[]).includes(f.layer)) continue;
    const conclusion = (f.conclusion ?? '').trim();
    if (conclusion === '') continue;
    out.push({ layer: f.layer as EvidenceLayer, conclusion, source: (f.source ?? 'sg_agent').trim() || 'sg_agent', observedAt: f.observedAt });
  }
  return out;
}

/** 处理一条采集件：审核 → 留痕 → 落库 → 摆渡。 */
export async function processItem(item: RawItem, deps: PipelineDeps): Promise<ProcessResult> {
  const traceId = randomUUID();
  const inputHash = createHash('sha256')
    .update(`${item.rawSubject ?? ''}\n${item.rawBody ?? ''}`)
    .digest('hex');

  // 1) 原文进 SG OSS（永不出 SG）
  const ossKey = `sg-raw/${item.scope}/${traceId}.json`;
  await deps.objects.put(ossKey, JSON.stringify(item));

  // 2) Agent 信号（不可用 → fail-closed 舍弃）
  let judgement: AgentJudgement;
  let agentError: string | null = null;
  try {
    judgement = await deps.provider.judge(
      {
        scope: item.scope,
        rawSubject: item.rawSubject ?? null,
        rawBody: item.rawBody ?? '',
        candidates: item.candidates ?? [],
        companyName: item.companyName ?? null,
        domain: item.domain ?? null,
        website: item.website ?? null,
      },
      deps.rule,
    );
  } catch (e) {
    agentError = (e as Error).message;
    judgement = EMPTY_JUDGEMENT(deps.provider.name, deps.provider.promptVersion);
  }

  // 3) 确定性判定（含 fail-closed）
  const decision = decideAgentReview(item.scope, judgement, deps.rule);
  if (agentError) decision.discardReason = `Agent 不可用（${agentError}），按 fail-closed 舍弃`;

  // 4) 判定留痕（逐条，含舍弃理由）
  await deps.store.insertReviewLog(item.scope, inputHash, decision, traceId);
  if (!decision.accepted) return { accepted: false, reason: decision.discardReason, stagingId: null, pushed: false, traceId };

  // 5) 合格者落 RDS
  const companyName = pickIdentity(decision.kept, 'companyName') ?? '';
  const findings = validFindings(item.findings);
  const stagingId = await deps.store.insertStaging({
    scope: item.scope,
    sourceId: item.sourceId,
    channel: item.channel,
    externalRef: item.externalRef ?? null,
    reportRef: item.reportRef ?? null,
    companyName,
    domain: pickIdentity(decision.kept, 'domain') ?? item.domain ?? null,
    website: pickIdentity(decision.kept, 'website') ?? item.website ?? null,
    identities: decision.kept,
    body: item.scope === 'inquiry' ? decision.body : decision.body || null,
    findings,
    ossKey,
    agentConfidence: decision.confidence,
    agentModel: decision.model,
    agentPromptVersion: decision.promptVersion,
    traceId,
  });

  // 6) 摆渡回广州（只送派生产物；含纯个人身份字段一律拒发）
  const payload: SgFerryInquiryPayload | SgFerryDiligencePayload =
    item.scope === 'inquiry'
      ? {
          kind: 'inquiry',
          sourceId: item.sourceId,
          channel: item.channel,
          externalRef: item.externalRef ?? null,
          rawSubject: item.rawSubject ?? null,
          body: decision.body,
          lang: item.lang ?? null,
          receivedAt: item.receivedAt ?? null,
          identities: decision.kept,
          agentConfidence: decision.confidence,
          agentModel: decision.model,
          agentPromptVersion: decision.promptVersion,
          traceId,
        }
      : {
          kind: 'diligence',
          sourceId: item.sourceId,
          channel: item.channel,
          reportRef: item.reportRef ?? null,
          companyName,
          domain: pickIdentity(decision.kept, 'domain') ?? item.domain ?? null,
          website: pickIdentity(decision.kept, 'website') ?? item.website ?? null,
          identities: decision.kept,
          findings,
          agentConfidence: decision.confidence,
          agentModel: decision.model,
          agentPromptVersion: decision.promptVersion,
          traceId,
        };

  if (hasPersonalIdentity(payload, deps.rule)) {
    await deps.store.markFerry(stagingId, 'failed', '载荷含纯个人身份字段，拒发');
    return { accepted: false, reason: '载荷含纯个人身份字段，拒发', stagingId, pushed: false, traceId };
  }

  try {
    await deps.push(item.scope === 'inquiry' ? '/sg-intake/inquiry' : '/sg-intake/diligence', payload);
    await deps.store.markFerry(stagingId, 'pushed');
    return { accepted: true, reason: null, stagingId, pushed: true, traceId };
  } catch (e) {
    const msg = (e as Error).message;
    await deps.store.markFerry(stagingId, 'failed', msg);
    return { accepted: true, reason: `已落库，摆渡失败：${msg}`, stagingId, pushed: false, traceId };
  }
}

/** 摆渡推送器：HMAC-SHA256 签名（时间戳 + 原文），广州侧用同一密钥校验。 */
export function createHmacPusher(apiBase: string, secret: string): (path: string, payload: unknown) => Promise<void> {
  return async (path: string, payload: unknown): Promise<void> => {
    const raw = JSON.stringify(payload);
    const ts = String(Date.now());
    const sig = createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
    const res = await fetch(`${apiBase}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sg-timestamp': ts, 'x-sg-signature': sig },
      body: raw,
    });
    if (!res.ok) throw new Error(`push ${path} → ${res.status}`);
  };
}

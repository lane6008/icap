// 新加坡前置区落库：原始对象进 OSS（原文永不出 SG）+ 审核合格记录进 RDS + 判定留痕。
//
// 纪律：
//  - 原始对象（含未剔除内容）只写 SG OSS，oss_key 记在落库行上；摆渡只送审核合格的派生产物。
//  - 判定留痕（agent_review_log）逐条写：保留/舍弃理由、被剔除字段、模型与提示版本、置信度；不存原文（仅存输入哈希）。
//  - 连接使用 icap_app 并按连接设置 app.org_id（RLS 生效），与广州侧口径一致。
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import type { AgentReviewDecision, AgentReviewRule, AgentReviewScope, KeptIdentity } from '@icap/domain';
import { validateAgentReviewRule } from '@icap/domain';

export interface ObjectStore {
  put(key: string, body: string): Promise<string>;
}

/** 本地目录版对象存储（联调/单机形态；真实形态换 OSS SDK，键名口径不变）。 */
export class LocalDirObjectStore implements ObjectStore {
  constructor(private readonly root: string) {}

  async put(key: string, body: string): Promise<string> {
    const full = path.join(this.root, key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body, 'utf8');
    return key;
  }
}

export function createSgPool(): pg.Pool {
  const cs = process.env.ICAP_SG_DATABASE_URL ?? process.env.ICAP_DATABASE_URL;
  if (!cs) throw new Error('缺少 ICAP_SG_DATABASE_URL / ICAP_DATABASE_URL');
  return new pg.Pool({ connectionString: cs, max: 5 });
}

export interface StagingInput {
  scope: AgentReviewScope;
  sourceId: number | null;
  channel: string;
  externalRef: string | null;
  reportRef: string | null;
  companyName: string;
  domain: string | null;
  website: string | null;
  identities: KeptIdentity[];
  body: string | null;
  findings: { layer: string; conclusion: string; source: string; observedAt: string }[];
  ossKey: string;
  agentConfidence: number;
  agentModel: string;
  agentPromptVersion: string;
  traceId: string;
}

export class SgStore {
  constructor(
    private readonly pool: pg.Pool,
    private readonly orgId: number,
  ) {}

  /** 取连接并设置 app.org_id（RLS），用完释放。 */
  async #withClient<T>(fn: (q: (sql: string, params?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('SELECT set_config($1, $2, false)', ['app.org_id', String(this.orgId)]);
      return await fn((sql, params) => client.query(sql, params));
    } finally {
      client.release();
    }
  }

  /** 审核合格记录落库（幂等：同渠道+external_ref / 同渠道+report_ref 不重复）。 */
  async insertStaging(x: StagingInput): Promise<number> {
    return this.#withClient(async (q) => {
      const find = async (): Promise<number | null> => {
        const sql =
          x.scope === 'inquiry'
            ? `SELECT id FROM sg_review_staging WHERE org_id=$1 AND scope='inquiry' AND channel=$2 AND external_ref=$3 LIMIT 1`
            : `SELECT id FROM sg_review_staging WHERE org_id=$1 AND scope='diligence' AND channel=$2 AND report_ref=$3 LIMIT 1`;
        const key = x.scope === 'inquiry' ? x.externalRef : x.reportRef;
        if (!key) return null;
        const r = await q(sql, [this.orgId, x.channel, key]);
        return r.rows[0] ? Number(r.rows[0].id) : null;
      };
      const existing = await find();
      if (existing !== null) return existing;
      try {
        const ins = await q(
          `INSERT INTO sg_review_staging
             (org_id, scope, source_id, channel, external_ref, report_ref, company_name, domain, website,
              identities, body, findings, oss_key, agent_confidence, agent_model, agent_prompt_version, trace_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12::jsonb,$13,$14,$15,$16,$17)
           RETURNING id`,
          [
            this.orgId,
            x.scope,
            x.sourceId,
            x.channel,
            x.externalRef,
            x.reportRef,
            x.companyName,
            x.domain,
            x.website,
            JSON.stringify(x.identities),
            x.body,
            JSON.stringify(x.findings),
            x.ossKey,
            x.agentConfidence,
            x.agentModel,
            x.agentPromptVersion,
            x.traceId,
          ],
        );
        return Number(ins.rows[0].id);
      } catch (e) {
        // 并发下唯一索引冲突 → 回读既有行（幂等，不产生第二条事实）
        if ((e as { code?: string }).code === '23505') {
          const again = await find();
          if (again !== null) return again;
        }
        throw e;
      }
    });
  }

  /** 判定留痕（仅追加）。 */
  async insertReviewLog(scope: AgentReviewScope, inputHash: string, decision: AgentReviewDecision, traceId: string): Promise<void> {
    await this.#withClient(async (q) => {
      await q(
        `INSERT INTO agent_review_log
           (org_id, scope, input_hash, accepted, discard_reason, reasons, kept, dropped, model, prompt_version, confidence, trace_id)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11,$12)`,
        [
          this.orgId,
          scope,
          inputHash,
          decision.accepted,
          decision.discardReason,
          JSON.stringify(decision.reasons),
          JSON.stringify(decision.kept),
          JSON.stringify(decision.dropped),
          decision.model,
          decision.promptVersion,
          decision.confidence,
          traceId,
        ],
      );
    });
  }

  async markFerry(id: number, status: 'pushed' | 'failed', error?: string): Promise<void> {
    await this.#withClient(async (q) => {
      await q(`UPDATE sg_review_staging SET ferry_status=$3, ferry_error=$4 WHERE org_id=$1 AND id=$2`, [this.orgId, id, status, error ?? null]);
    });
  }

  /** 读取 M6 生效的境外 Agent 审核规则（缺失回落 domain 默认；合规强制项由 domain 校验把关）。 */
  async loadAgentReviewRule(): Promise<AgentReviewRule> {
    return this.#withClient(async (q) => {
      const r = await q(`SELECT config FROM compliance_rule WHERE org_id=$1 AND code='sg_agent_review' AND active=true LIMIT 1`, [this.orgId]);
      const cfg = (r.rows[0]?.config ?? null) as Partial<AgentReviewRule> | null;
      return validateAgentReviewRule(cfg).resolved;
    });
  }
}

// 跨境合规门禁 + 规则上线（WP-17 / M6-01/03、PRD 第七章、PIPL/GDPR/新加坡 PDPA）。
// 门禁：compliance_gate 存三要素（PIA/出境路径/法定路径三选一）；未齐备则真实客户数据禁用跨境（ferry 串联强制）。
// 规则上线：compliance_rule 存 M6-01 采集过滤 + M6-03 分渠道背调方案（jsonb + active 生效），domain 校验回落、合规强制项不可关。
// 出境字段最小化清单：直接暴露 domain EXPORTABLE_FIELDS（白名单），PII 一律拒出境；清单入审计由 ferry.enqueue 保证。
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  DEFAULT_CHANNEL_DILIGENCE,
  DEFAULT_COLLECTION_FILTER,
  EXPORTABLE_FIELDS,
  LAWFUL_BASES,
  evaluateCrossBorderGate,
  isLawfulBasis,
  validateCollectionFilterRule,
  validateDiligenceRules,
  type ChannelDiligenceRule,
  type CollectionFilterRule,
  type CrossBorderGateResult,
  type LawfulBasis,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

interface GateRow {
  pia_approved: boolean;
  export_path_confirmed: boolean;
  lawful_basis: string | null;
  review_doc_ref: string | null;
}

@Injectable()
export class ComplianceService {
  private readonly logger = new Logger('compliance');

  /** 读取跨境门禁状态（三要素）→ domain 判定放行/回落。 */
  async gateStatus(): Promise<CrossBorderGateResult & { reviewDocRef: string | null }> {
    const { rows } = await appPool.query(
      `SELECT pia_approved, export_path_confirmed, lawful_basis, review_doc_ref FROM compliance_gate WHERE org_id=$1 LIMIT 1`,
      [ORG_ID],
    );
    const r = (rows[0] as GateRow | undefined) ?? { pia_approved: false, export_path_confirmed: false, lawful_basis: null, review_doc_ref: null };
    const gate = evaluateCrossBorderGate({
      piaApproved: Boolean(r.pia_approved),
      exportPathConfirmed: Boolean(r.export_path_confirmed),
      lawfulBasis: (r.lawful_basis as LawfulBasis | null) ?? null,
    });
    return { ...gate, reviewDocRef: r.review_doc_ref };
  }

  /** 联签/回写门禁三要素（compliance:manage，仅 system_admin/gm/owner）。每次变更入审计。 */
  async recordAttestation(
    actorUserId: number,
    input: { piaApproved: boolean; exportPathConfirmed: boolean; lawfulBasis: string | null; reviewDocRef?: string; note?: string },
  ): Promise<CrossBorderGateResult & { reviewDocRef: string | null }> {
    const basis = input.lawfulBasis ?? null;
    if (input.exportPathConfirmed && !isLawfulBasis(basis)) {
      throw new BadRequestException({ code: 'LAWFUL_BASIS_REQUIRED', message: '确认出境路径必须指定合法法定路径（三选一）' });
    }
    if (basis !== null && !isLawfulBasis(basis)) {
      throw new BadRequestException({ code: 'LAWFUL_BASIS_INVALID', message: `法定路径非法：${basis}` });
    }
    await appPool.query(
      `UPDATE compliance_gate
          SET pia_approved=$2, export_path_confirmed=$3, lawful_basis=$4, review_doc_ref=COALESCE($5, review_doc_ref),
              note=COALESCE($6, note), updated_by=$7, updated_at=now()
        WHERE org_id=$1`,
      [ORG_ID, input.piaApproved, input.exportPathConfirmed, basis, input.reviewDocRef ?? null, input.note ?? null, actorUserId],
    );
    const gate = await this.gateStatus();
    await this.#audit(actorUserId, 'compliance_gate_attest', gate.allowed ? 'ask' : 'allow', `allowed=${gate.allowed};mode=${gate.mode};basis=${basis ?? '-'}`);
    this.logger.log(JSON.stringify({ event: 'compliance_gate_attest', actorUserId, allowed: gate.allowed, mode: gate.mode, reasons: gate.reasons }));
    return gate;
  }

  /** 门禁关闭时对真实数据出境的拒绝（供 ferry 串联；此处亦暴露给上层显式检查）。 */
  async assertRealDataExportAllowed(): Promise<void> {
    const gate = await this.gateStatus();
    if (!gate.allowed) {
      throw new BadRequestException({ code: 'CROSSBORDER_GATE_CLOSED', message: `真实客户数据跨境链路未启用：${gate.reasons.join('；')}` });
    }
  }

  /** 读取已上线规则（M6-01/03）。缺失回落 domain 默认。 */
  async getRules(): Promise<{ collectionFilter: CollectionFilterRule; collectionActive: boolean; diligence: Record<string, ChannelDiligenceRule>; diligenceActive: boolean }> {
    const { rows } = await appPool.query(`SELECT code, config, active FROM compliance_rule WHERE org_id=$1`, [ORG_ID]);
    const byCode = new Map<string, { config: unknown; active: boolean }>();
    for (const r of rows) byCode.set(String(r.code), { config: r.config, active: Boolean(r.active) });
    const cf = byCode.get('collection_filter');
    const dc = byCode.get('diligence_channel');
    return {
      collectionFilter: (cf?.config as CollectionFilterRule | undefined) ?? DEFAULT_COLLECTION_FILTER,
      collectionActive: cf?.active ?? true,
      diligence: (dc?.config as Record<string, ChannelDiligenceRule> | undefined) ?? DEFAULT_CHANNEL_DILIGENCE,
      diligenceActive: dc?.active ?? true,
    };
  }

  /** 上线采集过滤规则（M6-01）：domain 校验并回落（合规强制项不可关），版本 +1，入审计。 */
  async saveCollectionRules(actorUserId: number, config: Partial<CollectionFilterRule>): Promise<{ resolved: CollectionFilterRule; warnings: string[] }> {
    const v = validateCollectionFilterRule(config);
    await appPool.query(
      `INSERT INTO compliance_rule (org_id, code, config, active, version, updated_by)
       VALUES ($1,'collection_filter',$2,true,1,$3)
       ON CONFLICT (org_id, code)
       DO UPDATE SET config=$2, active=true, version=compliance_rule.version+1, updated_by=$3, updated_at=now()`,
      [ORG_ID, JSON.stringify(v.resolved), actorUserId],
    );
    await this.#audit(actorUserId, 'compliance_rule_collection', 'allow', `ok=${v.ok};warnings=${v.warnings.length}`);
    this.logger.log(JSON.stringify({ event: 'compliance_rule_collection', actorUserId, ok: v.ok, warnings: v.warnings }));
    return { resolved: v.resolved, warnings: v.warnings };
  }

  /** 上线分渠道背调规则（M6-03）：domain 校验（空表/非法回落告警，不静默降级为不查），版本 +1，入审计。 */
  async saveDiligenceRules(
    actorUserId: number,
    rules: Record<string, { plan?: string; dataSources?: string[]; redlineList?: string }>,
  ): Promise<{ warnings: string[] }> {
    const v = validateDiligenceRules(rules);
    if (!v.ok && (!rules || Object.keys(rules).length === 0)) {
      // 空表不落库（保留默认上线方案），仅返回告警——不静默清空既有生效规则。
      await this.#audit(actorUserId, 'compliance_rule_diligence', 'deny', 'empty_rejected');
      return { warnings: v.warnings };
    }
    await appPool.query(
      `INSERT INTO compliance_rule (org_id, code, config, active, version, updated_by)
       VALUES ($1,'diligence_channel',$2,true,1,$3)
       ON CONFLICT (org_id, code)
       DO UPDATE SET config=$2, active=true, version=compliance_rule.version+1, updated_by=$3, updated_at=now()`,
      [ORG_ID, JSON.stringify(rules), actorUserId],
    );
    await this.#audit(actorUserId, 'compliance_rule_diligence', v.ok ? 'allow' : 'ask', `ok=${v.ok};warnings=${v.warnings.length}`);
    this.logger.log(JSON.stringify({ event: 'compliance_rule_diligence', actorUserId, ok: v.ok, warnings: v.warnings }));
    return { warnings: v.warnings };
  }

  /** 出境字段最小化清单（白名单）；PII 一律拒出境（复用 domain EXPORTABLE_FIELDS，清单入审计由 ferry 保证）。 */
  exportManifest(): { exportableFields: readonly string[]; lawfulBases: readonly string[] } {
    return { exportableFields: EXPORTABLE_FIELDS, lawfulBases: LAWFUL_BASES };
  }

  async #audit(actorId: number, intent: string, authz: 'allow' | 'ask' | 'deny', outputRef: string): Promise<void> {
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref)
       VALUES ($1,$2,'user',$3,'compliance',$4,$5,$6)`,
      [ORG_ID, randomUUID(), actorId, intent, authz, outputRef],
    );
  }
}

// 跨境合规门禁 + 规则上线（WP-17 / M6-01、PRD 第七章、PIPL/GDPR/新加坡 PDPA）。
// 门禁：compliance_gate 存三要素（PIA/出境路径/法定路径三选一）；未齐备则真实客户数据禁用跨境（ferry 串联强制）。
// 规则上线：compliance_rule 存 M6-01 采集过滤 + M6-04 判定门槛（jsonb + active 生效），domain 校验回落、合规强制项不可关。
//（M6-04 分渠道背调方案已下线：背调方案/数据源/红线清单改由 M3 发起背调表单逐单选择，见 diligence.service.ts run()）
// 出境字段最小化清单：直接暴露 domain EXPORTABLE_FIELDS（白名单），PII 一律拒出境；清单入审计由 ferry.enqueue 保证。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { FeishuService } from '../feishu/feishu.service.js';
import { randomUUID } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import {
  DEFAULT_COLLECTION_FILTER,
  DEFAULT_DILIGENCE_VERDICT,
  EXPORTABLE_FIELDS,
  EXPORTABLE_FIELD_LABEL,
  IDENTITY_FIELD_LABEL,
  LAWFUL_BASES,
  LAWFUL_BASIS_LABEL,
  UNCERTAIN_POLICY_LABEL,
  evaluateCrossBorderGate,
  isLawfulBasis,
  validateAgentReviewRule,
  validateCollectionFilterRule,
  validateDiligenceVerdictRule,
  type AgentReviewRule,
  type CollectionFilterRule,
  type CrossBorderGateResult,
  type DiligenceVerdictRule,
  type LawfulBasis,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

interface GateRow {
  pia_approved: boolean;
  export_path_confirmed: boolean;
  lawful_basis: string | null;
  review_doc_ref: string | null;
}

interface GateRowFull extends GateRow {
  note: string | null;
  updated_by: string | number | null;
  updated_at: Date | string | null;
}

@Injectable()
export class ComplianceService {
  private readonly logger = new Logger('compliance');

  constructor(@Optional() private readonly feishu?: FeishuService) {}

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

  /**
   * 门禁三要素逐行列表（页面用）：每行给出 要素 / 要求 / 当前值（中文）/ 是否满足 / 门禁结论。
   * 门禁为单组织一条记录，故每行都带齐三要素当前值，供行内「联签回写」预填（不必手填）。
   */
  async gateItems(): Promise<Array<Record<string, unknown>>> {
    const { rows } = await appPool.query(
      `SELECT pia_approved, export_path_confirmed, lawful_basis, review_doc_ref, note, updated_by, updated_at
         FROM compliance_gate WHERE org_id=$1 LIMIT 1`,
      [ORG_ID],
    );
    const r = (rows[0] as GateRowFull | undefined) ?? {
      pia_approved: false,
      export_path_confirmed: false,
      lawful_basis: null,
      review_doc_ref: null,
      note: null,
      updated_by: null,
      updated_at: null,
    };
    const basis = isLawfulBasis(r.lawful_basis) ? r.lawful_basis : null;
    const gate = evaluateCrossBorderGate({
      piaApproved: Boolean(r.pia_approved),
      exportPathConfirmed: Boolean(r.export_path_confirmed),
      lawfulBasis: basis,
    });
    // 行内联签预填用：三行同源（门禁只有一条记录）。
    const common = {
      pia_approved: Boolean(r.pia_approved),
      export_path_confirmed: Boolean(r.export_path_confirmed),
      lawful_basis: basis,
      review_doc_ref: r.review_doc_ref,
      note: r.note,
      updated_by: r.updated_by,
      updated_at: r.updated_at,
      gate_mode: gate.mode,
    };
    return [
      {
        id: 'pia',
        item: '个人信息保护评估（PIA）',
        requirement: '评估报告已出具并签署',
        current_value: r.pia_approved ? '已签署' : '未签署',
        satisfied: Boolean(r.pia_approved),
        ...common,
      },
      {
        id: 'export_path',
        item: '出境法定路径确认',
        requirement: '已确认数据出境路径',
        current_value: r.export_path_confirmed ? '已确认' : '未确认',
        satisfied: Boolean(r.export_path_confirmed),
        ...common,
      },
      {
        id: 'lawful_basis',
        item: '合法出境路径（三选一）',
        requirement: '安全评估 / 标准合同备案 / 个人信息保护认证',
        current_value: basis ? LAWFUL_BASIS_LABEL[basis] : '未指定',
        satisfied: basis !== null,
        ...common,
      },
    ];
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
    // PIA 联签门禁：已部分签署但未齐备放行 → 飞书提醒剩余联签人（M6-10 联签人 + 治理层 gm/owner）
    if (this.feishu && !gate.allowed && (input.piaApproved || input.exportPathConfirmed || basis !== null)) {
      const exclude = [actorUserId];
      const cs = await this.feishu.findCountersignRecipients('pia.joint_sign', { excludeUserIds: exclude });
      const roleIds = await this.feishu.findUsersByRoles(['gm', 'owner'], { excludeUserIds: exclude });
      await this.feishu.notifyApprovalBatch([...cs, ...roleIds.map((userId) => ({ userId }))], {
        title: 'PIA 联签提醒：跨境合规门禁联签尚未齐备',
        body: `当前联签进度：PIA 审批${input.piaApproved ? '已签署' : '未签署'}、出境路径${input.exportPathConfirmed ? '已确认' : '未确认'}、法定路径${basis !== null ? '已指定' : '未指定'}；跨境合规门禁仍未放行，请相关会签/联签人及时补齐。`,
        link: '/app/M9/compliance',
      });
    }
    return gate;
  }

  /** 门禁关闭时对真实数据出境的拒绝（供 ferry 串联；此处亦暴露给上层显式检查）。 */
  async assertRealDataExportAllowed(): Promise<void> {
    const gate = await this.gateStatus();
    if (!gate.allowed) {
      throw new BadRequestException({ code: 'CROSSBORDER_GATE_CLOSED', message: `真实客户数据跨境链路未启用：${gate.reasons.join('；')}` });
    }
  }

  /** 读取已上线规则（M6-01 采集过滤）。缺失回落 domain 默认。（M6-04 分渠道背调方案已下线，改由 M3 发起背调表单逐单选择）*/
  async getRules(): Promise<{ collectionFilter: CollectionFilterRule; collectionActive: boolean }> {
    const { rows } = await appPool.query(`SELECT code, config, active FROM compliance_rule WHERE org_id=$1`, [ORG_ID]);
    const byCode = new Map<string, { config: unknown; active: boolean }>();
    for (const r of rows) byCode.set(String(r.code), { config: r.config, active: Boolean(r.active) });
    const cf = byCode.get('collection_filter');
    return {
      collectionFilter: (cf?.config as CollectionFilterRule | undefined) ?? DEFAULT_COLLECTION_FILTER,
      collectionActive: cf?.active ?? true,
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

  /** 当前生效的背调判定规则（供背调执行链路读取；逐项回落领域默认）。 */
  async diligenceVerdictRule(): Promise<DiligenceVerdictRule> {
    const { rows } = await appPool.query(
      `SELECT config FROM compliance_rule WHERE org_id=$1 AND code='diligence_verdict' LIMIT 1`,
      [ORG_ID],
    );
    return validateDiligenceVerdictRule(rows[0]?.config).rule;
  }

  /** 判定规则页面回显（GET /compliance/rules/diligence-verdict）：生效值 + 默认值 + 是否仍为默认。 */
  async getDiligenceVerdict(): Promise<{
    rule: DiligenceVerdictRule;
    defaults: DiligenceVerdictRule;
    is_default: boolean;
    active: boolean;
    version: number;
    updated_at: string | null;
    warnings: string[];
  }> {
    const { rows } = await appPool.query(
      `SELECT config, active, version, updated_at FROM compliance_rule WHERE org_id=$1 AND code='diligence_verdict' LIMIT 1`,
      [ORG_ID],
    );
    const row = rows[0] as { config: unknown; active: boolean; version: number; updated_at: Date | string } | undefined;
    const { rule, warnings } = validateDiligenceVerdictRule(row?.config);
    const configured = row != null && row.config != null && Object.keys(row.config as object).length > 0;
    return {
      rule,
      defaults: DEFAULT_DILIGENCE_VERDICT,
      is_default: JSON.stringify(rule) === JSON.stringify(DEFAULT_DILIGENCE_VERDICT),
      active: row?.active ?? true,
      version: Number(row?.version ?? 0),
      updated_at: row?.updated_at ? new Date(row.updated_at as string).toISOString() : null,
      // 未落库（全回落领域默认）时不报「越界/非法」：那些项用户根本没填过
      warnings: configured ? warnings : [],
    };
  }

  /** 上线判定规则（POST /compliance/rules/diligence-verdict）：逐项回落 + 告警原样回传，版本 +1，入审计。 */
  async saveDiligenceVerdict(
    actorUserId: number,
    body: Partial<DiligenceVerdictRule> | null | undefined,
  ): Promise<{ rule: DiligenceVerdictRule; warnings: string[] }> {
    const { rule, warnings } = validateDiligenceVerdictRule(body);
    await appPool.query(
      `INSERT INTO compliance_rule (org_id, code, config, active, version, updated_by)
       VALUES ($1,'diligence_verdict',$2::jsonb,true,1,$3)
       ON CONFLICT (org_id, code)
       DO UPDATE SET config=$2::jsonb, active=true, version=compliance_rule.version+1, updated_by=$3, updated_at=now()`,
      [ORG_ID, JSON.stringify(rule), actorUserId],
    );
    await this.#audit(actorUserId, 'compliance_rule_diligence_verdict', 'allow', `warnings=${warnings.length}`);
    this.logger.log(JSON.stringify({ event: 'compliance_rule_diligence_verdict', actorUserId, rule, warnings }));
    return { rule, warnings };
  }

  // —— 境外 Agent 审核规则（M6：sg_agent_review）：可维护默认，修改须审核 + 会签后生效 ——

  /** 读取境外 Agent 审核规则；缺失回落 domain 默认，合规强制项由 domain 校验强制（不可被配置关闭）。 */
  async getAgentReviewRule(): Promise<{ rule: AgentReviewRule; active: boolean; version: number; warnings: string[] }> {
    const { rows } = await appPool.query(
      `SELECT config, active, version FROM compliance_rule WHERE org_id=$1 AND code='sg_agent_review' LIMIT 1`,
      [ORG_ID],
    );
    const row = rows[0] as { config: Partial<AgentReviewRule> | null; active: boolean; version: number } | undefined;
    const v = validateAgentReviewRule(row?.config ?? null);
    return { rule: v.resolved, active: row?.active ?? true, version: Number(row?.version ?? 0), warnings: v.warnings };
  }

  /**
   * 当前生效的境外 Agent 审核规则逐项列表（页面用）：规则项 / 当前值（中文）/ 是否可调。
   * 合规强制项一律标为不可调（domain 校验会强制置真/回落，不可被配置关闭）。
   */
  async agentRuleItems(): Promise<Array<Record<string, unknown>>> {
    const { rule, active, version, warnings } = await this.getAgentReviewRule();
    const zh = (list: readonly string[]): string => list.map((f) => IDENTITY_FIELD_LABEL[f] ?? f).join('、');
    const rows: Array<Record<string, unknown>> = [
      { id: 'requireProductInquiry', item: '必须确为产品询盘', current_value: '强制开启', adjustable: false },
      { id: 'requireCompany', item: '必须代表公司', current_value: '强制开启', adjustable: false },
      { id: 'dropPersonalIdentity', item: '剔除纯个人身份', current_value: '强制开启', adjustable: false },
      { id: 'redactFreeText', item: '自由文本先剔除纯个人身份', current_value: '强制开启', adjustable: false },
      { id: 'uncertainPolicyInquiry', item: '询盘：身份判不了的处置', current_value: UNCERTAIN_POLICY_LABEL[rule.uncertainPolicyInquiry], adjustable: false },
      { id: 'uncertainPolicyDiligence', item: '背调：身份判不了的处置', current_value: UNCERTAIN_POLICY_LABEL[rule.uncertainPolicyDiligence], adjustable: false },
      { id: 'minConfidence', item: '判定置信度下限', current_value: rule.minConfidence.toFixed(2), adjustable: true },
      { id: 'minRedactionConfidence', item: '正文剔除置信度下限', current_value: rule.minRedactionConfidence.toFixed(2), adjustable: true },
      { id: 'freeEmailDomains', item: '免费邮箱域（判为个人 / 不确定）', current_value: `${rule.freeEmailDomains.length} 个：${rule.freeEmailDomains.join('、')}`, adjustable: true },
      { id: 'companyFields', item: '代表公司的身份字段（保留）', current_value: zh(rule.companyFields), adjustable: true },
      { id: 'personalFields', item: '纯个人身份字段（一律剔除）', current_value: zh(rule.personalFields), adjustable: true },
      { id: 'active', item: '规则是否生效', current_value: active ? '生效中' : '未生效', adjustable: false },
      { id: 'version', item: '当前版本号', current_value: String(version), adjustable: false },
    ];
    if (warnings.length > 0) {
      rows.push({ id: 'warnings', item: '校验告警', current_value: warnings.join('；'), adjustable: false });
    }
    return rows;
  }

  /** 提交规则变更申请（**不立即生效**：须审核 + 会签）。落库为 domain 校验后的口径（强制项已抬升）。 */
  async proposeAgentRuleChange(
    actorUserId: number,
    config: Partial<AgentReviewRule>,
    reason: string,
  ): Promise<{ id: number; status: string; warnings: string[] }> {
    const why = (reason ?? '').trim();
    if (why === '') throw new BadRequestException('变更申请必须附理由（留痕）');
    const v = validateAgentReviewRule(config);
    const { rows } = await appPool.query(
      `INSERT INTO rule_change_request (org_id, rule_code, proposed_config, reason, status, requested_by)
       VALUES ($1,'sg_agent_review',$2::jsonb,$3,'pending_review',$4) RETURNING id, status`,
      [ORG_ID, JSON.stringify(v.resolved), why, actorUserId],
    );
    const id = Number(rows[0].id);
    await this.#audit(actorUserId, 'sg_agent_rule_propose', 'ask', `id=${id};warnings=${v.warnings.length}`);
    this.logger.log(JSON.stringify({ event: 'sg_agent_rule_propose', id, actorUserId, warnings: v.warnings }));
    if (this.feishu) {
      const excl = [actorUserId];
      const capIds = await this.feishu.findUsersByCapability('rule:approve', { excludeUserIds: excl });
      const delegIds = await this.feishu.findDelegateeUserIds('sg_rule.change', { excludeUserIds: excl });
      await this.feishu.notifyApprovalBatch([...new Set([...capIds, ...delegIds])].map((userId) => ({ userId })), {
        title: '境外规则审核提醒：您有新的规则变更待审核',
        body: `境外审核规则变更申请 #${id} 已提交（须「审核 + 会签」三方分离后方可生效），变更理由：${why}，请及时审核。`,
        link: '/app/M6/agent-rule',
        traceId: `aq_sgr_${id}`,
      });
    }
    return { id, status: String(rows[0].status), warnings: v.warnings };
  }

  /** 审核（**不得自审**）：通过 → 待会签；驳回 → rejected（不生效）。 */
  async reviewRuleChange(actorUserId: number, id: number, approve: boolean, note?: string): Promise<{ id: number; status: string }> {
    // 仅限合规规则（sg_agent_review）的申请；风控闸门阈值变更走 M6-08 自己的审批流，不在本流程内。
    const { rows } = await appPool.query(`SELECT id, status, requested_by FROM rule_change_request WHERE org_id=$1 AND id=$2 AND rule_code='sg_agent_review'`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`规则变更申请 ${id} 不存在`);
    const cur = rows[0] as { id: number; status: string; requested_by: number };
    if (cur.status !== 'pending_review') {
      throw new ConflictException({ code: 'RULE_CHANGE_STATE', message: `当前状态 ${cur.status} 不可审核` });
    }
    if (Number(cur.requested_by) === actorUserId) {
      throw new ConflictException({ code: 'SELF_REVIEW_FORBIDDEN', message: '审核人不得为申请人（禁止自审）' });
    }
    const next = approve ? 'pending_countersign' : 'rejected';
    await appPool.query(
      `UPDATE rule_change_request SET status=$3, reviewed_by=$4, reviewed_at=now(), review_note=$5, updated_at=now()
        WHERE org_id=$1 AND id=$2`,
      [ORG_ID, id, next, actorUserId, note ?? null],
    );
    await this.#audit(actorUserId, 'sg_agent_rule_review', approve ? 'ask' : 'deny', `id=${id};status=${next}`);
    this.logger.log(JSON.stringify({ event: 'sg_agent_rule_review', id, actorUserId, status: next }));
    // 审核通过进入待会签 → 飞书提醒会签人（三方分离：排除申请人与审核人；含 M6-10/M9-11 会签人与规则审批权限人）
    if (approve && this.feishu) {
      const excl = [actorUserId, Number(cur.requested_by)];
      const capIds = await this.feishu.findUsersByCapability('rule:approve', { excludeUserIds: excl });
      const cs = await this.feishu.findCountersignRecipients('sg_rule.countersign', { excludeUserIds: excl });
      const delegIds = await this.feishu.findDelegateeUserIds('sg_rule.countersign', { excludeUserIds: excl });
      await this.feishu.notifyApprovalBatch(
        [...capIds.map((userId) => ({ userId })), ...cs, ...delegIds.map((userId) => ({ userId }))],
        {
          title: '会签提醒：境外审核规则变更已通过审核，待您会签',
          body: `境外审核规则变更申请 #${id} 已审核通过，进入待会签环节（会签人不得为申请人或审核人），会签通过后即生效。请及时处理。`,
          link: '/app/M6/agent-rule',
          traceId: `aq_sgcs_${id}`,
        },
      );
    }
    return { id, status: next };
  }

  /**
   * 会签（**不得与审核人/申请人同人**）：通过即写回 compliance_rule 生效（版本 +1）。
   * 未完成「审核 + 会签」的变更一律不生效；生效口径仍经 domain 校验（强制项不可关）。
   */
  async countersignRuleChange(
    actorUserId: number,
    id: number,
    note?: string,
  ): Promise<{ id: number; status: string; version: number; warnings: string[] }> {
    const { rows } = await appPool.query(
      `SELECT id, status, requested_by, reviewed_by, proposed_config FROM rule_change_request WHERE org_id=$1 AND id=$2 AND rule_code='sg_agent_review'`,
      [ORG_ID, id],
    );
    if (rows.length === 0) throw new NotFoundException(`规则变更申请 ${id} 不存在`);
    const cur = rows[0] as { id: number; status: string; requested_by: number; reviewed_by: number | null; proposed_config: Partial<AgentReviewRule> | null };
    if (cur.status !== 'pending_countersign') {
      throw new ConflictException({ code: 'RULE_CHANGE_STATE', message: `当前状态 ${cur.status} 不可会签` });
    }
    if (cur.reviewed_by == null) {
      throw new ConflictException({ code: 'REVIEW_REQUIRED', message: '未经审核的变更不得会签' });
    }
    if (Number(cur.reviewed_by) === actorUserId) {
      throw new ConflictException({ code: 'SAME_REVIEWER_FORBIDDEN', message: '会签人不得与审核人同一人' });
    }
    if (Number(cur.requested_by) === actorUserId) {
      throw new ConflictException({ code: 'REQUESTER_COUNTERSIGN_FORBIDDEN', message: '会签人不得为申请人（申请/审核/会签三方分离）' });
    }
    const v = validateAgentReviewRule(cur.proposed_config);
    const version = await tx(async (q) => {
      const applied = await q(
        `INSERT INTO compliance_rule (org_id, code, config, active, version, updated_by)
         VALUES ($1,'sg_agent_review',$2::jsonb,true,1,$3)
         ON CONFLICT (org_id, code)
         DO UPDATE SET config=$2::jsonb, active=true, version=compliance_rule.version+1, updated_by=$3, updated_at=now()
         RETURNING version`,
        [ORG_ID, JSON.stringify(v.resolved), actorUserId],
      );
      const ver = Number(applied.rows[0].version);
      await q(
        `UPDATE rule_change_request
            SET status='approved', countersigned_by=$3, countersigned_at=now(), countersign_note=$4, applied_version=$5, updated_at=now()
          WHERE org_id=$1 AND id=$2`,
        [ORG_ID, id, actorUserId, note ?? null, ver],
      );
      return ver;
    });
    await this.#audit(actorUserId, 'sg_agent_rule_countersign', 'allow', `id=${id};version=${version}`);
    this.logger.log(JSON.stringify({ event: 'sg_agent_rule_countersign', id, actorUserId, version, warnings: v.warnings }));
    return { id, status: 'approved', version, warnings: v.warnings };
  }

  /** 规则变更申请列表（可按状态过滤；含审核/会签留痕）。仅合规规则，不含风控闸门阈值变更。 */
  async listRuleChanges(status?: string, limit = 50): Promise<Array<Record<string, unknown>>> {
    const { rows } = await appPool.query(
      `SELECT id, rule_code, proposed_config, reason, status, requested_by, requested_at,
              reviewed_by, reviewed_at, review_note, countersigned_by, countersigned_at, countersign_note, applied_version
         FROM rule_change_request
        WHERE org_id=$1 AND rule_code='sg_agent_review' AND ($2::text IS NULL OR status=$2)
        ORDER BY created_at DESC LIMIT $3`,
      [ORG_ID, status ?? null, Math.min(Number.isFinite(limit) ? limit : 50, 200)],
    );
    // 页面展示口径：规则名与变更内容一律中文（不直出规则码 / 字段码 / 配置 JSON）。
    return rows.map((r) => {
      const v = validateAgentReviewRule((r.proposed_config ?? {}) as Partial<AgentReviewRule>);
      const cfg = v.resolved;
      return {
        id: Number(r.id),
        rule_label: '境外 Agent 审核规则',
        change_summary: `判定置信下限 ${cfg.minConfidence.toFixed(2)}；正文剔除置信下限 ${cfg.minRedactionConfidence.toFixed(2)}；免费邮箱域 ${cfg.freeEmailDomains.length} 个；公司身份字段 ${cfg.companyFields.length} 个；纯个人身份字段 ${cfg.personalFields.length} 个`,
        reason: r.reason,
        status: r.status,
        requested_by: r.requested_by,
        requested_at: r.requested_at,
        reviewed_by: r.reviewed_by,
        reviewed_at: r.reviewed_at,
        review_note: r.review_note,
        countersigned_by: r.countersigned_by,
        countersigned_at: r.countersigned_at,
        countersign_note: r.countersign_note,
        applied_version: r.applied_version,
        warnings: v.warnings,
      };
    });
  }

  /** 出境字段最小化清单（白名单）；PII 一律拒出境（复用 domain EXPORTABLE_FIELDS，清单入审计由 ferry 保证）。 */
  exportManifest(): { exportableFields: readonly string[]; lawfulBases: readonly string[] } {
    return { exportableFields: EXPORTABLE_FIELDS, lawfulBases: LAWFUL_BASES };
  }

  /** 出境字段最小化清单逐行列表（页面用）：字段中文名 / 是否可出境 / 说明；不直出字段码。 */
  exportManifestRows(): Array<Record<string, unknown>> {
    return EXPORTABLE_FIELDS.map((f) => ({
      id: f,
      field: f,
      field_label: EXPORTABLE_FIELD_LABEL[f] ?? f,
      exportable: true,
      note: '公开企业信息，允许出境；纯个人身份信息一律拒出境、留在广州',
    }));
  }

  async #audit(actorId: number, intent: string, authz: 'allow' | 'ask' | 'deny', outputRef: string): Promise<void> {
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref)
       VALUES ($1,$2,'user',$3,'compliance',$4,$5,$6)`,
      [ORG_ID, randomUUID(), actorId, intent, authz, outputRef],
    );
  }
}

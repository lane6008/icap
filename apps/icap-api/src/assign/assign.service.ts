// 智能分派 + 公私海服务（WP-06 / M6-04、M6-05、M2-01 归属）。
// ownership 为归属唯一权威源（可写）；变更同事务发 outbox_event 并同步 inquiry.owner_person_id 投影。
// 撞单全局查重前置拦截；A 级优先资深、规则定向/轮询/负载/AI 兜底；无可用入公海。
// 保护期（自然日）/超时回收（自然小时，D4③）；回收前 24h 提醒；离职交接。
// 注：投影直写目前与 ownership 同事务由 icap_app 完成；WP-07 引入 trg_inquiry_projection_guard + icap_ownership_sync 角色后，
//     投影写改由该专用角色经 outbox relay 消费（本包已发出 ownership.changed 事件供其对账重放）。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool, ownershipPool, tx } from '@icap/db';
import {
  assignInquiry,
  detectCollision,
  computeProtectionEnd,
  evaluateRecycle,
  DEFAULT_CLAIM_CAP,
  type AssignCandidate,
  type AssignSignals,
  type DirectedRule,
  type AssignResult,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const SUPERVISOR_ROLES = new Set(['sales_supervisor', 'sales_manager', 'marketing_manager', 'ops_supervisor', 'gm', 'owner']);

export interface AssignDecision {
  inquiryId: number;
  customerId: number | null;
  result: AssignResult;
  protectionEnd: Date | null;
  traceId: string;
}

@Injectable()
export class AssignService {
  private readonly logger = new Logger('assign');

  /** 载入候选池（assign_profile + 当前私海负载）。 */
  async loadCandidates(): Promise<AssignCandidate[]> {
    const { rows } = await appPool.query(
      `SELECT p.person_id, p.region, p.product_lines, p.languages, p.seniority, p.load_cap, p.group_tags, p.enabled,
              COALESCE(l.n, 0)::int AS current_load
         FROM assign_profile p
         LEFT JOIN (
           SELECT owner_person_id, count(*)::int n FROM ownership
            WHERE org_id=$1 AND entity_type='customer' AND sea='private' AND deleted_at IS NULL
            GROUP BY owner_person_id
         ) l ON l.owner_person_id = p.person_id
        WHERE p.org_id=$1 AND p.deleted_at IS NULL`,
      [ORG_ID],
    );
    return rows.map((r) => ({
      personId: Number(r.person_id),
      region: r.region,
      productLines: Array.isArray(r.product_lines) ? r.product_lines : [],
      languages: Array.isArray(r.languages) ? r.languages : [],
      seniority: Number(r.seniority),
      loadCap: Number(r.load_cap) || DEFAULT_CLAIM_CAP,
      groupTags: Array.isArray(r.group_tags) ? r.group_tags : [],
      enabled: Boolean(r.enabled),
      currentLoad: Number(r.current_load),
    }));
  }

  async loadRules(): Promise<DirectedRule[]> {
    const { rows } = await appPool.query(
      `SELECT rule_type, match_key, target_person_id, group_tag, priority FROM assign_rule
        WHERE org_id=$1 AND enabled AND deleted_at IS NULL ORDER BY priority`,
      [ORG_ID],
    );
    return rows.map((r) => ({
      ruleType: r.rule_type,
      matchKey: r.match_key,
      targetPersonId: r.target_person_id != null ? Number(r.target_person_id) : null,
      groupTag: r.group_tag,
      priority: Number(r.priority),
    }));
  }

  /** 分派一条有效询盘（自动入库后调用，或运营手动触发）。 */
  async assignInquiryFor(inquiryId: number): Promise<AssignDecision> {
    const { rows } = await appPool.query(
      `SELECT i.id, i.customer_id, i.channel, i.level, i.elements, c.region, c.country, r.lang
         FROM inquiry i
         LEFT JOIN customer c ON c.id = i.customer_id AND c.deleted_at IS NULL
         LEFT JOIN inquiry_raw r ON r.id = i.raw_id
        WHERE i.org_id=$1 AND i.id=$2 AND i.deleted_at IS NULL`,
      [ORG_ID, inquiryId],
    );
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    const level = (inq.level ?? 'C') as AssignSignals['level'];
    const signals: AssignSignals = {
      level,
      region: inq.region ?? inq.country ?? null,
      productLine: inq.elements?.product ?? null,
      language: inq.lang ?? null,
      channel: inq.channel,
    };
    const [candidates, rules] = await Promise.all([this.loadCandidates(), this.loadRules()]);
    const result = assignInquiry(signals, { candidates, rules });

    // 撞单前置：命中客户已有他人私海活跃归属且分派目标不同 → 409（除非入公海）
    const entityId = inq.customer_id ?? inq.id;
    const entityType = inq.customer_id ? 'customer' : 'inquiry';
    if (result.personId != null && inq.customer_id) {
      const cur = await this.currentOwnership(entityType, entityId);
      const decision = detectCollision({
        existingOwnerPersonId: cur?.owner_person_id ?? null,
        existingSea: (cur?.sea ?? 'public') as 'private' | 'public',
        requesterPersonId: result.personId,
        isSupervisor: false,
      });
      if (!decision.allowed) throw new ConflictException({ code: 'COLLISION', message: decision.message, conflictOwnerPersonId: decision.conflictOwnerPersonId });
    }

    const protectionEnd = result.sea === 'private' ? computeProtectionEnd(new Date(), 'newAssign') : null;
    await this.commitOwnership(entityType, entityId, inq.customer_id, inquiryId, result, protectionEnd, 'assign', null);
    const traceId = randomUUID();
    this.logger.log(JSON.stringify({ event: 'assign_done', inquiryId, customerId: inq.customer_id, sea: result.sea, owner: result.personId, method: result.method, score: result.matchScore, traceId }));
    return { inquiryId, customerId: inq.customer_id, result, protectionEnd, traceId };
  }

  /**
   * 认领公海（sales_rep）：仅公海/无归属可领；受负载上限约束。
   * @param personId    认领人的 person 编号（写入归属权威源；调用方须先把 icap_user.id 换算过来）
   * @param actorUserId 执行认领的 icap_user.id，用于台账「分派人」回显
   */
  async claim(inquiryId: number, personId: number, roles: string[], actorUserId: number | null = null): Promise<AssignDecision> {
    const { rows } = await appPool.query(`SELECT id, customer_id, level FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    const entityType = inq.customer_id ? 'customer' : 'inquiry';
    const entityId = inq.customer_id ?? inq.id;
    const cur = await this.currentOwnership(entityType, entityId);
    const decision = detectCollision({
      existingOwnerPersonId: cur?.owner_person_id ?? null,
      existingSea: (cur?.sea ?? 'public') as 'private' | 'public',
      requesterPersonId: personId,
      isSupervisor: SUPERVISOR_ROLES.has(roles.find((r) => SUPERVISOR_ROLES.has(r)) ?? ''),
    });
    if (!decision.allowed) throw new ConflictException({ code: 'COLLISION', message: decision.message, conflictOwnerPersonId: decision.conflictOwnerPersonId });
    // 负载上限
    const load = await this.personLoad(personId);
    const cap = await this.personCap(personId);
    if (load >= cap) throw new ConflictException({ code: 'CLAIM_CAP', message: `已达私海认领上限 ${cap}，不可继续认领` });

    const result: AssignResult = { sea: 'private', personId, method: 'rule', matchScore: 1, reasons: [`主动认领（${decision.action}）`] };
    const protectionEnd = computeProtectionEnd(new Date(), 'newAssign');
    await this.commitOwnership(entityType, entityId, inq.customer_id, inquiryId, result, protectionEnd, 'claim', actorUserId);
    return { inquiryId, customerId: inq.customer_id, result, protectionEnd, traceId: randomUUID() };
  }

  /** 主管改派（需 ownership:manage，越他人私海亦放行但留痕）。 */
  async reassign(inquiryId: number, toPersonId: number, actorUserId: number | null = null): Promise<AssignDecision> {
    const { rows } = await appPool.query(`SELECT id, customer_id, level, channel FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    if (toPersonId <= 0) throw new BadRequestException('非法目标归属人');
    const entityType = inq.customer_id ? 'customer' : 'inquiry';
    const entityId = inq.customer_id ?? inq.id;
    const result: AssignResult = { sea: 'private', personId: toPersonId, method: 'rule', matchScore: 1, reasons: ['主管改派'] };
    const protectionEnd = computeProtectionEnd(new Date(), 'newAssign');
    await this.commitOwnership(entityType, entityId, inq.customer_id, inquiryId, result, protectionEnd, 'manual', actorUserId);
    return { inquiryId, customerId: inq.customer_id, result, protectionEnd, traceId: randomUUID() };
  }

  /** 释放回公海。 */
  async releaseToPublic(inquiryId: number, actorUserId: number | null = null): Promise<void> {
    const { rows } = await appPool.query(`SELECT id, customer_id FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    const result: AssignResult = { sea: 'public', personId: null, method: 'public_fallback', matchScore: 0, reasons: ['手动释放回公海'] };
    await this.commitOwnership(inq.customer_id ? 'customer' : 'inquiry', inq.customer_id ?? inq.id, inq.customer_id, inquiryId, result, null, 'manual', actorUserId);
  }

  /** 定时回收扫描（自然日保护期到期 / 认领 48h 未首触）。返回处理计数。 */
  async runRecycleSweep(now = new Date()): Promise<{ recycled: number; reminded: number }> {
    const { rows } = await appPool.query(
      `SELECT o.id, o.entity_type, o.entity_id, o.owner_person_id, o.sea, o.protection_end, o.protection_start, o.recycled_at,
              (SELECT max(fe.created_at) FROM funnel_event fe JOIN inquiry i ON i.id = fe.inquiry_id
                WHERE i.customer_id = o.entity_id AND fe.event_type <> 'ingest' AND i.deleted_at IS NULL) AS last_touch
         FROM ownership o
        WHERE o.org_id=$1 AND o.sea='private' AND o.owner_person_id IS NOT NULL AND o.deleted_at IS NULL AND o.entity_type='customer'`,
      [ORG_ID],
    );
    let recycled = 0;
    let reminded = 0;
    for (const o of rows) {
      const verdict = evaluateRecycle({
        sea: 'private',
        ownerPersonId: Number(o.owner_person_id),
        protectionEnd: o.protection_end ? new Date(o.protection_end) : null,
        claimedAt: o.protection_start ? new Date(o.protection_start) : null,
        firstTouchAt: o.last_touch ? new Date(o.last_touch) : null,
        now,
      });
      if (verdict.action === 'recycle') {
        await this.commitOwnership('customer', Number(o.entity_id), Number(o.entity_id), null, { sea: 'public', personId: null, method: 'public_fallback', matchScore: 0, reasons: [verdict.reason ?? '回收'] }, null, 'recycle', null, true);
        recycled++;
      } else if (verdict.action === 'remind') {
        reminded++;
      }
    }
    if (recycled || reminded) this.logger.log(JSON.stringify({ event: 'recycle_sweep', recycled, reminded }));
    return { recycled, reminded };
  }

  /** icap_user.id → person.id（认领人本人即归属人）；账号未关联人员主数据时返回 null。 */
  async personIdOf(userId: number): Promise<number | null> {
    const { rows } = await appPool.query(`SELECT person_id FROM icap_user WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, userId]);
    return rows[0]?.person_id != null ? Number(rows[0].person_id) : null;
  }

  // ---- 内部：归属权威源写入 + outbox + 投影同步（单事务）----
  private async currentOwnership(entityType: string, entityId: number): Promise<{ owner_person_id: number | null; sea: string } | null> {
    const { rows } = await appPool.query(
      `SELECT owner_person_id, sea FROM ownership WHERE org_id=$1 AND entity_type=$2 AND entity_id=$3 AND deleted_at IS NULL`,
      [ORG_ID, entityType, entityId],
    );
    return rows[0] ?? null;
  }

  private async personLoad(personId: number): Promise<number> {
    const { rows } = await appPool.query(`SELECT count(*)::int n FROM ownership WHERE org_id=$1 AND entity_type='customer' AND sea='private' AND owner_person_id=$2 AND deleted_at IS NULL`, [ORG_ID, personId]);
    return Number(rows[0].n);
  }

  private async personCap(personId: number): Promise<number> {
    const { rows } = await appPool.query(`SELECT load_cap FROM assign_profile WHERE org_id=$1 AND person_id=$2 AND deleted_at IS NULL`, [ORG_ID, personId]);
    return rows[0] ? Number(rows[0].load_cap) : DEFAULT_CLAIM_CAP;
  }

  /** 归属权威源 + outbox 单事务（icap_app）；投影回写另经 icap_ownership_sync 角色（写保护双层）。
   *  actorUserId=NULL 表示本次归属由智能体/系统作业产生（自动分派、超时回收、移交继承）。*/
  private async commitOwnership(
    entityType: 'customer' | 'inquiry',
    entityId: number,
    customerId: number | null,
    inquiryId: number | null,
    result: AssignResult,
    protectionEnd: Date | null,
    ownerSource: 'assign' | 'claim' | 'manual' | 'recycle' | 'inherited',
    actorUserId: number | null,
    recycled = false,
  ): Promise<void> {
    const now = new Date();
    const owner = result.personId;
    const sea = result.sea;
    await tx(async (q) => {
      const own = await q(
        `INSERT INTO ownership (org_id, entity_type, entity_id, owner_person_id, sea, owner_source, actor_user_id, protection_start, protection_end, recycled_at, note, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now(),now())
         ON CONFLICT (org_id, entity_type, entity_id) WHERE deleted_at IS NULL
         DO UPDATE SET owner_person_id=EXCLUDED.owner_person_id, sea=EXCLUDED.sea, owner_source=EXCLUDED.owner_source,
                       actor_user_id=EXCLUDED.actor_user_id,
                       protection_start=EXCLUDED.protection_start, protection_end=EXCLUDED.protection_end,
                       recycled_at=EXCLUDED.recycled_at, note=EXCLUDED.note, updated_at=now()
         RETURNING id`,
        [ORG_ID, entityType, entityId, owner, sea, ownerSource, actorUserId, sea === 'private' ? now : null, protectionEnd, recycled ? now : null, result.reasons.join('; ')],
      );
      const ownershipId = Number(own.rows[0].id);
      const dedupKey = `ownership:${entityType}:${entityId}:${now.getTime()}`;
      await q(
        `INSERT INTO outbox_event (org_id, topic, payload, dedup_key, status, created_at)
         VALUES ($1,'ownership.changed',$2::jsonb,$3,'pending',now())`,
        [ORG_ID, JSON.stringify({ ownershipId, entityType, entityId, customerId, ownerPersonId: owner, sea, reason: result.reasons.join('; '), at: now.toISOString() }), dedupKey],
      );
    });
    // 投影同步（WP-07 写保护）：经 icap_ownership_sync 专用角色回写 inquiry.owner_person_id，客户级联 + 单询盘。
    await tx(async (q) => {
      if (customerId) {
        await q(`UPDATE inquiry SET owner_person_id=$2, updated_at=now() WHERE org_id=$1 AND customer_id=$3 AND deleted_at IS NULL`, [ORG_ID, owner, customerId]);
      }
      if (inquiryId) {
        await q(`UPDATE inquiry SET owner_person_id=$2, updated_at=now() WHERE org_id=$1 AND id=$3 AND deleted_at IS NULL`, [ORG_ID, owner, inquiryId]);
      }
    }, ownershipPool, 'ownership_sync');
  }

  /** 公海列表（供捡漏/管理）。 */
  async listPublic(limit = 50): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT i.id, i.channel, i.level, i.customer_id, i.sla_due_at, i.created_at
         FROM inquiry i
         LEFT JOIN ownership o ON o.org_id=i.org_id AND o.entity_type='customer' AND o.entity_id=i.customer_id AND o.deleted_at IS NULL
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active'
          AND (i.customer_id IS NULL OR o.sea='public' OR o.owner_person_id IS NULL)
        ORDER BY i.created_at DESC LIMIT $2`,
      [ORG_ID, Math.min(limit, 200)],
    );
    return rows;
  }
}

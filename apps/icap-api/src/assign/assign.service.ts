// 智能分派 + 公私海服务（WP-06 / M6-05 分派与公私海规则、M2-01 归属）。
// ownership 为归属唯一权威源（可写）；变更同事务发 outbox_event 并同步 inquiry.owner_person_id 投影。
// 撞单全局查重前置拦截；A 级优先资深、规则定向/轮询/负载/AI 兜底；无可用入公海。
// 保护期（自然日）/超时回收（自然小时，D4③）；回收前 24h 提醒；离职交接。
// 注：投影直写目前与 ownership 同事务由 icap_app 完成；WP-07 引入 trg_inquiry_projection_guard + icap_ownership_sync 角色后，
//     投影写改由该专用角色经 outbox relay 消费（本包已发出 ownership.changed 事件供其对账重放）。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool, ownershipPool, tx } from '@icap/db';
import {
  assignInquiry,
  detectCollision,
  computeProtectionEnd,
  evaluateRecycle,
  DEFAULT_ASSIGN_RULE,
  type AssignCandidate,
  type AssignRule,
  type AssignSignals,
  type DirectedRule,
  type AssignResult,
} from '@icap/domain';
import { AssignRuleService } from '../rules/assign.service.js';
import { ApprovalRegistryService } from '../approval/approval-registry.service.js';
import { FeishuService } from '../feishu/feishu.service.js';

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

  constructor(
    @Optional() private readonly assignRules?: AssignRuleService,
    /** M6-09 审批台账（唯一定义入口）：「公海回收确认」闸门启用状态从这里读。 */
    @Optional() private readonly registry?: ApprovalRegistryService,
    @Optional() private readonly feishu?: FeishuService,
  ) {}

  /** 当前生效的分派与公私海规则（M6-05 合并页可配；未注入/未配置回落领域默认）。 */
  async #rule(): Promise<AssignRule> {
    return (await this.assignRules?.rules()) ?? DEFAULT_ASSIGN_RULE;
  }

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
    const rule = await this.#rule();
    return rows.map((r) => ({
      personId: Number(r.person_id),
      region: r.region,
      productLines: Array.isArray(r.product_lines) ? r.product_lines : [],
      languages: Array.isArray(r.languages) ? r.languages : [],
      seniority: Number(r.seniority),
      loadCap: Number(r.load_cap) || rule.defaultClaimCap,
      groupTags: Array.isArray(r.group_tags) ? r.group_tags : [],
      enabled: Boolean(r.enabled),
      currentLoad: Number(r.current_load),
    }));
  }

  async loadRules(): Promise<DirectedRule[]> {
    const { rows } = await appPool.query(
      `SELECT rule_type, match_key, target_person_id, group_tag, min_seniority, priority FROM assign_rule
        WHERE org_id=$1 AND enabled AND deleted_at IS NULL ORDER BY priority`,
      [ORG_ID],
    );
    return rows.map((r) => ({
      ruleType: r.rule_type,
      matchKey: r.match_key,
      targetPersonId: r.target_person_id != null ? Number(r.target_person_id) : null,
      groupTag: r.group_tag,
      // 资深组别门槛（M6-05-03）：NULL=不限，命中后候选池再按 seniority >= 本值过滤
      minSeniority: r.min_seniority != null ? Number(r.min_seniority) : null,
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

    const protectionEnd = result.sea === 'private' ? computeProtectionEnd(new Date(), 'newAssign', await this.#rule()) : null;
    await this.commitOwnership(entityType, entityId, inq.customer_id, inquiryId, result, protectionEnd, 'assign', null);
    const traceId = randomUUID();
    this.logger.log(JSON.stringify({ event: 'assign_done', inquiryId, customerId: inq.customer_id, sea: result.sea, owner: result.personId, method: result.method, score: result.matchScore, traceId }));
    return { inquiryId, customerId: inq.customer_id, result, protectionEnd, traceId };
  }

  /**
   * Agent 自动补分派（分派主链路的补漏）：
   * 扫描「有效且尚无任何归属记录」的询盘，逐条按销售业务画像（区域 / 产品线 / 语言 / 资深级 / 当前负载）自动匹配。
   * 已有归属记录的一律不碰（含已分派、已入公海、已释放、已认领）；单条失败只记日志，不阻断整轮。
   * AI 未能落到人的（公海兜底 / 无归属记录）由 M2 行操作「手动分派」人工兜底，见 manualAssign。
   */
  async autoAssignSweep(limit = 50): Promise<{ scanned: number; assigned: number; publicSea: number; failed: number }> {
    const { rows } = await appPool.query(
      `SELECT i.id
         FROM inquiry i
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active' AND i.owner_person_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM ownership o
             WHERE o.org_id=i.org_id AND o.deleted_at IS NULL
               AND ((i.customer_id IS NOT NULL AND o.entity_type='customer' AND o.entity_id=i.customer_id)
                 OR (i.customer_id IS NULL     AND o.entity_type='inquiry'  AND o.entity_id=i.id))
          )
        ORDER BY i.created_at LIMIT $2`,
      [ORG_ID, Math.min(limit, 200)],
    );
    let assigned = 0;
    let publicSea = 0;
    let failed = 0;
    for (const r of rows) {
      const id = Number(r.id);
      try {
        const d = await this.assignInquiryFor(id);
        if (d.result.sea === 'private' && d.result.personId != null) assigned += 1;
        else publicSea += 1;
      } catch (e) {
        failed += 1;
        this.logger.warn(JSON.stringify({ event: 'auto_assign_sweep_failed', inquiryId: id, reason: (e as Error).message }));
      }
    }
    return { scanned: rows.length, assigned, publicSea, failed };
  }

  /**
   * 手动分派（M2 兜底）：只在 AI 自动分派未落到人时可用
   * （无可用候选人入公海 / 撞单待仲裁 / 分派异常导致尚无归属记录）。
   * 人工指定归属销售；已分派线索一律拒绝（不夺单，改派走 ownership:manage 的主管改派）。
   */
  async manualAssign(inquiryId: number, toPersonId: number, reason: string, actorUserId: number | null): Promise<AssignDecision> {
    const { rows } = await appPool.query(
      `SELECT id, customer_id, status, owner_person_id FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ORG_ID, inquiryId],
    );
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    if (inq.status !== 'active') throw new BadRequestException('仅有效询盘可分派');
    if (inq.owner_person_id != null) {
      throw new ConflictException({
        code: 'ALREADY_ASSIGNED',
        message: '该询盘已分派；手动分派只用于 AI 未能自动分派的线索，改派请走主管改派',
      });
    }
    if (!Number.isInteger(toPersonId) || toPersonId <= 0) throw new BadRequestException('非法目标归属人');
    const text = String(reason ?? '').trim();
    if (!text) throw new BadRequestException('手动分派必须填写说明（留痕）');
    const { rows: ps } = await appPool.query(`SELECT id FROM person WHERE id=$1 AND status=1`, [toPersonId]);
    if (ps.length === 0) throw new BadRequestException(`人员 ${toPersonId} 不存在或已离职`);

    // 撞单前置：客户已有他人私海活跃归属 → 拒绝（手动分派不是改派，不得夺单）
    const entityType = inq.customer_id ? 'customer' : 'inquiry';
    const entityId = inq.customer_id ?? inq.id;
    const cur = await this.currentOwnership(entityType, entityId);
    const decision = detectCollision({
      existingOwnerPersonId: cur?.owner_person_id ?? null,
      existingSea: (cur?.sea ?? 'public') as 'private' | 'public',
      requesterPersonId: toPersonId,
      isSupervisor: false,
    });
    if (!decision.allowed) {
      throw new ConflictException({ code: 'COLLISION', message: decision.message, conflictOwnerPersonId: decision.conflictOwnerPersonId });
    }

    const result: AssignResult = { sea: 'private', personId: toPersonId, method: 'rule', matchScore: 1, reasons: [`手动分派：${text}`] };
    const protectionEnd = computeProtectionEnd(new Date(), 'newAssign', await this.#rule());
    await this.commitOwnership(entityType, entityId, inq.customer_id, inquiryId, result, protectionEnd, 'manual', actorUserId);
    const traceId = randomUUID();
    this.logger.log(JSON.stringify({ event: 'manual_assign_done', inquiryId, toPersonId, actorUserId, traceId }));
    return { inquiryId, customerId: inq.customer_id, result, protectionEnd, traceId };
  }

  /** 手动分派候选（销售业务画像 + 当前私海负载），供 M2 手动分派弹窗选人。 */
  async listCandidates(): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT p.person_id, COALESCE(per.real_name, '人员 ' || p.person_id) AS real_name,
              COALESCE(per.dept_id, 0)::int AS dept_id, COALESCE(d.name, '未分配部门') AS dept_name,
              p.region, p.product_lines, p.languages, p.seniority, p.load_cap, p.enabled,
              COALESCE(l.n, 0)::int AS current_load
         FROM assign_profile p
         LEFT JOIN person per ON per.id = p.person_id AND per.status = 1
         LEFT JOIN department d ON d.id = per.dept_id
         LEFT JOIN (
           SELECT owner_person_id, count(*)::int n FROM ownership
            WHERE org_id=$1 AND entity_type='customer' AND sea='private' AND deleted_at IS NULL
            GROUP BY owner_person_id
         ) l ON l.owner_person_id = p.person_id
        WHERE p.org_id=$1 AND p.deleted_at IS NULL
        ORDER BY p.enabled DESC, COALESCE(l.n, 0) ASC, p.person_id`,
      [ORG_ID],
    );
    return rows;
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
    const protectionEnd = computeProtectionEnd(new Date(), 'newAssign', await this.#rule());
    await this.commitOwnership(entityType, entityId, inq.customer_id, inquiryId, result, protectionEnd, 'claim', actorUserId);
    return { inquiryId, customerId: inq.customer_id, result, protectionEnd, traceId: randomUUID() };
  }

  /** 主管指派归属人（需 ownership:manage，越他人私海亦放行但留痕）；
   *  同一端点服务 M3-02 两个行内入口：公海行「分派」与私海行「改派」，
   *  留痕文案按当前归属海别区分（公海 → 主管分派 / 私海 → 主管改派）。 */
  async reassign(inquiryId: number, toPersonId: number, actorUserId: number | null = null): Promise<AssignDecision> {
    const { rows } = await appPool.query(`SELECT id, customer_id, level, channel FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    if (toPersonId <= 0) throw new BadRequestException('非法目标归属人');
    const entityType = inq.customer_id ? 'customer' : 'inquiry';
    const entityId = inq.customer_id ?? inq.id;
    const cur = await this.currentOwnership(entityType, entityId);
    const wasPrivate = cur?.sea === 'private' && cur?.owner_person_id != null;
    const result: AssignResult = {
      sea: 'private',
      personId: toPersonId,
      method: 'rule',
      matchScore: 1,
      reasons: [wasPrivate ? '主管改派' : '主管分派'],
    };
    const protectionEnd = computeProtectionEnd(new Date(), 'newAssign', await this.#rule());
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

  /** 退单前置校验：线索须存在、已派单且为有效询盘（先校验再改，避免阶段不可退时归属已被释放）。 */
  async assertReturnable(inquiryId: number): Promise<void> {
    const { rows } = await appPool.query(`SELECT id, owner_person_id, status FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    if (inq.owner_person_id == null) throw new BadRequestException('该线索尚未派单，无需退单');
    if (inq.status !== 'active') throw new BadRequestException('仅有效询盘可退单');
  }

  /** 退单：释放归属回公海（理由写入归属备注与 outbox）；阶段回 S3 线索分派由 FunnelService 完成。 */
  async returnToPublic(inquiryId: number, reason: string, actorUserId: number | null = null): Promise<void> {
    const { rows } = await appPool.query(`SELECT id, customer_id FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    const result: AssignResult = { sea: 'public', personId: null, method: 'public_fallback', matchScore: 0, reasons: [`退单：${reason}`] };
    await this.commitOwnership(inq.customer_id ? 'customer' : 'inquiry', inq.customer_id ?? inq.id, inq.customer_id, inquiryId, result, null, 'manual', actorUserId);
  }

  /**
   * 定时回收扫描（自然日保护期到期 / 认领 48h 未首触）。返回处理计数。
   * M6-09 台账（sea.recycle_confirm）唯一定义入口：
   *  · 启用（enforce）——确认前不释放：只落 / 刷新 recycle_confirm 待办，等人工会收或确认回收；
   *  · 停用（skip）——跳过确认环节直接释放回公海，并出告警留痕（registry_gate_skipped）。
   */
  async runRecycleSweep(now = new Date()): Promise<{ recycled: number; reminded: number; pendingConfirm: number }> {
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
    let pendingConfirm = 0;
    const rule = await this.#rule();
    const gate = this.registry ? await this.registry.actionFor('sea.recycle_confirm') : 'enforce';
    for (const o of rows) {
      const verdict = evaluateRecycle({
        sea: 'private',
        ownerPersonId: Number(o.owner_person_id),
        protectionEnd: o.protection_end ? new Date(o.protection_end) : null,
        claimedAt: o.protection_start ? new Date(o.protection_start) : null,
        firstTouchAt: o.last_touch ? new Date(o.last_touch) : null,
        now,
        claimFirstTouchHours: rule.claimFirstTouchHours,
        recycleReminderHours: rule.recycleReminderHours,
      });
      if (verdict.action === 'recycle') {
        if (gate === 'enforce') {
          await this.#enqueueRecycleConfirm(Number(o.entity_id), verdict.reason ?? '超时待回收');
          pendingConfirm++;
          continue;
        }
        this.logger.warn(JSON.stringify({ event: 'registry_gate_skipped', enforcerKey: 'sea.recycle_confirm', customerId: Number(o.entity_id), note: '台账已停用「公海回收确认」，本次直接释放回公海（告警留痕）' }));
        await this.commitOwnership('customer', Number(o.entity_id), Number(o.entity_id), null, { sea: 'public', personId: null, method: 'public_fallback', matchScore: 0, reasons: [verdict.reason ?? '回收'] }, null, 'recycle', null, true);
        recycled++;
      } else if (verdict.action === 'remind') {
        reminded++;
      }
    }
    if (recycled || reminded || pendingConfirm) this.logger.log(JSON.stringify({ event: 'recycle_sweep', recycled, reminded, pendingConfirm, gate }));
    return { recycled, reminded, pendingConfirm };
  }

  /** 回收确认待办（幂等：同客户未闭环不重落，只刷新原因与时限）。 */
  async #enqueueRecycleConfirm(customerId: number, reason: string): Promise<void> {
    const { rows } = await appPool.query(
      `SELECT id FROM review_queue WHERE org_id=$1 AND queue_type='recycle_confirm' AND ref_type='customer' AND ref_id=$2 AND closed_at IS NULL LIMIT 1`,
      [ORG_ID, customerId],
    );
    if (rows.length > 0) return;
    const { rows: ins } = await appPool.query(
      `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, reason, due_at)
       VALUES ($1,'recycle_confirm','customer',$2,4,'sales_supervisor',$3,now() + interval '2 days') RETURNING id`,
      [ORG_ID, customerId, `公海回收待确认：${reason}`],
    );
    if (this.feishu && ins[0]?.id != null) {
      await this.feishu.notifyReviewQueueTask(Number(ins[0].id), {
        title: '公海回收确认审批提醒：有客户超时回收待您确认',
        enforcerKey: 'sea.recycle_confirm',
        link: '/app/M3/assign-sea',
      });
    }
  }

  /**
   * 回收确认（台账 sea.recycle_confirm 环节的人工结论）：
   *  · recycle——确认回收（释放回公海，同扫描口径）；
   *  · keep——保留在私海（按已联系档重算保护期）。
   * 两种结论都闭环 recycle_confirm 待办并留 outcome 痕（处理人 = 真实操作账号）。
   */
  async confirmRecycle(
    customerId: number,
    decision: 'recycle' | 'keep',
    actorUserId: number | null,
    reason?: string,
  ): Promise<{ customerId: number; decision: string; sea: string; protectionEnd: string | null }> {
    if (!Number.isInteger(customerId) || customerId <= 0) throw new BadRequestException('缺少客户编号');
    if (decision !== 'recycle' && decision !== 'keep') throw new BadRequestException('确认结论只能为「回收」或「保留」');
    const why = String(reason ?? '').trim();
    if (decision === 'keep' && !why) throw new BadRequestException('保留必须填写理由（留痕）');
    const cur = await this.currentOwnership('customer', customerId);
    if (!cur) throw new NotFoundException(`客户 ${customerId} 无归属记录，无需确认`);
    const rule = await this.#rule();
    let protectionEnd: Date | null = null;
    if (decision === 'recycle') {
      await this.commitOwnership(
        'customer', customerId, customerId, null,
        { sea: 'public', personId: null, method: 'public_fallback', matchScore: 0, reasons: [`回收确认：${why || '人工确认回收'}`] },
        null, 'recycle', actorUserId, true,
      );
    } else {
      protectionEnd = computeProtectionEnd(new Date(), 'contacted', rule);
      await this.commitOwnership(
        'customer', customerId, customerId, null,
        { sea: 'private', personId: cur.owner_person_id, method: 'rule', matchScore: 1, reasons: [`保留确认：${why}`] },
        protectionEnd, 'manual', actorUserId,
      );
    }
    await appPool.query(
      `UPDATE review_queue SET closed_at=now(), outcome=$3::jsonb
        WHERE org_id=$1 AND queue_type='recycle_confirm' AND ref_type='customer' AND ref_id=$2 AND closed_at IS NULL`,
      [ORG_ID, customerId, JSON.stringify({ decision, reason: why || null, actorUserId })],
    );
    this.logger.log(JSON.stringify({ event: 'recycle_confirm_decided', customerId, decision, actorUserId }));
    return { customerId, decision, sea: decision === 'recycle' ? 'public' : 'private', protectionEnd: protectionEnd ? protectionEnd.toISOString() : null };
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
    return rows[0] ? Number(rows[0].load_cap) : (await this.#rule()).defaultClaimCap;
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
      `SELECT i.id, i.raw_id, i.channel, i.level, i.customer_id, i.sla_due_at, i.created_at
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

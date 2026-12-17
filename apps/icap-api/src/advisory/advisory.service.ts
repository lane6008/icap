// 预警与建议（WP-26 / M4-05）：规则扫描生成「建议卡」，人工确认采纳后才执行业务动作。
// 人机协同边界（PRD 8.4）：未采纳的卡不产生任何写动作；采纳/忽略均留痕（advisory + agent_audit_event）。
// 证据纪律：每张卡 detail 必附指标值/阈值/来源口径（门禁「洞察/建议 100% 附来源」）。
// 阈值复用 domain 权威口径：首响 SLA（libs/sla 同源）、阶段超时（M6 超时规则配置）、私海负载 assign_profile.load_cap。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import { DEFAULT_STAGE_TIMEOUT_RULES, FUNNEL_STAGE_NAMES, FUNNEL_SUB_STAGE_NAMES, diffWorkHours, formatStageDuration, isFunnelSubStage, type Calendar, type StageTimeoutRules } from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';
import { AssignService } from '../assign/assign.service.js';
import { StageTimeoutService } from '../rules/stage-timeout.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
/** 采纳入队任务的处理时限（与三关人工复核同口径：≤4 工作小时）。 */
const TASK_DUE_WORK_HOURS = 4;
/** 负载失衡阈值：私海负载 ≥ load_cap×0.85 触发回收建议。 */
const LOAD_RATIO = 0.85;
/** 赢单率异常窗口/阈值（近 30 天，lost≥3 且赢单率 <30%）。 */
const WIN_WINDOW_DAYS = 30;
const WIN_RATE_MIN = 0.3;
const WIN_LOST_MIN = 3;
/** 渠道质量窗口/阈值（近 14 天，rejected 占比 ≥50% 且样本 ≥4）。 */
const CH_WINDOW_DAYS = 14;
const CH_REJECT_RATIO = 0.5;
const CH_MIN_TOTAL = 4;

const CHANNEL_CN: Record<string, string> = {
  alibaba: '阿里巴巴国际站', mic: '中国制造网(MIC)', globalsources: '环球资源', email: '企业邮箱',
  website: '官网表单', whatsapp: 'WhatsApp 商务号', facebook: 'Facebook 私信', instagram: 'Instagram 私信', linkedin: 'LinkedIn 私信', card: '展会名片',
  manual: '手动录入', feishu_forward: '飞书转发',
};
// 漏斗阶段中文名（与 domain 权威口径同源）；S5 商机跟进另按跟进环节补子阶段名。
const STAGE_CN: Record<string, string> = { ...FUNNEL_STAGE_NAMES, lost: '已丢单' };
const stageLabel = (stage: unknown, subStage?: unknown): string =>
  isFunnelSubStage(subStage) ? `${STAGE_CN[String(stage)] ?? String(stage)}·${FUNNEL_SUB_STAGE_NAMES[subStage]}` : (STAGE_CN[String(stage)] ?? String(stage));

interface DraftCard {
  kind: string;
  refType: string;
  refId: number | null;
  refKey?: string | null;
  refLabel: string;
  title: string;
  detail: Record<string, unknown>;
  confidence: number;
  action: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class AdvisoryService {
  private readonly logger = new Logger('advisory');

  constructor(
    private readonly cal: CalendarService,
    private readonly assign: AssignService,
    @Optional() private readonly stageTimeout?: StageTimeoutService,
  ) {}

  private async calendar(): Promise<Calendar> {
    return this.cal.calendar();
  }

  /** 建议卡列表：附决策人姓名与对象归属人名（展示口径全中文，编号只做锚点）。 */
  async list(filter: { status?: string; kind?: string; limit?: number } = {}): Promise<unknown[]> {
    const params: unknown[] = [ORG_ID];
    let where = 'a.org_id=$1 AND a.deleted_at IS NULL';
    if (filter.status) {
      params.push(filter.status);
      where += ` AND a.status=$${params.length}`;
    }
    if (filter.kind) {
      params.push(filter.kind);
      where += ` AND a.kind=$${params.length}`;
    }
    params.push(Math.min(filter.limit ?? 100, 200));
    const { rows } = await appPool.query(
      `SELECT a.id, a.kind, a.ref_type, a.ref_id, a.ref_key, a.ref_label, a.title, a.detail, a.confidence,
              a.suggested_action, a.action_payload, a.status, a.decided_at, a.decide_note, a.outcome, a.created_at,
              du.display_name AS decided_by_name
         FROM advisory a
         LEFT JOIN icap_user du ON du.id = a.decided_by AND du.org_id = a.org_id AND du.deleted_at IS NULL
        WHERE ${where}
        ORDER BY (a.status='pending') DESC, a.confidence DESC, a.created_at DESC
        LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /**
   * 规则扫描生成建议卡（幂等：同对象同类存在未决卡则跳过，uq_adv_open 部分唯一索引兜底）。
   * 本函数只读业务表 + 写 advisory/审计，绝不动询盘归属——动作留给「采纳」。
   */
  async generate(actorUserId: number | null): Promise<{ created: number; skipped: number; items: { id: string; kind: string; title: string }[] }> {
    const cal = await this.calendar();
    const now = new Date();
    const stageRules: StageTimeoutRules = (await this.stageTimeout?.rules()) ?? DEFAULT_STAGE_TIMEOUT_RULES;
    const drafts: DraftCard[] = [];

    // ① 首响超时（active 且已过 sla_due_at，且首响尚未执行）→ 有人催跟进 / 无人建议改派
    const { rows: overdue } = await appPool.query(
      `SELECT i.id, i.level, i.channel, i.sla_due_at, i.owner_person_id, p.real_name AS owner_name
         FROM inquiry i LEFT JOIN person p ON p.id = i.owner_person_id
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active' AND i.sla_due_at < now()
          -- 首响未执行才提示：S1–S4 全量，加上 S5 商机跟进里仍停在 S5-1 首响环节的
          AND (i.funnel_stage IN ('S1','S2','S3','S4')
               OR (i.funnel_stage='S5' AND COALESCE(i.funnel_sub_stage,'S5-1')='S5-1'))
        ORDER BY i.sla_due_at LIMIT 20`,
      [ORG_ID],
    );
    for (const r of overdue) {
      const overdueH = Math.round(-diffWorkHours(cal, now, new Date(r.sla_due_at), [], 'all') * 10) / 10;
      const label = `询盘 #${r.id}（${CHANNEL_CN[r.channel] ?? r.channel} · ${r.level ? `${r.level} 级` : '未定级'} · 归属 ${r.owner_name ?? '未分配'}）`;
      const noOwner = r.owner_person_id == null;
      const target = noOwner ? await this.lightestCandidate(null) : null;
      drafts.push({
        kind: 'sla_breach', refType: 'inquiry', refId: Number(r.id), refLabel: label,
        title: `${label} 首响已超时 ${overdueH > 0 ? overdueH : 0} 工作小时${noOwner ? '，且无归属人' : ''}，建议${noOwner ? '尽快分派并跟进' : '催办跟进'}`,
        detail: {
          sla_due_at: new Date(r.sla_due_at).toISOString(), overdueWorkHours: overdueH,
          threshold: `${r.level === 'A' ? 4 : 24} 工作小时（M6-06 分档）`, source: 'inquiry.sla_due_at × 工作日历（M6-08）',
        },
        confidence: 0.9,
        action: noOwner && target ? 'reassign' : 'followup_prompt',
        payload: { inquiryId: Number(r.id), ...(target ? { targetPersonId: target.personId } : {}) },
      });
    }

    // ② 阶段超时（下一步待执行环节已超过 M6 超时规则配置的完成时间）→ 建议改派给轻负载候选
    //    口径与 M2 / M3 列表「超时预警」列同源：预警对象是还没执行的环节（如当前状态 S5已二次跟进 → 三次跟进）。
    const { rows: stalled } = await appPool.query(
      `SELECT i.id, i.funnel_stage, i.funnel_sub_stage, i.stage_entered_at, i.level, i.channel, i.owner_person_id, p.real_name AS owner_name,
              br.review_status AS diligence_review_status, br.redline AS diligence_redline
         FROM inquiry i LEFT JOIN person p ON p.id = i.owner_person_id
         LEFT JOIN LATERAL (
           SELECT b.review_status, b.redline FROM background_report b
            WHERE b.org_id=i.org_id
              AND (b.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND b.customer_id=i.customer_id))
            ORDER BY (b.inquiry_id=i.id)::int DESC, b.created_at DESC, b.id DESC LIMIT 1
         ) br ON true
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active' AND i.funnel_stage IN ('S1','S2','S3','S4','S5','S6','S7')
        ORDER BY i.stage_entered_at LIMIT 20`,
      [ORG_ID],
    );
    for (const r of stalled) {
      const entered = new Date(r.stage_entered_at);
      const elapsed = diffWorkHours(cal, entered, now, [], 'all');
      const stage = r.funnel_stage as string;
      const subStage = (r.funnel_sub_stage ?? null) as string | null;
      // 下一步待执行环节的阈值（当前状态已完成的那个环节不再预警）
      const st = StageTimeoutService.assess(
        stageRules,
        {
          stage,
          subStage,
          inquiryStatus: 'active',
          assigned: r.owner_person_id != null,
          diligenceReviewStatus: r.diligence_review_status,
          diligenceRedline: r.diligence_redline,
        },
        elapsed,
      );
      if (st.level !== 'breached' || st.stageKey === null) continue;
      const rule = stageRules[st.stageKey];
      const overdueH = Math.round(Math.abs(st.remainingWorkHours ?? 0) * 10) / 10;
      const target = await this.lightestCandidate(r.owner_person_id != null ? Number(r.owner_person_id) : null);
      if (!target) continue;
      const label = `询盘 #${r.id}（${stageLabel(stage, subStage)} · 归属 ${r.owner_name ?? '未分配'}）`;
      drafts.push({
        kind: 'stage_stall', refType: 'inquiry', refId: Number(r.id), refLabel: label,
        title: `询盘 #${r.id}（归属 ${r.owner_name ?? '未分配'}）${st.text ?? ''}（完成时间 ${formatStageDuration(rule.complete)}），建议改派`,
        detail: {
          stage, subStage, pendingStage: st.stageKey, enteredAt: entered.toISOString(), elapsedWorkHours: Math.round(elapsed), overdueWorkHours: overdueH,
          // 键名带 _text：与 M6 超时规则列表同源，避免与护栏扫描结果的 warn（告警项）同名歧义
          complete_text: formatStageDuration(rule.complete), warn_text: formatStageDuration(rule.warn),
          source: 'inquiry.stage_entered_at × M6 超时规则（下一步待执行环节的完成时间 / 预警时间）× 工作日历（M6-08）',
        },
        confidence: 0.8,
        action: 'reassign',
        payload: { inquiryId: Number(r.id), targetPersonId: target.personId, targetName: target.name },
      });
    }

    // ③ 负载失衡（私海负载 ≥ 上限×0.85）→ 建议把该人最久停滞的私海询盘回收公海
    const candidates = await this.assign.loadCandidates();
    for (const c of candidates.filter((x) => x.enabled && x.loadCap > 0 && x.currentLoad / x.loadCap >= LOAD_RATIO)) {
      const { rows: nm } = await appPool.query(`SELECT real_name FROM person WHERE id=$1`, [c.personId]);
      const name = nm[0]?.real_name ?? `人员#${c.personId}`;
      const { rows: oldest } = await appPool.query(
        `SELECT id FROM inquiry WHERE org_id=$1 AND deleted_at IS NULL AND status='active' AND owner_person_id=$2
          ORDER BY stage_entered_at LIMIT 1`,
        [ORG_ID, c.personId],
      );
      if (oldest.length === 0) continue;
      const inqId = Number(oldest[0].id);
      drafts.push({
        kind: 'load_imbalance', refType: 'person', refId: Number(c.personId),
        refLabel: `${name}（私海 ${c.currentLoad}/${c.loadCap}）`,
        title: `${name} 私海负载 ${c.currentLoad}/${c.loadCap}（≥85%），建议将其最久未推进的询盘 #${inqId} 回收公海`,
        detail: {
          currentLoad: c.currentLoad, loadCap: c.loadCap, ratio: Math.round((c.currentLoad / c.loadCap) * 100) / 100,
          threshold: `≥${LOAD_RATIO}（M6-05 上限）`, source: 'ownership 私海计数 × assign_profile.load_cap',
        },
        confidence: 0.75,
        action: 'recall',
        payload: { inquiryId: inqId },
      });
    }

    // ④ 赢单率异常（近 30 天 lost≥3 且赢单率 <30%）→ 建议价格评审
    const { rows: wr } = await appPool.query(
      `SELECT count(*) FILTER (WHERE to_stage='S8')::int AS won, count(*) FILTER (WHERE to_stage='lost')::int AS lost
         FROM funnel_event WHERE org_id=$1 AND created_at > now() - make_interval(days=>$2)`,
      [ORG_ID, WIN_WINDOW_DAYS],
    );
    const won = Number(wr[0]?.won ?? 0);
    const lost = Number(wr[0]?.lost ?? 0);
    if (lost >= WIN_LOST_MIN && won + lost > 0 && won / (won + lost) < WIN_RATE_MIN) {
      const { rows: lastLost } = await appPool.query(
        `SELECT inquiry_id FROM funnel_event WHERE org_id=$1 AND to_stage='lost' ORDER BY created_at DESC LIMIT 1`,
        [ORG_ID],
      );
      drafts.push({
        kind: 'win_rate_drop', refType: 'org', refId: null, refKey: 'win-rate',
        refLabel: `全公司（近 ${WIN_WINDOW_DAYS} 天）`,
        title: `近 ${WIN_WINDOW_DAYS} 天赢单率 ${Math.round((won / (won + lost)) * 100)}%（赢 ${won}/丢 ${lost}）低于 ${Math.round(WIN_RATE_MIN * 100)}%，建议对定价与竞品情报做价格评审`,
        detail: {
          // eslint-disable-next-line icap/no-raw-time-constants -- 1000 为赢单率保留三位小数的取整精度，非时间常量
          won, lost, winRate: Math.round((won / (won + lost)) * 1000) / 1000,
          threshold: `赢单率 ≥${WIN_RATE_MIN}（PRD 4.3 预警口径）`, source: 'funnel_event 阶段事件（近 30 天）',
        },
        confidence: 0.6,
        action: 'price_review',
        payload: { inquiryId: lastLost[0]?.inquiry_id != null ? Number(lastLost[0].inquiry_id) : null },
      });
    }

    // ⑤ 渠道质量下滑（近 14 天 rejected 占比 ≥50% 且样本 ≥4）→ 建议规则评审
    const { rows: chq } = await appPool.query(
      `SELECT channel, count(*)::int AS total, count(*) FILTER (WHERE status='rejected')::int AS rejected
         FROM inquiry
        WHERE org_id=$1 AND deleted_at IS NULL AND created_at > now() - make_interval(days=>$2)
        GROUP BY channel HAVING count(*) >= $3 AND count(*) FILTER (WHERE status='rejected')::numeric / count(*) >= $4
        ORDER BY rejected DESC LIMIT 5`,
      [ORG_ID, CH_WINDOW_DAYS, CH_MIN_TOTAL, CH_REJECT_RATIO],
    );
    for (const r of chq) {
      const { rows: lastInq } = await appPool.query(
        `SELECT id FROM inquiry WHERE org_id=$1 AND channel=$2 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1`,
        [ORG_ID, r.channel],
      );
      const ratio = Math.round((Number(r.rejected) / Number(r.total)) * 100);
      const chCn = CHANNEL_CN[r.channel] ?? String(r.channel);
      drafts.push({
        kind: 'channel_quality', refType: 'channel', refId: null, refKey: String(r.channel),
        refLabel: `${chCn}（近 ${CH_WINDOW_DAYS} 天）`,
        title: `${chCn} 近 ${CH_WINDOW_DAYS} 天拦截率 ${ratio}%（${r.rejected}/${r.total}），建议评审该渠道采集/过滤规则`,
        detail: {
          total: Number(r.total), rejected: Number(r.rejected), ratio: ratio / 100,
          threshold: `rejected 占比 ≥${CH_REJECT_RATIO}（PRD 4.3 渠道质量预警）`, source: 'inquiry.status 按渠道聚合（近 14 天）',
        },
        confidence: 0.65,
        action: 'rule_review',
        payload: { inquiryId: lastInq[0]?.id != null ? Number(lastInq[0].id) : null },
      });
    }

    // 落卡（同对象同类已有未决卡 → 跳过）+ 审计
    const created: { id: string; kind: string; title: string }[] = [];
    let skipped = 0;
    const traceId = randomUUID();
    for (const d of drafts) {
      const ins = await appPool.query(
        `INSERT INTO advisory (org_id, kind, ref_type, ref_id, ref_key, ref_label, title, detail, confidence, suggested_action, action_payload, trace_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12)
         ON CONFLICT (org_id, kind, ref_type, COALESCE(ref_id,0), COALESCE(ref_key,'')) WHERE status='pending' AND deleted_at IS NULL
         DO NOTHING RETURNING id`,
        [ORG_ID, d.kind, d.refType, d.refId, d.refKey ?? null, d.refLabel.slice(0, 200), d.title.slice(0, 200), JSON.stringify(d.detail), d.confidence, d.action, JSON.stringify(d.payload), traceId],
      );
      if (ins.rows.length > 0) created.push({ id: String(ins.rows[0].id), kind: d.kind, title: d.title });
      else skipped++;
    }
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'advisory_generate','advisory','allow',$4,$5::jsonb)`,
      [ORG_ID, traceId, actorUserId, String(created.length), JSON.stringify({ scanned: drafts.length, created: created.length, skipped })],
    );
    this.logger.log(JSON.stringify({ event: 'advisory_generate', actorUserId, scanned: drafts.length, created: created.length, skipped, traceId }));
    return { created: created.length, skipped, items: created };
  }

  /**
   * 采纳建议卡：按 suggested_action 真实执行（改派/回收走 assign 权威链路；其余生成人工队列任务）。
   * 执行失败则整单报错、卡保持 pending（不留「已采纳但未执行」的半状态）。
   */
  async adopt(id: number, note: string | undefined, actorUserId: number | null): Promise<{ id: number; status: string; outcome: Record<string, unknown> }> {
    const { rows } = await appPool.query(`SELECT * FROM advisory WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`建议卡 ${id} 不存在`);
    const cur = rows[0] as Record<string, unknown> & { status: string; title: string; suggested_action: string; ref_type: string; ref_id: number | null; action_payload: Record<string, unknown> | null };
    if (cur.status !== 'pending') throw new ConflictException({ code: 'ADVISORY_DECIDED', message: `该建议卡已${cur.status === 'adopted' ? '采纳' : '忽略'}，不可重复处理` });
    const p = cur.action_payload ?? {};
    const inqAnchor = p.inquiryId != null ? Number(p.inquiryId) : cur.ref_type === 'inquiry' && cur.ref_id != null ? Number(cur.ref_id) : null;
    let outcome: Record<string, unknown> = {};

    if (cur.suggested_action === 'reassign') {
      const target = Number(p.targetPersonId ?? 0);
      if (!target || !inqAnchor) throw new BadRequestException('建议卡缺少改派锚点（询盘/目标人），请忽略后人工处理');
      await this.assign.reassign(inqAnchor, target, actorUserId);
      outcome = { executed: 'reassign', inquiryId: inqAnchor, toPersonId: target, targetName: p.targetName ?? null };
    } else if (cur.suggested_action === 'recall') {
      if (!inqAnchor) throw new BadRequestException('建议卡缺少回收锚点（询盘），请忽略后人工处理');
      await this.assign.releaseToPublic(inqAnchor, actorUserId);
      outcome = { executed: 'recall', inquiryId: inqAnchor, sea: 'public' };
    } else {
      // followup_prompt / rule_review / price_review → 统一人工队列生成任务（≤4 工作小时）
      if (!inqAnchor) throw new BadRequestException('建议卡缺少队列锚点（询盘），请忽略后人工处理');
      const { deadline } = await this.cal.computeDeadline(new Date(), TASK_DUE_WORK_HOURS);
      const ins = await appPool.query(
        `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, reason, due_at)
         VALUES ($1,$2,'inquiry',$3,3,$4,$5) RETURNING id`,
        [ORG_ID, cur.suggested_action, inqAnchor, `${cur.title}${note ? `（采纳备注：${note}）` : ''}`, deadline],
      );
      outcome = { executed: 'enqueue', queueType: cur.suggested_action, inquiryId: inqAnchor, reviewQueueId: Number(ins.rows[0].id), dueAt: deadline.toISOString() };
    }

    const traceId = randomUUID();
    await appPool.query(
      `UPDATE advisory SET status='adopted', decided_by=$2, decided_at=now(), decide_note=$3, outcome=$4::jsonb, trace_id=$5 WHERE org_id=$1 AND id=$6`,
      [ORG_ID, actorUserId, note ?? null, JSON.stringify(outcome), traceId, id],
    );
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'advisory_adopt','advisory','allow',$4,$5::jsonb)`,
      [ORG_ID, traceId, actorUserId, String(id), JSON.stringify({ title: cur.title, outcome })],
    );
    this.logger.log(JSON.stringify({ event: 'advisory_adopt', id, actorUserId, outcome, traceId }));
    return { id, status: 'adopted', outcome };
  }

  /** 忽略建议卡：必须附理由留痕（优化样本口径同人工复核）。 */
  async dismiss(id: number, reason: string, actorUserId: number | null): Promise<{ id: number; status: string }> {
    if (!reason || reason.trim().length === 0) throw new BadRequestException('忽略建议卡必须填写理由（留痕）');
    const { rows } = await appPool.query(`SELECT id, status, title FROM advisory WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`建议卡 ${id} 不存在`);
    if (rows[0].status !== 'pending') throw new ConflictException({ code: 'ADVISORY_DECIDED', message: '该建议卡已处理，不可重复操作' });
    const traceId = randomUUID();
    await appPool.query(
      `UPDATE advisory SET status='dismissed', decided_by=$2, decided_at=now(), decide_note=$3 WHERE org_id=$1 AND id=$4`,
      [ORG_ID, actorUserId, reason.trim(), id],
    );
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'advisory_dismiss','advisory','allow',$4,$5::jsonb)`,
      [ORG_ID, traceId, actorUserId, String(id), JSON.stringify({ title: rows[0].title, reason: reason.trim() })],
    );
    this.logger.log(JSON.stringify({ event: 'advisory_dismiss', id, actorUserId, traceId }));
    return { id, status: 'dismissed' };
  }

  /** 负载率最低的启用候选（可排除现任归属人），附带姓名。 */
  private async lightestCandidate(excludePersonId: number | null): Promise<{ personId: number; name: string } | null> {
    const candidates = await this.assign.loadCandidates();
    const pool = candidates
      .filter((c) => c.enabled && c.loadCap > 0 && (excludePersonId == null || c.personId !== excludePersonId))
      .sort((a, b) => a.currentLoad / a.loadCap - b.currentLoad / b.loadCap);
    const top = pool[0];
    if (!top) return null;
    const { rows } = await appPool.query(`SELECT real_name FROM person WHERE id=$1`, [top.personId]);
    return { personId: Number(top.personId), name: rows[0]?.real_name ?? `人员#${top.personId}` };
  }
}

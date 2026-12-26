// 漏斗事件溯源 + 投影 + 对账（WP-07 / M2-01-05、PRD 8.3、PDP D3.4）。
// 唯一事实源 = funnel_event（仅追加）。inquiry.funnel_stage/funnel_sub_stage/stage_entered_at 为只读投影，
//   仅由本服务经 icap_projection 专用角色按事件顺序重放回写（列级 GRANT + 触发器双层守卫见 0008/0048）。
// 无任何 REST/tRPC 直写阶段入口：人工改阶段 = 提交带 reason 的 funnel_event，再投影（与自动路径同构）。
// 跳级仅 S6→S8/S5→S8，回退仅 S6→S5/S7→S6，lost 终态（S1–S7 可自动或人工输单；S8 赢单仅限销售人员手动标记）。
// S5 商机跟进内含三档跟进环节：S5-1 首响 → S5-2 二次跟进 → S5-3 三次跟进（只允许相邻推进）。
// 阶段跃迁前置门（2026-12 用户定）：前进边必须有上一阶段成果凭证（S4→S5 背调已确认 + 首响已发出、
//   S5→S6 报价已批准、S6→S7 寄样已登记、→S8 报价已批准），缺凭证 409 STAGE_GATE_MISSING；回退/退单/输单不设门。
// 角色边界：市场线（marketing_manager / ops_supervisor / ops_specialist）只允许 S1-S2（市场部阶段），
//   S3（线索分派）起属销售部转化漏斗；销售线与 owner/gm/system_admin 不受限。
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool, projectionPool, tx } from '@icap/db';
import {
  classifyReturn,
  classifySubTransition,
  classifyTransition,
  evaluateStageGate,
  FUNNEL_SUB_STAGE_LABELS,
  isDiligenceCleared,
  isFunnelSubStage,
  isSubStageEntryAllowed,
  isTerminalLost,
  requiredStageEvidence,
  validateEventChain,
  type FunnelStage,
  type FunnelStageOrLost,
  type FunnelSubStage,
  type StageEvidence,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const STAGES = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'] as const;
/** 可推进全量漏斗阶段的角色：销售线 + 高层三角色；其余（市场线）只允许 S1-S2。 */
const FULL_STAGE_ROLES = new Set(['owner', 'gm', 'system_admin', 'sales_rep', 'sales_supervisor', 'sales_manager']);
/** 市场部阶段：S1 询盘采集 / S2 询盘审核；S3（线索分派）起属销售部转化漏斗。 */
const MARKET_STAGES = new Set(['S1', 'S2']);
// 对账修复时间窗（天）：只重放最近 N 天内仍有漏斗事件的差异询盘。
// 更早的差异属历史遗留（相关询盘早已停摆，不影响看数与 SLA 钟），不自动改动，
// 需要时由单条 reproject 或显式传 sinceDays=0（不限窗口）处理。
const RECON_WINDOW_DAYS = 5;

export interface SubmitResult {
  inquiryId: number;
  traceId: string;
  fromStage: FunnelStageOrLost;
  toStage: FunnelStageOrLost;
  fromSubStage: FunnelSubStage | null;
  toSubStage: FunnelSubStage | null;
  eventType: string;
  projected: boolean;
}

export interface ReturnResult {
  inquiryId: number;
  traceId: string | null;
  fromStage: FunnelStageOrLost;
  toStage: FunnelStageOrLost;
  /** 是否写了退单事件（S3 已在分派阶段时只释放归属，不写事件）。 */
  eventWritten: boolean;
  projected: boolean;
}

/**
 * 时间轴「原因」文案（展示层口径，不改库）：
 * - 跟进环节的变动并入原因表述（弹窗不再单列「原/新跟进环节」）；
 * - 写入侧前缀 `manual:` / `auto:` / `triplegate:` 转中文（历史数据多为无前缀的纯中文原因，原样透出）。
 */
function eventReasonText(row: { reason?: unknown; from_sub_stage?: unknown; to_sub_stage?: unknown }): string {
  const text = String(row.reason ?? '')
    .trim()
    .replace(/^manual:\s*/i, '人工操作：')
    .replace(/^auto:\s*/i, '系统自动：')
    .replace(/^triplegate:/i, '三道关：');
  const from = isFunnelSubStage(row.from_sub_stage) ? FUNNEL_SUB_STAGE_LABELS[row.from_sub_stage] : null;
  const to = isFunnelSubStage(row.to_sub_stage) ? FUNNEL_SUB_STAGE_LABELS[row.to_sub_stage] : null;
  const sub = from && to ? `${from} → ${to}` : to ? `落 ${to}` : from ? `离开 ${from}` : '';
  if (!sub) return text;
  return text ? `${text}（跟进环节：${sub}）` : `跟进环节：${sub}`;
}

/**
 * 时间轴「操作人」口径（与 M2「审核人」/ M3「分派人」列同源）：
 * 自动行为一律写「AI」，人工经办写真实姓名。下列三种情形属自动行为：
 *  ① actor_agent 有值（系统侧 Agent 动作留痕，如三道关智能体 / 分派智能体）；
 *  ② actor_user_id 为空（funnel_event 列注口径：系统自动触发为 NULL）；
 *  ③ 原因以 `auto:` 开头（triggerType='auto' 的自动推进，如草稿发出后的跟进环节推进；
 *     经办人已由「原因」文本体现，操作人不再占位）。
 */
function isAutoAction(row: { actor_agent?: unknown; actor_user_id?: unknown; reason?: unknown }): boolean {
  return (
    row.actor_agent != null ||
    row.actor_user_id == null ||
    /^auto\s*:/i.test(String(row.reason ?? '').trim())
  );
}

@Injectable()
export class FunnelService {
  private readonly logger = new Logger('funnel');

  /** 提交一条阶段事件并投影（唯一改阶段路径）。toSubStage 仅在目标阶段为 S5 商机跟进时必填。 */
  async submitStageEvent(
    inquiryId: number,
    opts: { toStage: string; toSubStage?: string | null; reason: string; actorUserId?: number | null; actorRoles?: string[]; triggerType?: 'auto' | 'manual' },
  ): Promise<SubmitResult> {
    const { rows } = await appPool.query(
      `SELECT funnel_stage, funnel_sub_stage FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ORG_ID, inquiryId],
    );
    if (rows.length === 0) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    const from = rows[0].funnel_stage as FunnelStageOrLost;
    const fromSub = (rows[0].funnel_sub_stage ?? null) as FunnelSubStage | null;
    const to = opts.toStage as FunnelStageOrLost;
    const toSubRaw = opts.toSubStage == null || String(opts.toSubStage).trim() === '' ? null : String(opts.toSubStage);
    const toSub = toSubRaw as FunnelSubStage | null;

    if (!opts.reason || opts.reason.trim().length === 0) throw new BadRequestException('改阶段必须带 reason（留痕）');
    if (from === 'lost') throw new ConflictException('lost 为终态，不可再跃迁');
    if (!STAGES.includes(to as (typeof STAGES)[number]) && to !== 'lost') throw new BadRequestException(`非法阶段 ${to}`);
    if (toSub != null && !isFunnelSubStage(toSub)) throw new BadRequestException(`非法跟进环节 ${toSub}`);
    if (toSub != null && to !== 'S5') throw new BadRequestException('只有 S5 商机跟进可带跟进环节');
    if (to === 'S5' && toSub == null) {
      throw new BadRequestException('S5 商机跟进必须指定跟进环节（首响 / 二次跟进 / 三次跟进）');
    }

    // 角色阶段边界：市场线只维护 S1-S2；S3 起属销售部转化漏斗（此处防接口越权）。
    if (opts.actorRoles && !opts.actorRoles.some((r) => FULL_STAGE_ROLES.has(r)) && !MARKET_STAGES.has(to)) {
      throw new ForbiddenException({
        code: 'STAGE_OUT_OF_SCOPE',
        message: `当前角色只能推进 S1 询盘采集 / S2 询盘审核（市场部阶段），${to} 属销售部转化漏斗`,
      });
    }

    let eventType: string;
    if (to === 'lost') {
      // S8 赢单只允许销售人员手动标记输单（成交前一刻输单）；自动触发一律拒
      if (!isTerminalLost(from as FunnelStage, opts.triggerType ?? 'manual')) {
        throw new ConflictException({ code: 'LOST_NOT_ALLOWED', message: 'S8 赢单阶段只能由销售人员手动标记输单' });
      }
      eventType = 'lost';
    } else if (from === to) {
      // 主阶段不变：只允许 S5 商机跟进内的跟进环节推进（首响→二次跟进→三次跟进）。
      if (to !== 'S5') throw new ConflictException({ code: 'ILLEGAL_TRANSITION', message: '目标阶段与当前相同' });
      if (fromSub == null) {
        throw new ConflictException({ code: 'SUB_STAGE_MISSING', message: '当前跟进环节缺失，请先执行漏斗对账修复' });
      }
      const t = classifySubTransition(fromSub, toSub as FunnelSubStage);
      if (!t.ok) throw new ConflictException({ code: 'ILLEGAL_TRANSITION', message: t.reason });
      eventType = t.kind ?? 'advance';
    } else {
      const t = classifyTransition(from as FunnelStage, to as FunnelStage);
      if (!t.ok) throw new ConflictException({ code: 'ILLEGAL_TRANSITION', message: t.reason });
      if (to === 'S5' && toSub != null && !isSubStageEntryAllowed(from, toSub)) {
        throw new ConflictException({ code: 'ILLEGAL_TRANSITION', message: `自 ${from} 进入 S5 商机跟进不可直接落 ${toSub}` });
      }
      eventType = t.kind ?? 'advance';
    }

    // 阶段跃迁前置门（2026-12 用户定）：向前推进必须有上一阶段的成果凭证（背调 / 首响 / 报价 / 寄样），
    // 否则会出现「都没背调就显示 S7已寄样」这类倒挂。只拦前进边（advance / jump）：
    // 同阶段内的跟进环节推进（from===to）不在凭证表内，回退与输单也不设门。
    if (to !== 'lost' && requiredStageEvidence(from as FunnelStage, to).length > 0) {
      const gate = evaluateStageGate(from as FunnelStage, to, await this.#stageEvidence(inquiryId));
      if (!gate.ok) {
        this.logger.warn(JSON.stringify({ event: 'funnel_gate_blocked', inquiryId, from, to, missing: gate.missing, actorUserId: opts.actorUserId ?? null }));
        throw new ConflictException({ code: 'STAGE_GATE_MISSING', message: gate.reason, missing: gate.missing });
      }
    }

    const traceId = randomUUID();
    await appPool.query(
      `INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, from_sub_stage, to_sub_stage, event_type, actor_user_id, reason, trace_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [ORG_ID, inquiryId, from, to, fromSub, toSub, eventType, opts.actorUserId ?? null, `${opts.triggerType ?? 'manual'}: ${opts.reason}`, traceId],
    );
    const projected = await this.reproject(inquiryId);
    this.logger.log(JSON.stringify({ event: 'funnel_event', inquiryId, from, to, fromSub, toSub, eventType, projected, traceId }));
    return { inquiryId, traceId, fromStage: from, toStage: to, fromSubStage: fromSub, toSubStage: toSub, eventType, projected };
  }

  /**
   * 取一次阶段跃迁的凭证现状（背调 / 首响 / 报价 / 寄样）。
   * 背调沿用全站既有的「本条询盘优先，回落同客户最新一份」回显口径（与 M3 列表、跟单页同源），
   * 判定用 domain isDiligenceCleared（approved / 改判 overridden 且红线已解除），与「S4已背调」同口径。
   */
  async #stageEvidence(inquiryId: number): Promise<StageEvidence> {
    const { rows } = await appPool.query(
      `SELECT br.review_status AS diligence_review_status, br.redline AS diligence_redline,
              EXISTS (
                SELECT 1 FROM inquiry_draft d
                 WHERE d.org_id=i.org_id AND d.inquiry_id=i.id AND d.deleted_at IS NULL
                   AND d.kind='first_response' AND d.sent_at IS NOT NULL
              ) AS first_response_sent,
              EXISTS (
                SELECT 1 FROM quotation q
                 WHERE q.org_id=i.org_id AND q.inquiry_id=i.id AND q.deleted_at IS NULL AND q.status='approved'
              ) AS quotation_approved,
              EXISTS (
                SELECT 1 FROM sample_record s
                 WHERE s.org_id=i.org_id AND s.inquiry_id=i.id AND s.deleted_at IS NULL
              ) AS sample_recorded
         FROM inquiry i
         LEFT JOIN LATERAL (
           SELECT b.review_status, b.redline FROM background_report b
            WHERE b.org_id=i.org_id
              AND (b.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND b.customer_id=i.customer_id))
            ORDER BY (b.inquiry_id=i.id)::int DESC, b.created_at DESC, b.id DESC LIMIT 1
         ) br ON true
        WHERE i.org_id=$1 AND i.id=$2 AND i.deleted_at IS NULL`,
      [ORG_ID, inquiryId],
    );
    const r = rows[0] ?? {};
    return {
      diligenceCleared: isDiligenceCleared(r.diligence_review_status, r.diligence_redline),
      firstResponseSent: r.first_response_sent === true,
      quotationApproved: r.quotation_approved === true,
      sampleRecorded: r.sample_recorded === true,
    };
  }

  /**
   * 退单（2026-12 用户定）：已派单线索退回公海重新分派，阶段一并回到 S3 线索分派（当前状态回落「S3待分派」。
   * 仅 S4–S7 写退单事件（event_type='return'，链校验按退单边放行）；S3 已在分派阶段，只释放归属、不改阶段（eventWritten=false）。
   * S1 / S2 尚未分派、S8 已成交、lost 终态一律拒（classifyReturn 判定）。
   * 归属释放由 AssignService 完成：调用方先校验再写事件，避免阶段不可退时归属已被释放。
   */
  async submitReturnEvent(inquiryId: number, opts: { reason: string; actorUserId?: number | null }): Promise<ReturnResult> {
    const { rows } = await appPool.query(
      `SELECT funnel_stage, funnel_sub_stage FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ORG_ID, inquiryId],
    );
    if (rows.length === 0) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    const from = rows[0].funnel_stage as FunnelStageOrLost;
    const fromSub = (rows[0].funnel_sub_stage ?? null) as FunnelSubStage | null;
    const reason = String(opts.reason ?? '').trim();
    if (reason.length === 0) throw new BadRequestException('退单必须带理由（留痕）');
    if (from === 'S3') {
      return { inquiryId, traceId: null, fromStage: from, toStage: 'S3', eventWritten: false, projected: false };
    }
    const t = classifyReturn(from);
    if (!t.ok) throw new ConflictException({ code: 'RETURN_NOT_ALLOWED', message: t.reason });
    const traceId = randomUUID();
    await appPool.query(
      `INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, from_sub_stage, to_sub_stage, event_type, actor_user_id, reason, trace_id)
       VALUES ($1,$2,$3,'S3',$4,NULL,'return',$5,$6,$7)`,
      [ORG_ID, inquiryId, from, fromSub, opts.actorUserId ?? null, `manual: 退单：${reason}`, traceId],
    );
    const projected = await this.reproject(inquiryId);
    this.logger.log(JSON.stringify({ event: 'funnel_return', inquiryId, from, to: 'S3', projected, traceId }));
    return { inquiryId, traceId, fromStage: from, toStage: 'S3', eventWritten: true, projected };
  }

  /** 按事件顺序重放回写投影（幂等）。返回是否发生变更。 */
  async reproject(inquiryId: number): Promise<boolean> {
    const { rows: ev } = await appPool.query(
      `SELECT from_stage, to_stage, from_sub_stage, to_sub_stage, event_type FROM funnel_event WHERE org_id=$1 AND inquiry_id=$2 ORDER BY created_at, id`,
      [ORG_ID, inquiryId],
    );
    const chain = ev.map((r) => ({
      from: (r.from_stage ?? null) as FunnelStageOrLost | null,
      to: r.to_stage as FunnelStageOrLost,
      fromSub: (r.from_sub_stage ?? null) as FunnelSubStage | null,
      toSub: (r.to_sub_stage ?? null) as FunnelSubStage | null,
      // 退单事件走退单边（只认回到 S3），不按普通跃迁判定；其余事件缺省。
      kind: r.event_type === 'return' ? ('return' as const) : undefined,
    }));
    const check = validateEventChain(chain);
    if (!check.ok) {
      this.logger.warn(JSON.stringify({ event: 'funnel_chain_invalid', inquiryId, error: check.error }));
      // 链非法仍按末条重放修复（对账以事件流为准），但告警留痕
    }
    const { rows: cur } = await appPool.query(
      `SELECT funnel_stage, funnel_sub_stage, stage_entered_at FROM inquiry WHERE org_id=$1 AND id=$2`,
      [ORG_ID, inquiryId],
    );
    if (cur.length === 0) return false;
    const { rows: last } = await appPool.query(
      `SELECT to_stage, to_sub_stage, created_at FROM funnel_event WHERE org_id=$1 AND inquiry_id=$2 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [ORG_ID, inquiryId],
    );
    const projected =
      last.length > 0
        ? {
            stage: last[0].to_stage as FunnelStageOrLost,
            subStage: (last[0].to_sub_stage ?? null) as FunnelSubStage | null,
            enteredAt: new Date(last[0].created_at),
          }
        : { stage: 'S1' as FunnelStageOrLost, subStage: null as FunnelSubStage | null, enteredAt: null };
    const sameStage = String(cur[0].funnel_stage) === String(projected.stage);
    const sameSub = (cur[0].funnel_sub_stage ?? null) === projected.subStage;
    if (sameStage && sameSub && this.sameInstant(cur[0].stage_entered_at, projected.enteredAt)) {
      return false;
    }
    await tx(
      async (q) => {
        await q(`UPDATE inquiry SET funnel_stage=$2, funnel_sub_stage=$3, stage_entered_at=$4 WHERE org_id=$1 AND id=$5`, [
          ORG_ID,
          projected.stage,
          projected.subStage,
          projected.enteredAt,
          inquiryId,
        ]);
      },
      projectionPool,
      'projection',
    );
    return true;
  }

  private sameInstant(a: unknown, b: Date | null): boolean {
    if (a == null && b == null) return true;
    if (a == null || b == null) return false;
    return new Date(a as string).getTime() === b.getTime();
  }

  /** 对账：比对投影与事件流重放，一键重放修复。默认只修最近 RECON_WINDOW_DAYS 天内有事件的询盘
   *  （sinceDays 传 0 表示不限时间窗）。返回差异与修复计数。 */
  async reconcile(
    limit = 2000,
    sinceDays = RECON_WINDOW_DAYS,
  ): Promise<{ checked: number; diffs: number; fixed: number; sinceDays: number }> {
    const days = Number.isFinite(sinceDays) && sinceDays > 0 ? Math.floor(sinceDays) : 0;
    const { rows } = await appPool.query(
      `SELECT i.id, i.funnel_stage, i.funnel_sub_stage, e.to_stage AS expected, e.to_sub_stage AS expected_sub
         FROM inquiry i
         JOIN LATERAL (
           SELECT to_stage, to_sub_stage, created_at FROM funnel_event
            WHERE inquiry_id=i.id ORDER BY created_at DESC, id DESC LIMIT 1
         ) e ON true
        WHERE i.org_id=$1 AND i.deleted_at IS NULL
          AND (i.funnel_stage IS DISTINCT FROM e.to_stage OR i.funnel_sub_stage IS DISTINCT FROM e.to_sub_stage)
          AND ($3::int <= 0 OR e.created_at >= now() - make_interval(days => $3::int))
        ORDER BY e.created_at DESC
        LIMIT $2`,
      [ORG_ID, limit, days],
    );
    let fixed = 0;
    for (const r of rows) {
      const changed = await this.reproject(Number(r.id));
      if (changed) fixed++;
      // 差异入审计（agent_audit_event 表随 WP-14；本阶段结构化日志留痕，含期望/实际/traceId）
      this.logger.warn(JSON.stringify({ event: 'funnel_recon_diff', inquiryId: Number(r.id), actual: r.funnel_stage, expected: r.expected, fixed: changed }));
    }
    this.logger.log(JSON.stringify({ event: 'funnel_recon', checked: rows.length, diffs: rows.length, fixed, sinceDays: days }));
    return { checked: rows.length, diffs: rows.length, fixed, sinceDays: days };
  }

  /**
   * 事件流只读（时间轴）。
   * 展示口径（2026-12-16 用户定）：只给业务列（原/新阶段、事件类型、操作人、原因、时间），
   *   不输出「原/新跟进环节」、「链路追踪号」与「事件编号」——环节变动写进「原因」，
   *   trace_id / funnel_event.id 仅留在库内供排障与跨服务串联。
   * 「操作人」：人工经办取真实姓名（person.real_name 回落 icap_user.display_name），自动行为取「AI」（见 isAutoAction）。
   */
  async listEvents(inquiryId: number): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT e.from_stage, e.to_stage, e.from_sub_stage, e.to_sub_stage, e.event_type, e.reason, e.created_at,
              e.actor_agent, e.actor_user_id,
              COALESCE(NULLIF(per.real_name, ''), NULLIF(au.display_name, '')) AS actor_name
         FROM funnel_event e
         LEFT JOIN icap_user au ON au.org_id = e.org_id AND au.id = e.actor_user_id AND au.deleted_at IS NULL
         LEFT JOIN person per ON per.id = au.person_id
        WHERE e.org_id=$1 AND e.inquiry_id=$2 ORDER BY e.created_at, e.id`,
      [ORG_ID, inquiryId],
    );
    return rows.map((r) => ({
      from_stage: r.from_stage,
      to_stage: r.to_stage,
      event_type: r.event_type,
      actor_name: isAutoAction(r) ? 'AI' : (r.actor_name ?? 'AI'),
      reason: eventReasonText(r),
      created_at: r.created_at,
    }));
  }
}

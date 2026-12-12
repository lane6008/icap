// 漏斗事件溯源 + 投影 + 对账（WP-07 / M2-01-05、PRD 8.3、PDP D3.4）。
// 唯一事实源 = funnel_event（仅追加）。inquiry.funnel_stage/stage_entered_at 为只读投影，
//   仅由本服务经 icap_projection 专用角色按事件顺序重放回写（列级 GRANT + 触发器双层守卫见 0008）。
// 无任何 REST/tRPC 直写阶段入口：人工改阶段 = 提交带 reason 的 funnel_event，再投影（与自动路径同构）。
// 跳级仅 S6→S8/S5→S8，回退仅 S6→S5/S7→S6，lost 终态（S8 后不得 lost）。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool, projectionPool, tx } from '@icap/db';
import {
  classifyTransition,
  validateEventChain,
  type FunnelStage,
  type FunnelStageOrLost,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const STAGES = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'] as const;
// 对账修复时间窗（天）：只重放最近 N 天内仍有漏斗事件的差异询盘。
// 更早的差异属历史遗留（相关询盘早已停摆，不影响看数与 SLA 钟），不自动改动，
// 需要时由单条 reproject 或显式传 sinceDays=0（不限窗口）处理。
const RECON_WINDOW_DAYS = 5;

export interface SubmitResult {
  inquiryId: number;
  traceId: string;
  fromStage: FunnelStageOrLost;
  toStage: FunnelStageOrLost;
  eventType: string;
  projected: boolean;
}

@Injectable()
export class FunnelService {
  private readonly logger = new Logger('funnel');

  /** 提交一条阶段事件并投影（唯一改阶段路径）。 */
  async submitStageEvent(
    inquiryId: number,
    opts: { toStage: string; reason: string; actorUserId?: number | null; triggerType?: 'auto' | 'manual' },
  ): Promise<SubmitResult> {
    const { rows } = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
    if (rows.length === 0) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);
    const from = rows[0].funnel_stage as FunnelStageOrLost;
    const to = opts.toStage as FunnelStageOrLost;

    if (!opts.reason || opts.reason.trim().length === 0) throw new BadRequestException('改阶段必须带 reason（留痕）');
    if (from === 'lost') throw new ConflictException('lost 为终态，不可再跃迁');
    if (!STAGES.includes(to as (typeof STAGES)[number]) && to !== 'lost') throw new BadRequestException(`非法阶段 ${to}`);

    let eventType: string;
    if (to === 'lost') {
      if (from === 'S8') throw new ConflictException('S8 赢单后不可置 lost');
      eventType = 'lost';
    } else {
      const t = classifyTransition(from as FunnelStage, to as FunnelStage);
      if (!t.ok) throw new ConflictException({ code: 'ILLEGAL_TRANSITION', message: t.reason });
      eventType = t.kind ?? 'advance';
    }

    const traceId = randomUUID();
    await appPool.query(
      `INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, event_type, actor_user_id, reason, trace_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ORG_ID, inquiryId, from, to, eventType, opts.actorUserId ?? null, `${opts.triggerType ?? 'manual'}: ${opts.reason}`, traceId],
    );
    const projected = await this.reproject(inquiryId);
    this.logger.log(JSON.stringify({ event: 'funnel_event', inquiryId, from, to, eventType, projected, traceId }));
    return { inquiryId, traceId, fromStage: from, toStage: to, eventType, projected };
  }

  /** 按事件顺序重放回写投影（幂等）。返回是否发生变更。 */
  async reproject(inquiryId: number): Promise<boolean> {
    const { rows: ev } = await appPool.query(
      `SELECT from_stage, to_stage FROM funnel_event WHERE org_id=$1 AND inquiry_id=$2 ORDER BY created_at, id`,
      [ORG_ID, inquiryId],
    );
    const chain = ev.map((r) => ({ from: (r.from_stage ?? null) as FunnelStageOrLost | null, to: r.to_stage as FunnelStageOrLost }));
    const check = validateEventChain(chain);
    if (!check.ok) {
      this.logger.warn(JSON.stringify({ event: 'funnel_chain_invalid', inquiryId, error: check.error }));
      // 链非法仍按末条重放修复（对账以事件流为准），但告警留痕
    }
    const { rows: cur } = await appPool.query(`SELECT funnel_stage, stage_entered_at FROM inquiry WHERE org_id=$1 AND id=$2`, [ORG_ID, inquiryId]);
    if (cur.length === 0) return false;
    const { rows: last } = await appPool.query(
      `SELECT to_stage, created_at FROM funnel_event WHERE org_id=$1 AND inquiry_id=$2 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [ORG_ID, inquiryId],
    );
    const projected = last.length > 0 ? { stage: last[0].to_stage as FunnelStageOrLost, enteredAt: new Date(last[0].created_at) } : { stage: 'S1' as FunnelStageOrLost, enteredAt: null };
    if (String(cur[0].funnel_stage) === String(projected.stage) && this.sameInstant(cur[0].stage_entered_at, projected.enteredAt)) {
      return false;
    }
    await tx(
      async (q) => {
        await q(`UPDATE inquiry SET funnel_stage=$2, stage_entered_at=$3 WHERE org_id=$1 AND id=$4`, [ORG_ID, projected.stage, projected.enteredAt, inquiryId]);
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
      `SELECT i.id, i.funnel_stage, e.to_stage AS expected
         FROM inquiry i
         JOIN LATERAL (
           SELECT to_stage, created_at FROM funnel_event
            WHERE inquiry_id=i.id ORDER BY created_at DESC, id DESC LIMIT 1
         ) e ON true
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.funnel_stage IS DISTINCT FROM e.to_stage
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

  /** 事件流只读（时间轴）。 */
  async listEvents(inquiryId: number): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, from_stage, to_stage, event_type, actor_user_id, reason, trace_id, created_at
         FROM funnel_event WHERE org_id=$1 AND inquiry_id=$2 ORDER BY created_at, id`,
      [ORG_ID, inquiryId],
    );
    return rows;
  }
}

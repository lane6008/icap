// 基础 BI 看板服务（WP-15 / M4-01/02/03、PRD 9.1）。
// 纪律：不新增第二套"触达/活动"事实表——所有指标从既有事实源派生：
//   inquiry（分级/漏斗/归属/入库锚点）+ inquiry_draft（首响·跟进发送留痕）+ quotation（报价发送）
//   + funnel_event（漏斗流量/对账回放）+ mv_funnel_stage（阶段存量派生聚合，非事实表）。
// 口径全部下沉 @icap/domain/analytics/metrics（纯函数、100% 单测）；本服务只负责加载行并喂入，
//   保证与 9.1 一致（首响达标/3 次跟进覆盖/成交周期中位+P90/赢单率含复核后 lost/报价→赢单率/漏斗/对账差异）。
import { Injectable, Logger } from '@nestjs/common';
import { appPool, ownerPool } from '@icap/db';
import {
  dealCycleStats,
  firstResponseStats,
  funnelStats,
  reconSummary,
  touchCoverageStats,
  quotationWinRate,
  winRateStats,
  type FirstResponseRow,
  type FunnelEventRow,
  type OutcomeRow,
  type ReconRow,
  type TouchRow,
} from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
// 阶段序（用于判定"进入 S4 及以后"）
const S4_PLUS = new Set(['S4', 'S5', 'S6', 'S7', 'S8']);

function windowStart(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d;
}

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger('analytics');

  constructor(private readonly calendar: CalendarService) {}

  /** 物化视图刷新（REFRESH ... CONCURRENTLY，看板延迟 ≤5 分钟；由调度/管理端触发）。 */
  async refresh(): Promise<{ refreshedAt: string }> {
    await ownerPool.query(`REFRESH MATERIALIZED VIEW CONCURRENTLY mv_funnel_stage`);
    const { rows } = await ownerPool.query(`SELECT now()::text AS t`);
    this.logger.log(JSON.stringify({ event: 'analytics_mv_refresh', at: rows[0].t }));
    return { refreshedAt: rows[0].t as string };
  }

  /** M4-01 漏斗：阶段存量（mv_funnel_stage）+ 统计期流量（funnel_event）+ 转化率 + 流失量。 */
  async funnel(sinceDays = 30): Promise<unknown> {
    const since = windowStart(sinceDays);
    const { rows: mv } = await appPool.query(`SELECT stage, stock FROM mv_funnel_stage WHERE org_id=$1`, [ORG_ID]);
    const currentStages: string[] = [];
    for (const r of mv) {
      const n = Number(r.stock) || 0;
      for (let i = 0; i < n; i++) currentStages.push(r.stage as string);
    }
    const { rows: ev } = await appPool.query(
      `SELECT to_stage FROM funnel_event WHERE org_id=$1 AND created_at >= $2`,
      [ORG_ID, since],
    );
    const events: FunnelEventRow[] = ev.map((r) => ({ toStage: r.to_stage as string }));
    return { since, stats: funnelStats(currentStages, events) };
  }

  /** M4-03 / 9.1 销售指标：首响达标率 · 3 次跟进覆盖率 · 赢单率 · 报价→赢单率 · 成交周期（中位+P90）。 */
  async sales(sinceDays = 90): Promise<unknown> {
    const since = windowStart(sinceDays);

    // 首响达标（仅计入的正式首响：已发送、非自动回执）
    const { rows: fr } = await appPool.query(
      `SELECT d.first_response_work_hours AS work_hours, i.level,
              (d.sent_at IS NOT NULL AND NOT d.auto_receipt) AS counted
         FROM inquiry_draft d JOIN inquiry i ON i.id = d.inquiry_id
        WHERE d.org_id=$1 AND d.deleted_at IS NULL AND i.deleted_at IS NULL
          AND d.kind='first_response' AND d.created_at >= $2`,
      [ORG_ID, since],
    );
    const firstRows: FirstResponseRow[] = fr.map((r) => ({
      level: r.level ?? null,
      workHours: r.work_hours == null ? null : Number(r.work_hours),
      counted: !!r.counted,
    }));

    // 3 次跟进覆盖（分母：进入 S4 及以后；分子：72h / 1 周 / 2 周档各有 ≥1 已发送跟进）
    const { rows: tc } = await appPool.query(
      `SELECT i.funnel_stage AS stage,
              BOOL_OR(d.kind='first_response' AND d.sent_at IS NOT NULL) AS d3,
              BOOL_OR(d.kind='followup_2' AND d.sent_at IS NOT NULL) AS d7,
              BOOL_OR(d.kind='followup_3' AND d.sent_at IS NOT NULL) AS d14
         FROM inquiry i LEFT JOIN inquiry_draft d ON d.inquiry_id = i.id AND d.deleted_at IS NULL
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.created_at >= $2
        GROUP BY i.id, i.funnel_stage`,
      [ORG_ID, since],
    );
    const touchRows: TouchRow[] = tc.map((r) => ({
      enteredS4Plus: S4_PLUS.has(r.stage as string),
      d3: !!r.d3,
      d7: !!r.d7,
      d14: !!r.d14,
    }));

    // 结果集（赢单率 / 报价→赢单率 / 成交周期）
    const { rows: oc } = await appPool.query(
      `SELECT i.id, i.funnel_stage AS stage, i.owner_person_id, i.created_at, i.stage_entered_at,
              EXISTS(SELECT 1 FROM quotation q WHERE q.inquiry_id = i.id AND q.deleted_at IS NULL) AS quoted,
              EXISTS(SELECT 1 FROM funnel_event fe WHERE fe.inquiry_id = i.id AND fe.to_stage='lost'
                       AND fe.reason IS NOT NULL AND btrim(fe.reason) <> '') AS lost_reviewed
         FROM inquiry i
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.created_at >= $2`,
      [ORG_ID, since],
    );
    const outcomeRows: OutcomeRow[] = oc.map((r) => ({
      claimed: r.owner_person_id != null,
      quoted: !!r.quoted,
      won: r.stage === 'S8',
      lost: r.stage === 'lost',
      lostReviewed: !!r.lost_reviewed,
    }));

    // 成交周期：won 询盘 入库 → S8 置位 的工作日数（工作日历基准，不用均值）
    const won = oc.filter((r) => r.stage === 'S8' && r.stage_entered_at);
    const wonWorkDays: number[] = [];
    for (const r of won) {
      const days = await this.calendar.workDaysBetween(new Date(r.created_at), new Date(r.stage_entered_at));
      wonWorkDays.push(days);
    }

    return {
      since,
      firstResponse: firstResponseStats(firstRows),
      touchCoverage: touchCoverageStats(touchRows),
      winRate: winRateStats(outcomeRows),
      quotationWinRate: quotationWinRate(outcomeRows),
      dealCycle: dealCycleStats(wonWorkDays),
    };
  }

  /** M4-02 每日对账差异看板（投影 vs 事件流回放；只读，不修复）。 */
  async recon(limit = 5000): Promise<unknown> {
    const { rows } = await appPool.query(
      `SELECT i.id, i.funnel_stage AS projected, COALESCE(e.to_stage, 'S1') AS replayed
         FROM inquiry i
         LEFT JOIN LATERAL (
           SELECT to_stage FROM funnel_event WHERE inquiry_id = i.id ORDER BY created_at DESC, id DESC LIMIT 1
         ) e ON true
        WHERE i.org_id=$1 AND i.deleted_at IS NULL
        LIMIT $2`,
      [ORG_ID, limit],
    );
    const reconRows: ReconRow[] = rows.map((r) => ({
      inquiryId: Number(r.id),
      projected: r.projected as string,
      replayed: r.replayed as string,
    }));
    return reconSummary(reconRows);
  }
}

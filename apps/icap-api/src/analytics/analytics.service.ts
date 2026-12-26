// 基础 BI 看板服务（WP-15 / M4-02/02/03、PRD 9.1）。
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
  countBy,
  topBuckets,
  orderBuckets,
  funnelOrder,
  levelOrder,
  bucketTimeSeries,
  histogram,
  histogramWithEdges,
  channelStats,
  dedupMergeStats,
  ownershipFlowStats,
  loadStats,
  approvalLatencyStats,
  extractMediaSpendRows,
  aggregateMarketingRoi,
  currentVsPrev,
  cumulativeReach,
  lostReasonBuckets,
  type DimensionBucket,
  type FirstResponseRow,
  type FunnelEventRow,
  type OutcomeRow,
  type ReconRow,
  type TouchRow,
  type ApprovalNodeTiming,
  type OwnershipFlowRow,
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

/** Record<key,count> → DimensionBucket[]（供 orderBuckets/topBuckets 复用）。 */
function toBuckets(rec: Record<string, number>): DimensionBucket[] {
  return Object.entries(rec).map(([key, value]) => ({ key, value: Number(value) || 0 }));
}
/** 数值安全转换：非有限 → null（散点/直方剔除脏值）。 */
function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
/** 金额保留两位（汇总展示用，避免浮点尾数）。 */
function round2(v: number): number {
  return Math.round(v * 100) / 100;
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

  /** M4-02 漏斗：阶段存量（mv_funnel_stage）+ 统计期流量（funnel_event）+ 转化率 + 流失量。 */
  async funnel(sinceDays = 30): Promise<unknown> {
    const since = windowStart(sinceDays);
    const { rows: mv } = await appPool.query(`SELECT stage, stock FROM mv_funnel_stage WHERE org_id=$1`, [ORG_ID]);
    const currentStages: string[] = [];
    for (const r of mv) {
      const n = Number(r.stock) || 0;
      for (let i = 0; i < n; i++) currentStages.push(r.stage as string);
    }
    const { rows: ev } = await appPool.query(
      `SELECT to_stage, event_type, reason, created_at FROM funnel_event WHERE org_id=$1 AND created_at >= $2`,
      [ORG_ID, since],
    );
    const events: FunnelEventRow[] = ev.map((r) => ({ toStage: r.to_stage as string }));
    const stats = funnelStats(currentStages, events);
    // —— 图表就绪追加（向后兼容：既有 { since, stats } 不变）——
    const order = funnelOrder();
    const stockBuckets = orderBuckets(toBuckets(stats.stock), order);
    const inflowBuckets = orderBuckets(toBuckets(stats.inflow), order);
    // 每日进入量（B5 堆叠面积）+ 分阶段明细
    const daily = bucketTimeSeries(ev, (r) => r.created_at, { bucket: 'day' });
    const dailyByStage = order
      .filter((s) => s !== 'lost')
      .map((stage) => ({
        stage,
        points: bucketTimeSeries(ev.filter((r) => r.to_stage === stage), (r) => r.created_at, { bucket: 'day' }),
      }));
    const conversionSeries = order
      .filter((s) => s !== 'lost')
      .map((stage) => ({ stage, rate: stats.conversion[stage] ?? null }));
    return {
      since,
      stats,
      stockBuckets,
      inflowBuckets,
      conversionSeries,
      reach: cumulativeReach(stats.inflow, order.filter((s) => s !== 'lost')),
      daily,
      dailyByStage,
      lostReasons: lostReasonBuckets(ev.filter((r) => r.to_stage === 'lost').map((r) => r.reason)),
    };
  }

  /** M4-04 / 9.1 销售指标：首响达标率 · 3 次跟进覆盖率 · 赢单率 · 报价→赢单率 · 成交周期（中位+P90）。 */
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
    const wonByWeek: { t: Date; d: number }[] = [];
    for (const r of won) {
      const days = await this.calendar.workDaysBetween(new Date(r.created_at), new Date(r.stage_entered_at));
      wonWorkDays.push(days);
      wonByWeek.push({ t: new Date(r.stage_entered_at), d: days });
    }

    // —— 图表就绪追加：报价维度 / 背调灯色 / 审批时效 / 首响分布 / 成交周期周均 ——
    const { rows: qt } = await appPool.query(
      `SELECT status, approval_tier, incoterm, amount_usd, currency FROM quotation
        WHERE org_id=$1 AND deleted_at IS NULL AND created_at >= $2`,
      [ORG_ID, since],
    );
    const amounts = qt.map((r) => num(r.amount_usd)).filter((v): v is number => v !== null);
    const { rows: bg } = await appPool.query(
      `SELECT light, scheme, redline FROM background_report
        WHERE org_id=$1 AND created_at >= $2`,
      [ORG_ID, since],
    );
    const { rows: an } = await appPool.query(
      `SELECT status, decided_at, sla_deadline, created_at FROM approval_node
        WHERE org_id=$1 AND created_at >= $2`,
      [ORG_ID, since],
    );
    const nowMs = Date.now();
    const nodeTimings: ApprovalNodeTiming[] = an.map((r) => ({
      // eslint-disable-next-line icap/no-raw-time-constants -- 3600000 为墙钟毫秒→小时的单位换算（审批节点耗时/剩余），非业务 SLA 工作日历计时
      decidedHours: r.decided_at ? (new Date(r.decided_at).getTime() - new Date(r.created_at).getTime()) / 3600000 : null,
      // eslint-disable-next-line icap/no-raw-time-constants -- 同上：sla_deadline 为墙钟时刻，差值换算成小时展示，不涉工作日历
      slaRemainingHours: r.sla_deadline ? (new Date(r.sla_deadline).getTime() - nowMs) / 3600000 : null,
    }));

    return {
      since,
      firstResponse: firstResponseStats(firstRows),
      touchCoverage: touchCoverageStats(touchRows),
      winRate: winRateStats(outcomeRows),
      quotationWinRate: quotationWinRate(outcomeRows),
      dealCycle: dealCycleStats(wonWorkDays),
      // 新增图表就绪键
      firstResponseHistogram: histogramWithEdges(firstRows.filter((r) => r.counted && r.workHours != null).map((r) => r.workHours!), [0, 4, 8, 12, 24, 48]),
      amountHistogram: histogram(amounts, 5),
      amountStats: { count: amounts.length, sum: round2(amounts.reduce((s, v) => s + v, 0)), min: amounts.length ? Math.min(...amounts) : null, max: amounts.length ? Math.max(...amounts) : null },
      quotationStatus: countBy(qt, (r) => r.status),
      approvalTier: countBy(qt, (r) => r.approval_tier),
      incoterm: countBy(qt, (r) => r.incoterm),
      backgroundLight: countBy(bg, (r) => r.light),
      backgroundScheme: countBy(bg, (r) => r.scheme),
      redlineCount: bg.filter((r) => !!r.redline).length,
      approvalLatency: approvalLatencyStats(nodeTimings),
      dealCycleWeekly: bucketTimeSeries(wonByWeek, (r) => r.t, { bucket: 'week', valueFn: (r) => r.d }),
    };
  }

  /** M4-03 每日对账差异看板（投影 vs 事件流回放；只读，不修复）。 */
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

  /**
   * 区间统计快照（[from,to)）：供 overview 本期/上期环比使用。口径与 sales() 一致，
   * 仅时间窗有界，不另立定义（赢单率含复核后 lost / 首响达标 / 3 次跟进覆盖）。
   */
  private async windowStats(from: Date, to: Date) {
    const { rows: inq } = await appPool.query(
      `SELECT i.funnel_stage AS stage, i.owner_person_id,
              EXISTS(SELECT 1 FROM quotation q WHERE q.inquiry_id = i.id AND q.deleted_at IS NULL) AS quoted,
              EXISTS(SELECT 1 FROM funnel_event fe WHERE fe.inquiry_id = i.id AND fe.to_stage='lost'
                       AND fe.reason IS NOT NULL AND btrim(fe.reason) <> '') AS lost_reviewed
         FROM inquiry i
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.created_at >= $2 AND i.created_at < $3`,
      [ORG_ID, from, to],
    );
    const outcomes: OutcomeRow[] = inq.map((r) => ({
      claimed: r.owner_person_id != null,
      quoted: !!r.quoted,
      won: r.stage === 'S8',
      lost: r.stage === 'lost',
      lostReviewed: !!r.lost_reviewed,
    }));
    const { rows: fr } = await appPool.query(
      `SELECT d.first_response_work_hours AS work_hours, i.level,
              (d.sent_at IS NOT NULL AND NOT d.auto_receipt) AS counted
         FROM inquiry_draft d JOIN inquiry i ON i.id = d.inquiry_id
        WHERE d.org_id=$1 AND d.deleted_at IS NULL AND i.deleted_at IS NULL
          AND d.kind='first_response' AND d.created_at >= $2 AND d.created_at < $3`,
      [ORG_ID, from, to],
    );
    const firstRows: FirstResponseRow[] = fr.map((r) => ({
      level: r.level ?? null,
      workHours: r.work_hours == null ? null : Number(r.work_hours),
      counted: !!r.counted,
    }));
    const { rows: tc } = await appPool.query(
      `SELECT i.funnel_stage AS stage,
              BOOL_OR(d.kind='first_response' AND d.sent_at IS NOT NULL) AS d3,
              BOOL_OR(d.kind='followup_2' AND d.sent_at IS NOT NULL) AS d7,
              BOOL_OR(d.kind='followup_3' AND d.sent_at IS NOT NULL) AS d14
         FROM inquiry i LEFT JOIN inquiry_draft d ON d.inquiry_id = i.id AND d.deleted_at IS NULL
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.created_at >= $2 AND i.created_at < $3
        GROUP BY i.id, i.funnel_stage`,
      [ORG_ID, from, to],
    );
    const touchRows: TouchRow[] = tc.map((r) => ({
      enteredS4Plus: S4_PLUS.has(r.stage as string),
      d3: !!r.d3,
      d7: !!r.d7,
      d14: !!r.d14,
    }));
    const { rows: qt } = await appPool.query(
      `SELECT amount_usd FROM quotation WHERE org_id=$1 AND deleted_at IS NULL AND created_at >= $2 AND created_at < $3`,
      [ORG_ID, from, to],
    );
    const amounts = qt.map((r) => num(r.amount_usd)).filter((v): v is number => v !== null);
    return {
      validInquiry: inq.length,
      enteredS4plus: inq.filter((r) => S4_PLUS.has(r.stage as string)).length,
      wonCount: inq.filter((r) => r.stage === 'S8').length,
      quotationCount: qt.length,
      quoteAmount: round2(amounts.reduce((s, v) => s + v, 0)),
      winRate: winRateStats(outcomes).rate,
      firstResponseRate: firstResponseStats(firstRows).rate,
      touchRate: touchCoverageStats(touchRows).rate,
    };
  }

  /** M4 经营总览（新增）：KPI + 周趋势 + 存量/分级/渠道/国别/RFM/价值分层 + 指标一览表（环比）。 */
  async overview(sinceDays = 30): Promise<unknown> {
    const since = windowStart(sinceDays);
    const prevSince = windowStart(sinceDays * 2);
    const now = new Date();
    const cur = await this.windowStats(since, now);
    const prev = await this.windowStats(prevSince, since);

    // 分布维度（当前窗口内入库询盘）
    const { rows: inq } = await appPool.query(
      `SELECT level, channel, elements FROM inquiry WHERE org_id=$1 AND deleted_at IS NULL AND created_at >= $2`,
      [ORG_ID, since],
    );
    const levelBuckets = orderBuckets(countBy(inq, (r) => r.level), levelOrder());
    const channelBuckets = topBuckets(countBy(inq, (r) => r.channel), 10);
    const destinationBuckets = topBuckets(countBy(inq, (r) => (r.elements as Record<string, unknown> | null)?.destination as string | null), 8, 'other');

    // 阶段存量（mv_funnel_stage）
    const { rows: mv } = await appPool.query(`SELECT stage, stock FROM mv_funnel_stage WHERE org_id=$1`, [ORG_ID]);
    const stockBuckets = orderBuckets(mv.map((r) => ({ key: r.stage as string, value: Number(r.stock) || 0 })), funnelOrder());

    // 漏斗周趋势（A2）：入漏斗→S1 / 推进 move / 输单→lost
    const { rows: ev } = await appPool.query(
      `SELECT to_stage, event_type, created_at FROM funnel_event WHERE org_id=$1 AND created_at >= $2`,
      [ORG_ID, since],
    );
    const funnelTrend = {
      inflow: bucketTimeSeries(ev.filter((r) => r.to_stage === 'S1'), (r) => r.created_at, { bucket: 'week' }),
      move: bucketTimeSeries(ev.filter((r) => r.event_type === 'move'), (r) => r.created_at, { bucket: 'week' }),
      lost: bucketTimeSeries(ev.filter((r) => r.to_stage === 'lost'), (r) => r.created_at, { bucket: 'week' }),
    };

    // 客户 RFM 散点 / 价值分层
    const { rows: cust } = await appPool.query(
      `SELECT rfm, value_tier FROM customer WHERE org_id=$1 AND deleted_at IS NULL AND rfm IS NOT NULL`,
      [ORG_ID],
    );
    const rfm = cust
      .map((r) => {
        const o = (r.rfm ?? {}) as Record<string, unknown>;
        return {
          frequency: num(o.frequency),
          monetaryUsd: num(o.monetary_usd),
          recencyDays: num(o.recency_days),
          valueTier: (r.value_tier as string) ?? 'unknown',
        };
      })
      .filter((p) => p.frequency !== null && p.monetaryUsd !== null);
    const valueTierBuckets = countBy(cust, (r) => r.value_tier);

    // 待办 / 待确认（非时间窗，全局存量）
    const { rows: rq } = await appPool.query(`SELECT COUNT(*)::int AS n FROM review_queue WHERE org_id=$1 AND closed_at IS NULL`, [ORG_ID]);
    const { rows: ad } = await appPool.query(`SELECT COUNT(*)::int AS n FROM advisory WHERE org_id=$1 AND status='pending'`, [ORG_ID]);
    const reviewPending = Number(rq[0]?.n) || 0;
    const advisoryPending = Number(ad[0]?.n) || 0;

    const metrics = [
      { key: 'validInquiry', label: '有效询盘', ...currentVsPrev(cur.validInquiry, prev.validInquiry) },
      { key: 'enteredS4plus', label: '进入 S4+', ...currentVsPrev(cur.enteredS4plus, prev.enteredS4plus) },
      { key: 'quotationCount', label: '报价单数', ...currentVsPrev(cur.quotationCount, prev.quotationCount) },
      { key: 'quoteAmount', label: '报价金额 USD', ...currentVsPrev(cur.quoteAmount, prev.quoteAmount) },
      { key: 'wonCount', label: '赢单数', ...currentVsPrev(cur.wonCount, prev.wonCount) },
      { key: 'winRate', label: '赢单率', ...currentVsPrev(cur.winRate, prev.winRate) },
      { key: 'firstResponseRate', label: '首响达标率', ...currentVsPrev(cur.firstResponseRate, prev.firstResponseRate) },
      { key: 'touchRate', label: '跟进覆盖率', ...currentVsPrev(cur.touchRate, prev.touchRate) },
      { key: 'reviewPending', label: '待办队列', ...currentVsPrev(reviewPending, null) },
      { key: 'advisoryPending', label: '待确认建议卡', ...currentVsPrev(advisoryPending, null) },
    ];

    return {
      since,
      kpi: {
        validInquiry: cur.validInquiry,
        enteredS4plus: cur.enteredS4plus,
        quotationCount: cur.quotationCount,
        quoteAmount: cur.quoteAmount,
        wonCount: cur.wonCount,
        winRate: cur.winRate,
        firstResponseRate: cur.firstResponseRate,
        touchRate: cur.touchRate,
        reviewPending,
        advisoryPending,
      },
      funnelTrend,
      stockBuckets,
      levelBuckets,
      channelBuckets,
      destinationBuckets,
      rfm,
      valueTierBuckets,
      metrics,
    };
  }

  /** M4-01 / M4-03 市场媒体投放 ROI：读取外部资料库「渠道投放与费用」分类表格，不读知识库。 */
  async marketingRoi(sinceDays = 30, platform?: string): Promise<unknown> {
    const days = Number.isInteger(sinceDays) && sinceDays > 0 ? Math.min(sinceDays, 3650) : 30;
    const now = new Date();
    const since = windowStart(days);
    const { rows } = await appPool.query(
      `SELECT id, name, rows FROM external_bi_dataset
        WHERE org_id=$1 AND category='channel_cost' AND data_kind='table' AND deleted_at IS NULL
        ORDER BY id ASC`,
      [ORG_ID],
    );
    const records = rows.flatMap((r) =>
      extractMediaSpendRows(Array.isArray(r.rows) ? (r.rows as Record<string, unknown>[]) : []),
    );
    const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const summary = aggregateMarketingRoi(records, {
      startMonth: ym(since),
      endMonth: ym(now),
      platform: platform?.trim() || null,
      trendMonths: 12,
    });
    return {
      sinceDays: days,
      ...summary,
      source: {
        datasetCount: rows.length,
        datasetNames: rows.map((r) => String(r.name)),
        windowStart: since.toISOString().slice(0, 10),
        windowEnd: now.toISOString().slice(0, 10),
      },
    };
  }

  /** M4-03 运营统计（新增）：渠道线索/有效/拦截 · 三道关 · 采集源健康 · 入库趋势 · 查重合并 · 归属流转 · 待办分布。 */
  async channels(sinceDays = 90): Promise<unknown> {
    const since = windowStart(sinceDays);
    const { rows: raw } = await appPool.query(
      `SELECT channel, triage_filter, triage_extract, triage_dedup, received_at, ingested_at
         FROM inquiry_raw WHERE org_id=$1 AND ingested_at >= $2`,
      [ORG_ID, since],
    );
    const chAgg = new Map<string, { leads: number; valid: number }>();
    for (const r of raw) {
      const c = r.channel as string;
      const cur = chAgg.get(c) ?? { leads: 0, valid: 0 };
      cur.leads++;
      if (String((r.triage_filter as Record<string, unknown> | null)?.valid) === 'true') cur.valid++;
      chAgg.set(c, cur);
    }
    const channelRows = [...chAgg.entries()].map(([channel, v]) => ({ channel, leads: v.leads, valid: v.valid }));
    const gateDecided = (key: 'triage_filter' | 'triage_extract' | 'triage_dedup') => {
      const decided = raw.filter((r) => r[key] != null).length;
      return { decided, pending: raw.length - decided };
    };
    const gates = {
      filter: gateDecided('triage_filter'),
      extract: gateDecided('triage_extract'),
      dedup: gateDecided('triage_dedup'),
    };
    const interceptCategories = countBy(
      raw.map((r) => (r.triage_filter as Record<string, unknown> | null)?.category).filter((x): x is string => x != null),
      (x) => x,
    );
    const dedup = dedupMergeStats(raw.map((r) => (r.triage_dedup as Record<string, unknown> | null)?.decision as string | null | undefined));
    const dailyIngest = bucketTimeSeries(raw, (r) => r.received_at, { bucket: 'day' });
    const dailyIngested = bucketTimeSeries(raw, (r) => r.ingested_at, { bucket: 'day' });

    const { rows: cs } = await appPool.query(
      `SELECT health, region, access_mode FROM collection_source WHERE org_id=$1 AND deleted_at IS NULL`,
      [ORG_ID],
    );
    const nowMs = Date.now();
    const { rows: own } = await appPool.query(
      `SELECT sea, owner_source, recycled_at, protection_end FROM ownership WHERE org_id=$1 AND deleted_at IS NULL`,
      [ORG_ID],
    );
    const ownRows: OwnershipFlowRow[] = own.map((r) => ({
      sea: r.sea as string,
      ownerSource: (r.owner_source as string) ?? null,
      recycled: r.recycled_at != null,
      underProtection: r.protection_end ? new Date(r.protection_end).getTime() > nowMs : false,
    }));

    const { rows: rq } = await appPool.query(`SELECT queue_type, priority, closed_at FROM review_queue WHERE org_id=$1`, [ORG_ID]);

    return {
      since,
      channels: channelStats(channelRows),
      gates,
      interceptCategories,
      dedup,
      dailyIngest,
      dailyIngested,
      sourceHealth: countBy(cs, (r) => r.health),
      sourceRegion: countBy(cs, (r) => r.region),
      sourceAccessMode: countBy(cs, (r) => r.access_mode),
      ownership: ownershipFlowStats(ownRows),
      queueTypes: countBy(rq, (r) => r.queue_type),
      queueOpen: countBy(rq.filter((r) => r.closed_at == null), (r) => r.queue_type),
      queuePriority: countBy(rq, (r) => String(r.priority)),
      totals: { raw: raw.length, sources: cs.length, queue: rq.length },
    };
  }

  /** M4-04 人员统计（新增）：人均持有/负载/赢单率/报价→赢单/跟进覆盖（未认领不入）。 */
  async people(sinceDays = 90): Promise<unknown> {
    const since = windowStart(sinceDays);
    const { rows: inq } = await appPool.query(
      `SELECT i.owner_person_id AS pid, i.funnel_stage AS stage,
              EXISTS(SELECT 1 FROM quotation q WHERE q.inquiry_id = i.id AND q.deleted_at IS NULL) AS quoted,
              EXISTS(SELECT 1 FROM funnel_event fe WHERE fe.inquiry_id = i.id AND fe.to_stage='lost'
                       AND fe.reason IS NOT NULL AND btrim(fe.reason) <> '') AS lost_reviewed
         FROM inquiry i
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.owner_person_id IS NOT NULL AND i.created_at >= $2`,
      [ORG_ID, since],
    );
    const { rows: tc } = await appPool.query(
      `SELECT i.owner_person_id AS pid, i.funnel_stage AS stage,
              BOOL_OR(d.kind='first_response' AND d.sent_at IS NOT NULL) AS d3,
              BOOL_OR(d.kind='followup_2' AND d.sent_at IS NOT NULL) AS d7,
              BOOL_OR(d.kind='followup_3' AND d.sent_at IS NOT NULL) AS d14
         FROM inquiry i LEFT JOIN inquiry_draft d ON d.inquiry_id = i.id AND d.deleted_at IS NULL
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.owner_person_id IS NOT NULL AND i.created_at >= $2
        GROUP BY i.id, i.owner_person_id, i.funnel_stage`,
      [ORG_ID, since],
    );
    const { rows: caps } = await appPool.query(
      `SELECT person_id, load_cap FROM assign_profile WHERE org_id=$1 AND deleted_at IS NULL`,
      [ORG_ID],
    );
    const capsByPerson: Record<number, number> = {};
    for (const c of caps) capsByPerson[Number(c.person_id)] = Number(c.load_cap);

    const outcomeByPerson = new Map<number, OutcomeRow[]>();
    for (const r of inq) {
      const pid = Number(r.pid);
      const arr = outcomeByPerson.get(pid) ?? [];
      arr.push({ claimed: true, quoted: !!r.quoted, won: r.stage === 'S8', lost: r.stage === 'lost', lostReviewed: !!r.lost_reviewed });
      outcomeByPerson.set(pid, arr);
    }
    const touchByPerson = new Map<number, TouchRow[]>();
    for (const r of tc) {
      const pid = Number(r.pid);
      const arr = touchByPerson.get(pid) ?? [];
      arr.push({ enteredS4Plus: S4_PLUS.has(r.stage as string), d3: !!r.d3, d7: !!r.d7, d14: !!r.d14 });
      touchByPerson.set(pid, arr);
    }
    const pids = [...outcomeByPerson.keys()];
    const { rows: persons } = await appPool.query(`SELECT id, real_name FROM person WHERE id = ANY($1::bigint[])`, [pids]);
    const nameById = new Map<number, string>(persons.map((p) => [Number(p.id), p.real_name as string]));

    const ownedList = pids.map((pid) => ({ personId: pid, owned: outcomeByPerson.get(pid)!.length }));
    const loads = loadStats(ownedList, capsByPerson);
    const loadByPerson = new Map(loads.map((l) => [l.personId, l]));

    const rows = pids
      .map((pid) => {
        const wr = winRateStats(outcomeByPerson.get(pid)!);
        const qw = quotationWinRate(outcomeByPerson.get(pid)!);
        const tch = touchCoverageStats(touchByPerson.get(pid) ?? []);
        const l = loadByPerson.get(pid)!;
        return {
          personId: pid,
          name: nameById.get(pid) ?? `#${pid}`,
          owned: l.owned,
          won: wr.numerator,
          winRate: wr.rate,
          quotationWinRate: qw.rate,
          touchRate: tch.rate,
          loadCap: l.loadCap,
          loadRate: l.loadRate,
          overloaded: l.overloaded,
        };
      })
      .sort((a, b) => (b.winRate ?? -1) - (a.winRate ?? -1) || b.owned - a.owned);

    return { since, rows };
  }
}

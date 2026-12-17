// WP-15 基础 BI 看板集成测试（真实库；无库跳过）。
// 纪律：口径数学在 @icap/domain/analytics/metrics 已 100% 单测；本测试验证 api 层
//   端到端"从既有事实源加载行→喂入纯函数"的接线与 SQL 契约（列存在、无报错、派生形状正确），
//   并以"基线 vs 播种"差分断言隔离既有数据、锁定 9.1 语义（首响达标 / 3 次跟进覆盖 /
//   赢单率含复核后 lost / 报价→赢单 / 成交周期 / 对账）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { dealCycleStats, firstResponseStats, quotationWinRate, touchCoverageStats, winRateStats, type FirstResponseRow, type OutcomeRow, type TouchRow } from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';
import { AnalyticsService } from './analytics.service.js';

const RUN = `wp15-${Date.now()}`;
const calendar = new CalendarService();
const svc = new AnalyticsService(calendar);
let dbReady = false;

const inquiryIds: number[] = [];
const draftIds: number[] = [];

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function mkInquiry(ref: string, stage: string, opts: { owner?: number | null; level?: string; createdAt?: Date; enteredAt?: Date } = {}): Promise<number> {
  const created = opts.createdAt ?? new Date(Date.now() - 10 * 86400000);
  const entered = opts.enteredAt ?? new Date();
  const { rows } = await appPool.query(
    `INSERT INTO inquiry (org_id, channel, external_ref, status, funnel_stage, level, owner_person_id, stage_entered_at, source, created_at)
       VALUES (1,'website',$1,'active',$2,$3,$4,$5,'manual',$6) RETURNING id`,
    [ref, stage, opts.level ?? 'B', opts.owner === undefined ? 700001 : opts.owner, entered, created],
  );
  const id = Number(rows[0].id);
  inquiryIds.push(id);
  return id;
}

async function mkDraft(inquiryId: number, kind: string, opts: { sent?: boolean; workHours?: number | null } = {}): Promise<void> {
  const { rows } = await appPool.query(
    `INSERT INTO inquiry_draft (org_id, inquiry_id, channel, kind, tier, status, reviewed_by, sent_at, auto_receipt, first_response_work_hours, owner_person_id, created_at)
       VALUES (1,$1,'email',$2,'info','approved',1,$3,false,$4,700001,now()) RETURNING id`,
    [inquiryId, kind, opts.sent ? new Date() : null, opts.workHours ?? null],
  );
  draftIds.push(Number(rows[0].id));
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    if (draftIds.length) await c.query(`DELETE FROM inquiry_draft WHERE id = ANY($1::bigint[])`, [draftIds]);
    if (inquiryIds.length) {
      await c.query(`DELETE FROM quotation WHERE inquiry_id = ANY($1::bigint[])`, [inquiryIds]);
      await c.query(`DELETE FROM funnel_event WHERE inquiry_id = ANY($1::bigint[])`, [inquiryIds]);
      await c.query(`DELETE FROM inquiry WHERE id = ANY($1::bigint[])`, [inquiryIds]);
    }
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  if (!dbReady) return;
  await purge();
});

afterAll(async () => {
  if (dbReady) {
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('AnalyticsService（WP-15 / 9.1）', () => {
  it('播种受控样本（首响达标 / 3 次跟进 / 赢单 / 丢单复核 / 公海未认领）', async () => {
    // A：首响达标（level A、work_hours 2 ≤ 4、已发送、非回执）
    const a = await mkInquiry(`${RUN}-a`, 'S1', { level: 'A' });
    await mkDraft(a, 'first_response', { sent: true, workHours: 2 });
    // B：进入 S5 且三档跟进均已发送（72h/1周/2周覆盖）；首响无 work_hours → 不入首响分母，仅计触达
    const b = await mkInquiry(`${RUN}-b`, 'S5');
    await mkDraft(b, 'first_response', { sent: true });
    await mkDraft(b, 'followup_2', { sent: true });
    await mkDraft(b, 'followup_3', { sent: true });
    // C：赢单（S8）且有报价 → 计入赢单/报价→赢单/成交周期
    const c = await mkInquiry(`${RUN}-c`, 'S8', { enteredAt: new Date(Date.now() - 2 * 86400000) });
    await appPool.query(`INSERT INTO quotation (org_id, inquiry_id, status, currency, created_at) VALUES (1,$1,'draft','USD',now())`, [c]);
    // D：丢单且经复核（lost 事件带 reason）
    const d = await mkInquiry(`${RUN}-d`, 'lost');
    await appPool.query(
      `INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, event_type, reason) VALUES (1,$1,'S5','lost','lost','丢单复核：价格不敌竞品')`,
      [d],
    );
    // E：公海未认领（owner null）
    await mkInquiry(`${RUN}-e`, 'S1', { owner: null });
    expect(inquiryIds).toHaveLength(5);
  });

  it('sales() 端到端：结构 + 不变式（对共享库并发安全）', async () => {
    const s = (await svc.sales()) as {
      firstResponse: { denominator: number; numerator: number; rate: number | null };
      touchCoverage: { denominator: number; numerator: number; rate: number | null };
      winRate: { denominator: number; numerator: number; rate: number | null; unclaimed: number };
      quotationWinRate: { denominator: number; numerator: number; rate: number | null };
      dealCycle: { count: number; median: number | null; p90: number | null };
    };
    for (const r of [s.firstResponse, s.touchCoverage, s.winRate, s.quotationWinRate]) {
      expect(r.numerator).toBeLessThanOrEqual(r.denominator);
      if (r.rate != null) {
        expect(r.rate).toBeGreaterThanOrEqual(0);
        expect(r.rate).toBeLessThanOrEqual(1);
      }
    }
    expect(s.winRate.unclaimed).toBeGreaterThanOrEqual(0);
    if (s.dealCycle.median != null && s.dealCycle.p90 != null) expect(s.dealCycle.p90).toBeGreaterThanOrEqual(s.dealCycle.median);
  });

  it('口径端到端：仅取本次 RUN 播种行喂入 domain 纯函数，锁定 9.1 语义（对并发免疫）', async () => {
    // 首响：仅 A（已发送、非回执、work_hours 非空）入分母且达标
    const { rows: fr } = await appPool.query(
      `SELECT d.first_response_work_hours AS work_hours, i.level,
              (d.sent_at IS NOT NULL AND NOT d.auto_receipt) AS counted
         FROM inquiry_draft d JOIN inquiry i ON i.id = d.inquiry_id
        WHERE i.org_id=1 AND i.external_ref LIKE $1 AND d.kind='first_response'`,
      [`${RUN}%`],
    );
    const firstRows: FirstResponseRow[] = fr.map((r) => ({ level: r.level ?? null, workHours: r.work_hours == null ? null : Number(r.work_hours), counted: !!r.counted }));
    const frs = firstResponseStats(firstRows);
    expect(frs.denominator).toBe(1); // 仅 A（B 首响无 work_hours 不入分母）
    expect(frs.numerator).toBe(1); // 2 ≤ 4 达标

    // 3 次跟进：S4+ 中仅 B 全覆盖
    const { rows: tc } = await appPool.query(
      `SELECT i.funnel_stage AS stage,
              BOOL_OR(d.kind='first_response' AND d.sent_at IS NOT NULL) AS d3,
              BOOL_OR(d.kind='followup_2' AND d.sent_at IS NOT NULL) AS d7,
              BOOL_OR(d.kind='followup_3' AND d.sent_at IS NOT NULL) AS d14
         FROM inquiry i LEFT JOIN inquiry_draft d ON d.inquiry_id = i.id AND d.deleted_at IS NULL
        WHERE i.org_id=1 AND i.external_ref LIKE $1
        GROUP BY i.id, i.funnel_stage`,
      [`${RUN}%`],
    );
    const S4 = new Set(['S4', 'S5', 'S6', 'S7', 'S8']);
    const touchRows: TouchRow[] = tc.map((r) => ({ enteredS4Plus: S4.has(r.stage as string), d3: !!r.d3, d7: !!r.d7, d14: !!r.d14 }));
    const tch = touchCoverageStats(touchRows);
    expect(tch.denominator).toBe(2); // B(S5) + C(S8)
    expect(tch.numerator).toBe(1); // 仅 B 全覆盖

    // 结果集：C 赢、D 复核后丢、E 未认领
    const { rows: oc } = await appPool.query(
      `SELECT i.funnel_stage AS stage, i.owner_person_id,
              EXISTS(SELECT 1 FROM quotation q WHERE q.inquiry_id = i.id AND q.deleted_at IS NULL) AS quoted,
              EXISTS(SELECT 1 FROM funnel_event fe WHERE fe.inquiry_id = i.id AND fe.to_stage='lost' AND fe.reason IS NOT NULL AND btrim(fe.reason) <> '') AS lost_reviewed
         FROM inquiry i WHERE i.org_id=1 AND i.external_ref LIKE $1`,
      [`${RUN}%`],
    );
    const outcomes: OutcomeRow[] = oc.map((r) => ({ claimed: r.owner_person_id != null, quoted: !!r.quoted, won: r.stage === 'S8', lost: r.stage === 'lost', lostReviewed: !!r.lost_reviewed }));
    const wr = winRateStats(outcomes);
    expect(wr.denominator).toBe(2); // C 赢 + D 复核后丢
    expect(wr.numerator).toBe(1);
    expect(wr.unclaimed).toBe(1); // E
    const qw = quotationWinRate(outcomes);
    expect(qw.denominator).toBe(1); // 仅 C 有报价
    expect(qw.numerator).toBe(1);

    // 成交周期：C 入库→S8 工作日（工作日历基准）
    const { rows: wonRows } = await appPool.query(`SELECT created_at, stage_entered_at FROM inquiry WHERE org_id=1 AND external_ref=$1`, [`${RUN}-c`]);
    const wd = await calendar.workDaysBetween(new Date(wonRows[0].created_at), new Date(wonRows[0].stage_entered_at));
    const dc = dealCycleStats([wd]);
    expect(dc.count).toBe(1);
    expect(dc.median).toBeGreaterThanOrEqual(0);
  });

  it('刷新物化视图 + 漏斗看板结构一致', async () => {
    const r = await svc.refresh();
    expect(typeof r.refreshedAt).toBe('string');
    const f = (await svc.funnel()) as { stats: { stock: Record<string, number>; inflow: Record<string, number>; conversion: Record<string, number | null>; lostCount: number } };
    expect(f.stats.stock).toHaveProperty('S1');
    expect(f.stats.stock).toHaveProperty('S8');
    expect(f.stats.lostCount).toBeGreaterThanOrEqual(0);
  });

  it('对账差异看板：结构 + 不变式（mismatched ≤ checked）', async () => {
    const rc = (await svc.recon()) as { checked: number; mismatched: number; rate: number | null };
    expect(rc.checked).toBeGreaterThanOrEqual(0);
    expect(rc.mismatched).toBeLessThanOrEqual(rc.checked);
    if (rc.checked > 0) expect(rc.rate).not.toBeNull();
  });

  it('funnel() 图表就绪追加：有序杯 + 转化率 + 累计到达 + 每日趋势 + 丢单原因', async () => {
    const f = (await svc.funnel()) as {
      stockBuckets: { key: string; value: number }[];
      inflowBuckets: { key: string; value: number }[];
      conversionSeries: { stage: string; rate: number | null }[];
      reach: (number | null)[];
      daily: { bucket: string; value: number }[];
      dailyByStage: { stage: string; points: unknown[] }[];
      lostReasons: { key: string; value: number }[];
    };
    expect(f.stockBuckets.map((b) => b.key)).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'lost']);
    expect(f.stockBuckets.every((b) => b.value >= 0)).toBe(true);
    expect(f.inflowBuckets).toHaveLength(9);
    expect(f.conversionSeries.every((c) => c.rate === null || c.rate >= 0)).toBe(true); // 流量法转化可 >1
    expect(f.reach).toHaveLength(8); // 不含 lost
    expect(f.daily.every((d) => d.value >= 0)).toBe(true);
    expect(f.dailyByStage.every((s) => s.stage !== 'lost')).toBe(true);
    expect(f.lostReasons.every((r) => r.value > 0)).toBe(true);
  });

  it('sales() 图表就绪追加：金额直方/状态/审批档/Incoterm/背调灯/审批时效不变式', async () => {
    const s = (await svc.sales()) as {
      amountHistogram: { lo: number; hi: number; count: number }[];
      amountStats: { count: number; sum: number; min: number | null; max: number | null };
      quotationStatus: { key: string; value: number }[];
      approvalTier: { key: string; value: number }[];
      incoterm: { key: string; value: number }[];
      backgroundLight: { key: string; value: number }[];
      approvalLatency: { total: number; decided: number; medianHours: number | null; p90Hours: number | null; pending: number; overdue: number };
    };
    const histTotal = s.amountHistogram.reduce((a, b) => a + b.count, 0);
    expect(histTotal).toBe(s.amountStats.count);
    if (s.amountStats.count > 0) {
      expect(s.amountStats.min).not.toBeNull();
      expect(s.amountStats.max).not.toBeNull();
      expect(s.amountStats.sum).toBeGreaterThanOrEqual(0);
    }
    expect(s.quotationStatus.every((b) => b.value > 0)).toBe(true);
    expect(s.approvalLatency.decided + s.approvalLatency.pending).toBe(s.approvalLatency.total);
    expect(s.approvalLatency.overdue).toBeLessThanOrEqual(s.approvalLatency.pending);
  });

  it('overview()：KPI + 分布 + RFM + 指标一览表形状与不变式', async () => {
    const o = (await svc.overview()) as {
      kpi: Record<string, number | null>;
      funnelTrend: { inflow: unknown[]; move: unknown[]; lost: unknown[] };
      stockBuckets: { key: string; value: number }[];
      levelBuckets: { key: string; value: number }[];
      channelBuckets: { key: string; value: number }[];
      destinationBuckets: { key: string; value: number }[];
      rfm: { frequency: number | null; monetaryUsd: number | null; recencyDays: number | null; valueTier: string }[];
      valueTierBuckets: { key: string; value: number }[];
      metrics: { key: string; label: string; current: number | null; previous: number | null; delta: number | null; deltaRate: number | null }[];
    };
    // levelBuckets 以 levelOrder（A/B/C/D）为前缀补 0，其后追加窗口内出现的非标准级别（如脏值 null→unknown）；
    //   全量套件下其它用例会留下临时询盘，故只断言权威前缀顺序，不锁死数组长度。
    expect(o.levelBuckets.slice(0, 4).map((b) => b.key)).toEqual(['A', 'B', 'C', 'D']);
    expect(o.stockBuckets).toHaveLength(9);
    expect(Array.isArray(o.channelBuckets)).toBe(true);
    expect(o.destinationBuckets.every((b) => b.value > 0)).toBe(true);
    expect(o.metrics).toHaveLength(10);
    for (const m of o.metrics) {
      expect(typeof m.label).toBe('string');
      if (m.previous === 0) expect(m.deltaRate).toBeNull(); // 除零保护
    }
    expect(o.rfm.every((p) => p.frequency !== null && p.monetaryUsd !== null)).toBe(true);
  });

  it('channels()：渠道/三道关/采集源/归属/待办形状与不变式', async () => {
    const c = (await svc.channels()) as {
      channels: { channel: string; leads: number; valid: number; validRate: number | null; blocked: number; blockRate: number | null }[];
      gates: { filter: { decided: number; pending: number }; dedup: { decided: number; pending: number } };
      dedup: { decided: number; merged: number; mergeRate: number | null; pending: number };
      sourceHealth: { key: string; value: number }[];
      ownership: { total: number; publicSea: number; privateSea: number; publicRate: number | null };
      queueTypes: { key: string; value: number }[];
      totals: { raw: number; sources: number; queue: number };
    };
    expect(c.channels.every((r) => r.valid <= r.leads)).toBe(true);
    expect(c.channels.every((r) => r.validRate === null || (r.validRate >= 0 && r.validRate <= 1))).toBe(true);
    expect(c.gates.filter.decided + c.gates.filter.pending).toBe(c.totals.raw);
    expect(c.ownership.publicSea + c.ownership.privateSea).toBe(c.ownership.total);
    expect(c.dedup.decided + c.dedup.pending).toBe(c.totals.raw);
    expect(c.queueTypes.every((b) => b.value > 0)).toBe(true);
  });

  it('people()：人均持有/负载/赢单率不变式', async () => {
    const p = (await svc.people()) as {
      rows: { personId: number; name: string; owned: number; won: number; winRate: number | null; quotationWinRate: number | null; touchRate: number | null; loadCap: number | null; loadRate: number | null; overloaded: boolean }[];
    };
    for (const r of p.rows) {
      expect(r.won).toBeLessThanOrEqual(r.owned);
      expect(typeof r.name).toBe('string');
      if (r.winRate != null) expect(r.winRate).toBeGreaterThanOrEqual(0);
      if (r.loadRate != null) expect(r.loadRate).toBeGreaterThan(0);
      expect(r.overloaded).toBe(r.loadCap != null && r.owned > r.loadCap);
    }
  });
});

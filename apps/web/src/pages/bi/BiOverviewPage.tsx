// M4/overview 经营总览：KPI + 漏斗周趋势 + 分级/渠道/目的国分布 + 客户 RFM 散点 + 价值分层 + 核心指标一览表。
// 数据全部来自 /analytics/overview（口径已在 @icap/domain 算好），前端仅渲染。
import { useMemo } from 'react';
import { Alert, Col, Row, Typography } from 'antd';
import { ChartCard } from '../../bi/ChartCard.js';
import { DataTable } from '../../bi/DataTable.js';
import { KpiRow } from '../../bi/KpiRow.js';
import { MarketingRoiSection } from './MarketingRoiSection.js';
import type { KpiDef } from '../../bi/KpiRow.js';
import { PeriodBar, useBiPeriod } from '../../bi/PeriodBar.js';
import { useBi } from '../../bi/useBi.js';
import { barOption, funnelOption, pieOption, scatterOption, timeLineOption } from '../../bi/options.js';
import { fmtInt, fmtMoney, fmtPct } from '../../bi/theme.js';

interface Bucket {
  key: string;
  value: number;
}
interface TimePoint {
  bucket: string;
  value: number;
}
interface Overview {
  kpi: {
    validInquiry: number;
    enteredS4plus: number;
    quotationCount: number;
    quoteAmount: number;
    wonCount: number;
    winRate: number | null;
    firstResponseRate: number | null;
    touchRate: number | null;
    reviewPending: number;
    advisoryPending: number;
  };
  funnelTrend: { inflow: TimePoint[]; move: TimePoint[]; lost: TimePoint[] };
  stockBuckets: Bucket[];
  levelBuckets: Bucket[];
  channelBuckets: Bucket[];
  destinationBuckets: Bucket[];
  rfm: { frequency: number | null; monetaryUsd: number | null; recencyDays: number | null; valueTier: string }[];
  valueTierBuckets: Bucket[];
  metrics: { key: string; label: string; current: number | null; previous: number | null; delta: number | null; deltaRate: number | null }[];
}

const anyTrend = (t: TimePoint[] | undefined) => (t ?? []).some((p) => p.value > 0);

export function BiOverviewPage() {
  const sinceDays = useBiPeriod();
  const q = useBi<Overview>('/analytics/overview', sinceDays);
  const d = q.data;

  const kpi = useMemo<KpiDef[]>(() => {
    const k = d?.kpi;
    if (!k) return [];
    return [
      { key: 'validInquiry', label: '有效询盘', value: k.validInquiry, format: 'int', tone: 'info', hint: '入库即有效（PRD 9.1）' },
      { key: 'enteredS4plus', label: '进入 S4+', value: k.enteredS4plus, format: 'int', hint: '当前处于 S4 及以后的询盘' },
      { key: 'quotationCount', label: '报价单数', value: k.quotationCount, format: 'int' },
      { key: 'quoteAmount', label: '报价金额 USD', value: k.quoteAmount, format: 'money', hint: '报价单金额合计（USD）' },
      { key: 'wonCount', label: '赢单数', value: k.wonCount, format: 'int', tone: 'good' },
      { key: 'winRate', label: '赢单率', value: k.winRate, format: 'pct', tone: 'good', hint: '分母含复核后丢单（PRD 9.1）' },
      { key: 'firstResponseRate', label: '首响达标率', value: k.firstResponseRate, format: 'pct', tone: k.firstResponseRate == null ? 'neutral' : 'info', hint: 'A≤4h、其余≤24h 工作小时' },
      { key: 'touchRate', label: '跟进覆盖率', value: k.touchRate, format: 'pct', hint: 'S4+ 三档跟进均覆盖' },
      { key: 'reviewPending', label: '待办队列', value: k.reviewPending, format: 'int', tone: 'warn' },
      { key: 'advisoryPending', label: '待确认建议卡', value: k.advisoryPending, format: 'int', tone: 'warn' },
    ];
  }, [d]);

  const trendOption = useMemo(() => {
    const t = d?.funnelTrend;
    if (!t || (!anyTrend(t.inflow) && !anyTrend(t.move) && !anyTrend(t.lost))) return null;
    return timeLineOption([
      { name: '入漏斗（→S1）', points: t.inflow },
      { name: '阶段推进', points: t.move },
      { name: '丢单（→lost）', points: t.lost },
    ]);
  }, [d]);

  const funnelOpt = useMemo(() => {
    const s = (d?.stockBuckets ?? []).filter((b) => b.key !== 'lost');
    return s.some((b) => b.value > 0) ? funnelOption(s) : null;
  }, [d]);

  const rfmOpt = useMemo(() => {
    const pts = (d?.rfm ?? []).map((p) => ({
      x: p.frequency as number,
      y: p.monetaryUsd as number,
      size: p.recencyDays ?? 0,
      group: p.valueTier,
    }));
    return pts.length ? scatterOption(pts, { xName: '频次 F', yName: '金额 M (USD)', groups: { strategic: '战略', key: '重点', normal: '普通', watch: '观察', unknown: '未分层' } }) : null;
  }, [d]);

  const metricRows = useMemo(
    () =>
      (d?.metrics ?? []).map((m) => {
        const isRate = m.key.toLowerCase().includes('rate');
        const fmt = (v: number | null) => (v === null ? '—' : isRate ? fmtPct(v) : m.key === 'quoteAmount' ? fmtMoney(v) : fmtInt(v));
        return {
          key: m.key,
          label: m.label,
          current: fmt(m.current),
          previous: fmt(m.previous),
          delta: m.delta === null ? '—' : `${m.delta > 0 ? '+' : ''}${isRate ? fmtPct(m.delta) : m.key === 'quoteAmount' ? fmtMoney(m.delta) : fmtInt(m.delta)}`,
          deltaRate: m.deltaRate === null ? '—' : `${m.deltaRate > 0 ? '+' : ''}${(m.deltaRate * 100).toFixed(1)}%`,
        };
      }),
    [d],
  );

  if (q.isError) {
    return (
      <>
        <PeriodBar />
        <Alert type="error" showIcon message="加载经营总览失败" description={(q.error as Error)?.message ?? '请稍后重试。'} />
      </>
    );
  }

  return (
    <div>
      <PeriodBar />
      <KpiRow items={kpi} />
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={16}>
          <ChartCard title="漏斗周趋势" note="按周分桶：入漏斗 / 阶段推进 / 丢单（funnel_event）" option={trendOption} loading={q.isLoading} empty="暂无样本（时间轴内无阶段事件）" height={300} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="漏斗存量分布" note="各阶段当前存量（mv_funnel_stage）" option={funnelOpt} loading={q.isLoading} height={300} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="询盘分级" note="A/B/C/D 结构（PRD 9.1 分级）" option={d?.levelBuckets?.some((b) => b.value) ? pieOption(d.levelBuckets, { ring: true }) : null} loading={q.isLoading} height={260} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="渠道分布 Top10" note="询盘来源渠道" option={d?.channelBuckets?.some((b) => b.value) ? barOption(d.channelBuckets, { horizontal: true }) : null} loading={q.isLoading} height={260} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="目的国分布 Top8" note="inquiry.elements.destination" option={d?.destinationBuckets?.some((b) => b.value) ? pieOption(d.destinationBuckets) : null} loading={q.isLoading} height={260} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="客户价值分层" note="customer.value_tier 四档" option={d?.valueTierBuckets?.some((b) => b.value) ? pieOption(d.valueTierBuckets, { rose: true }) : null} loading={q.isLoading} height={260} />
        </Col>
        <Col xs={24} md={12} xl={16}>
          <ChartCard title="客户 RFM 分布" note="x=频次 / y=金额 / 气泡=最近联系天数 / 色=价值档（引用不复制）" option={rfmOpt} loading={q.isLoading} empty="暂无 RFM 样本" height={300} />
        </Col>
      </Row>
      <MarketingRoiSection />
      <div style={{ marginTop: 16 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          未开放指标：寄样转化率、回款/账期/出运/毛利（无对应事实源或属 ERP 口径，详见 PRD 第九章）；渠道 ROI、获客成本已由上方「市场媒体投放 ROI 分析」（读取外部投放资料）提供。
        </Typography.Text>
      </div>
      <div style={{ marginTop: 12 }}>
        <ChartCard title="核心指标一览" note="本期 / 上期 / 环比（同口径周期对比，PRD 9.1）">
          <DataTable
            rowKey="key"
            loading={q.isLoading}
            rows={metricRows}
            columns={[
              { title: '指标', dataIndex: 'label' },
              { title: '本期', dataIndex: 'current', align: 'right' },
              { title: '上期', dataIndex: 'previous', align: 'right' },
              { title: '环比', dataIndex: 'delta', align: 'right' },
              { title: '变化率', dataIndex: 'deltaRate', align: 'right' },
            ]}
          />
        </ChartCard>
      </div>
    </div>
  );
}

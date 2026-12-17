// M4/funnel 漏斗统计（M4-01）：8 级存量/流量对比 + 阶段转化率&累计到达 + 每日进入趋势 + 流失分布 + 健康度雷达 + 明细表 + 原始 JSON。
// 数据全部来自 /analytics/funnel（口径已在 @icap/domain 算好），前端仅渲染；停留时长/对账类无返回源不画。
import { useMemo } from 'react';
import { Alert, Col, Collapse, Row, Typography } from 'antd';
import { ChartCard } from '../../bi/ChartCard.js';
import { DataTable } from '../../bi/DataTable.js';
import { PeriodBar, useBiPeriod } from '../../bi/PeriodBar.js';
import { useBi } from '../../bi/useBi.js';
import { funnelOption, multiSeriesBarOption, pieOption, radarOption, timeLineOption } from '../../bi/options.js';
import { dimLabel } from '../ops/labels.js';

interface Bucket {
  key: string;
  value: number;
}
interface TimePoint {
  bucket: string;
  value: number;
}
interface Funnel {
  stats: { stock: Record<string, number>; inflow: Record<string, number>; conversion: Record<string, number | null>; lostCount: number };
  stockBuckets: Bucket[];
  inflowBuckets: Bucket[];
  conversionSeries: { stage: string; rate: number | null }[];
  reach: (number | null)[];
  daily: TimePoint[];
  dailyByStage: { stage: string; points: TimePoint[] }[];
  lostReasons: Bucket[];
}

const pct = (r: number | null | undefined): number | null => (r === null || r === undefined ? null : Number((r * 100).toFixed(1)));

export function BiFunnelPage() {
  const sinceDays = useBiPeriod();
  const q = useBi<Funnel>('/analytics/funnel', sinceDays);
  const d = q.data;

  const compareOption = useMemo(() => {
    if (!d) return null;
    const xs = d.stockBuckets.map((b) => b.key);
    const inflowMap = new Map(d.inflowBuckets.map((b) => [b.key, b.value]));
    const stockMap = new Map(d.stockBuckets.map((b) => [b.key, b.value]));
    const hasData = xs.some((k) => (stockMap.get(k) ?? 0) > 0 || (inflowMap.get(k) ?? 0) > 0);
    if (!hasData) return null;
    return multiSeriesBarOption(xs, [
      { name: '当前存量', type: 'bar', data: xs.map((k) => stockMap.get(k) ?? 0) },
      { name: '期内进入流量', type: 'bar', data: xs.map((k) => inflowMap.get(k) ?? 0) },
    ]);
  }, [d]);

  const funnelStock = useMemo(() => {
    const s = (d?.stockBuckets ?? []).filter((b) => b.key !== 'lost');
    return s.some((b) => b.value > 0) ? funnelOption(s) : null;
  }, [d]);

  const convOption = useMemo(() => {
    if (!d || !d.conversionSeries.length) return null;
    const cs = d.conversionSeries;
    const hasRate = cs.some((c) => c.rate !== null) || d.reach.some((r) => r !== null);
    if (!hasRate) return null;
    return multiSeriesBarOption(
      cs.map((c) => c.stage),
      [
        { name: '阶段转化率 %', type: 'bar', data: cs.map((c) => pct(c.rate)) },
        { name: '累计到达率 %', type: 'line', data: d.reach.map((r) => pct(r)) },
      ],
    );
  }, [d]);

  const dailyOption = useMemo(() => {
    if (!d) return null;
    const series = d.dailyByStage
      .filter((s) => s.points.some((p) => p.value > 0))
      .map((s) => ({ name: dimLabel(s.stage), points: s.points, area: true }));
    return series.length ? timeLineOption(series, { xLabel: '日期' }) : null;
  }, [d]);

  const lostOption = useMemo(() => {
    const lr = d?.lostReasons ?? [];
    return lr.some((b) => b.value > 0) ? pieOption(lr, { ring: true }) : null;
  }, [d]);

  const healthRadar = useMemo(() => {
    if (!d || !d.conversionSeries.length) return null;
    const cs = d.conversionSeries.filter((c) => c.rate !== null);
    if (!cs.length) return null;
    return radarOption(
      cs.map((c) => ({ name: dimLabel(c.stage), max: 100 })),
      [{ name: '阶段转化率 %', values: cs.map((c) => (c.rate ?? 0) * 100) }],
    );
  }, [d]);

  const detailRows = useMemo(
    () =>
      (d?.conversionSeries ?? []).map((c, i) => ({
        key: c.stage,
        stage: c.stage,
        stock: d?.stockBuckets.find((b) => b.key === c.stage)?.value ?? 0,
        inflow: d?.inflowBuckets.find((b) => b.key === c.stage)?.value ?? 0,
        conversion: c.rate,
        reach: d?.reach[i] ?? null,
      })),
    [d],
  );

  if (q.isError) {
    return (
      <>
        <PeriodBar />
        <Alert type="error" showIcon message="加载漏斗统计失败" description={(q.error as Error)?.message ?? '请稍后重试。'} />
      </>
    );
  }

  return (
    <div>
      <PeriodBar />
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}>
          <ChartCard title="存量 vs 期内进入流量" note="各阶段当前存量与统计期进入流量对比（mv_funnel_stage + funnel_event，PRD M4-01）" option={compareOption} loading={q.isLoading} height={300} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="漏斗存量图" note="S1→S8 存量递减形态" option={funnelStock} loading={q.isLoading} height={300} />
        </Col>
        <Col xs={24} md={12} xl={12}>
          <ChartCard title="阶段转化率 / 累计到达" note="流量法阶段转化率（柱）+ 相对 S1 累计到达率（线，PRD M4-01）" option={convOption} loading={q.isLoading} height={300} empty="暂无样本（统计期内无进入流量）" />
        </Col>
        <Col xs={24} xl={12}>
          <ChartCard title="每日按阶段进入量" note="funnel_event 每日进入各阶段堆叠面积（真实跨度，PRD M4-01）" option={dailyOption} loading={q.isLoading} height={300} empty="暂无样本（时间轴内无阶段事件）" />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="流失原因分布" note="to_stage=lost 事件按原因码归类（PRD M3-05-02）" option={lostOption} loading={q.isLoading} height={280} empty="统计期内无丢单事件" />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="漏斗健康度雷达" note="各阶段转化率归一 0–100 展示均衡度" option={healthRadar} loading={q.isLoading} height={280} empty="暂无转化率样本" />
        </Col>
      </Row>

      <div style={{ marginTop: 16 }}>
        <ChartCard title="阶段明细" note="存量 / 流量 / 转化率 / 累计到达（纯只读，阶段进入以状态机事件为准）">
          <DataTable
            rowKey="key"
            loading={q.isLoading}
            rows={detailRows}
            columns={[
              { title: '阶段', dataIndex: 'stage', dim: true },
              { title: '存量', dataIndex: 'stock', align: 'right', format: 'int' },
              { title: '期内进入', dataIndex: 'inflow', align: 'right', format: 'int' },
              { title: '阶段转化率', dataIndex: 'conversion', align: 'right', format: 'pct' },
              { title: '累计到达', dataIndex: 'reach', align: 'right', format: 'pct' },
            ]}
          />
        </ChartCard>
      </div>

      <div style={{ marginTop: 12 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          未开放图形：阶段停留时长（需工作日历逐行派生，本端点未返回）、CAC / 渠道 ROI（无成本事实源）；详见 PRD 第九章。
        </Typography.Text>
      </div>

      <div style={{ marginTop: 12 }}>
        <Collapse
          size="small"
          items={[
            {
              key: 'raw',
              label: '原始接口数据（技术核对用）',
              children: (
                <pre style={{ margin: 0, fontSize: 12, overflowX: 'auto' }}>
                  {d ? JSON.stringify({ stats: d.stats, daily: d.daily }, null, 2) : '加载中…'}
                </pre>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}

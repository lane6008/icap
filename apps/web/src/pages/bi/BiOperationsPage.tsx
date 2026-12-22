// M4/operations 运营统计（M4-03，仅 marketing_manager + owner/gm 旁路）：
// 渠道线索 vs 有效率 · 三道关拦截 · 采集源健康 · 入库趋势 · 查重合并 · 归属流转 · 待办队列 · 投影对账明细。
// 数据来自 /analytics/channels 与 /analytics/recon（口径已在 @icap/domain 算好），前端仅渲染。
import { useMemo } from 'react';
import { Alert, Col, Row, Typography } from 'antd';
import { ChartCard } from '../../bi/ChartCard.js';
import { DataTable } from '../../bi/DataTable.js';
import { KpiRow } from '../../bi/KpiRow.js';
import { MarketingRoiSection } from './MarketingRoiSection.js';
import type { KpiDef } from '../../bi/KpiRow.js';
import { PeriodBar, useBiPeriod } from '../../bi/PeriodBar.js';
import { useBi } from '../../bi/useBi.js';
import { barOption, multiSeriesBarOption, pieOption, timeLineOption } from '../../bi/options.js';

interface Bucket {
  key: string;
  value: number;
}
interface TimePoint {
  bucket: string;
  value: number;
}
interface ChannelRow {
  channel: string;
  leads: number;
  valid: number;
  validRate: number | null;
  blocked: number;
  blockRate: number | null;
}
interface Gate {
  decided: number;
  pending: number;
}
interface Operations {
  channels: ChannelRow[];
  gates: { filter: Gate; extract: Gate; dedup: Gate };
  interceptCategories: Bucket[];
  dedup: { decided: number; merged: number; mergeRate: number | null; pending: number };
  dailyIngest: TimePoint[];
  dailyIngested: TimePoint[];
  sourceHealth: Bucket[];
  sourceRegion: Bucket[];
  sourceAccessMode: Bucket[];
  ownership: {
    total: number;
    bySource: Bucket[];
    privateSea: number;
    publicSea: number;
    publicRate: number | null;
    recycled: number;
    recycleRate: number | null;
    underProtection: number;
  };
  queueTypes: Bucket[];
  queueOpen: Bucket[];
  queuePriority: Bucket[];
  totals: { raw: number; sources: number; queue: number };
}
interface Recon {
  checked: number;
  mismatched: number;
  rate: number | null;
  samples: { inquiryId: number; projected: string; replayed: string }[];
}

const pct = (r: number | null | undefined): number | null => (r === null || r === undefined ? null : Number((r * 100).toFixed(1)));

export function BiOperationsPage() {
  const sinceDays = useBiPeriod();
  const q = useBi<Operations>('/analytics/channels', sinceDays);
  const recon = useBi<Recon>('/analytics/recon', sinceDays);
  const d = q.data;

  const kpi = useMemo<KpiDef[]>(() => {
    if (!d) return [];
    return [
      { key: 'raw', label: '原始线索量', value: d.totals.raw, format: 'int', tone: 'info', hint: 'inquiry_raw 统计期入库件数' },
      { key: 'valid', label: '渠道有效件', value: d.channels.reduce((s, c) => s + c.valid, 0), format: 'int', tone: 'good' },
      { key: 'sources', label: '采集源', value: d.totals.sources, format: 'int', hint: 'collection_source 启用数' },
      { key: 'queue', label: '待办队列', value: d.totals.queue, format: 'int', tone: 'warn' },
      { key: 'mergeRate', label: '查重合并率', value: pct(d.dedup.mergeRate), format: 'pct', hint: 'merge / 已判定' },
      { key: 'publicRate', label: '公海占比', value: pct(d.ownership.publicRate), format: 'pct', tone: 'neutral' },
    ];
  }, [d]);

  const channelOption = useMemo(() => {
    if (!d || !d.channels.length) return null;
    return multiSeriesBarOption(
      d.channels.map((c) => c.channel),
      [
        { name: '线索量', type: 'bar', data: d.channels.map((c) => c.leads) },
        { name: '有效率 %', type: 'line', yAxisIndex: 1, data: d.channels.map((c) => pct(c.validRate)), color: '#52c41a' },
      ],
      { dualAxis: true },
    );
  }, [d]);

  const gateOption = useMemo(() => {
    if (!d) return null;
    const g = d.gates;
    const xs = ['过滤关', '抽取关', '查重关'];
    const decided = [g.filter.decided, g.extract.decided, g.dedup.decided];
    const pending = [g.filter.pending, g.extract.pending, g.dedup.pending];
    if (!decided.some((v) => v > 0) && !pending.some((v) => v > 0)) return null;
    return multiSeriesBarOption(xs, [
      { name: '已判定', type: 'bar', stack: 'g', data: decided },
      { name: '待判定', type: 'bar', stack: 'g', data: pending },
    ]);
  }, [d]);

  const dailyOption = useMemo(() => {
    if (!d) return null;
    const hasIn = d.dailyIngest.some((p) => p.value > 0);
    const hasIng = d.dailyIngested.some((p) => p.value > 0);
    if (!hasIn && !hasIng) return null;
    return timeLineOption(
      [
        { name: '收到（received）', points: d.dailyIngest, area: true },
        { name: '入库（ingested）', points: d.dailyIngested },
      ],
      { xLabel: '日期' },
    );
  }, [d]);

  const dedupOption = useMemo(() => {
    if (!d) return null;
    const { decided, merged, pending } = d.dedup;
    const buckets = [
      { key: 'new', value: decided - merged },
      { key: 'merge', value: merged },
      { key: 'unknown', value: pending },
    ].filter((b) => b.value > 0);
    return buckets.some((b) => b.value > 0) ? pieOption(buckets, { ring: true }) : null;
  }, [d]);

  const ownershipOption = useMemo(() => {
    const bs = d?.ownership.bySource ?? [];
    return bs.some((b) => b.value > 0) ? barOption(bs, { horizontal: true, label: '归属件数' }) : null;
  }, [d]);

  const queueOption = useMemo(() => {
    const qs = d?.queueTypes ?? [];
    return qs.some((b) => b.value > 0) ? barOption(qs, { horizontal: true, label: '待办件数' }) : null;
  }, [d]);

  const channelRows = useMemo(() => (d?.channels ?? []) as unknown as Record<string, unknown>[], [d]);
  const reconRows = useMemo(() => (recon.data?.samples ?? []) as unknown as Record<string, unknown>[], [recon.data]);

  if (q.isError) {
    return (
      <>
        <PeriodBar />
        <Alert type="error" showIcon message="加载运营统计失败" description={(q.error as Error)?.message ?? '请稍后重试。'} />
      </>
    );
  }

  return (
    <div>
      <PeriodBar />
      <KpiRow items={kpi} span={4} />
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={16}>
          <ChartCard title="渠道线索量 vs 有效率" note="各渠道 inquiry_raw 线索量（柱）与转有效询盘率（线）" option={channelOption} loading={q.isLoading} height={320} empty="统计期内无采集线索" />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="三道关判定分布" note="过滤 / 抽取 / 查重 已判定 vs 待判定" option={gateOption} loading={q.isLoading} height={320} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="拦截类别分布" note="triage_filter.category（valid_inquiry / low_confidence / spam_price_fishing）" option={d?.interceptCategories?.some((b) => b.value) ? pieOption(d.interceptCategories) : null} loading={q.isLoading} height={280} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="查重合并率" note="triage_dedup.decision：new / merge / 未判定" option={dedupOption} loading={q.isLoading} height={280} empty="暂无查重判定样本" />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="采集源健康" note="collection_source.health 分布" option={d?.sourceHealth?.some((b) => b.value) ? barOption(d.sourceHealth) : null} loading={q.isLoading} height={280} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="采集源接入方式" note="collection_source.access_mode 分布" option={d?.sourceAccessMode?.some((b) => b.value) ? pieOption(d.sourceAccessMode, { ring: true }) : null} loading={q.isLoading} height={280} />
        </Col>
        <Col xs={24} xl={16}>
          <ChartCard title="每日采集入库趋势" note="inquiry_raw received_at / ingested_at 按日" option={dailyOption} loading={q.isLoading} height={300} empty="暂无样本（时间轴内无入库）" />
        </Col>
        <Col xs={24} md={12} xl={12}>
          <ChartCard title="归属来源结构" note="ownership.owner_source 分布（assign / claim / recycle / manual / inherited）" option={ownershipOption} loading={q.isLoading} height={300} />
        </Col>
        <Col xs={24} md={12} xl={12}>
          <ChartCard title="待办队列分布" note="review_queue.queue_type 存量（闭环看 closed_at）" option={queueOption} loading={q.isLoading} height={300} empty="暂无待办队列" />
        </Col>
        <Col xs={24} md={12} xl={12}>
          <ChartCard title="队列优先级" note="review_queue.priority 分布" option={d?.queuePriority?.some((b) => b.value) ? pieOption(d.queuePriority, { ring: true }) : null} loading={q.isLoading} height={300} empty="暂无队列" />
        </Col>
      </Row>

      <MarketingRoiSection />

      <div style={{ marginTop: 16 }}>
        <ChartCard title="渠道运营明细" note="含有效率 / 拦截率（未复核脏值不入分母）">
          <DataTable
            rowKey="channel"
            loading={q.isLoading}
            rows={channelRows}
            columns={[
              { title: '渠道', dataIndex: 'channel', dim: true },
              { title: '线索量', dataIndex: 'leads', align: 'right', format: 'int' },
              { title: '有效件', dataIndex: 'valid', align: 'right', format: 'int' },
              { title: '有效率', dataIndex: 'validRate', align: 'right', format: 'pct' },
              { title: '拦截件', dataIndex: 'blocked', align: 'right', format: 'int' },
              { title: '拦截率', dataIndex: 'blockRate', align: 'right', format: 'pct' },
            ]}
          />
        </ChartCard>
      </div>

      <div style={{ marginTop: 16 }}>
        <ChartCard title="投影对账差异明细" note="inquiry 当前投影 vs funnel_event 末条回放（只读，不修复）">
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>
            核对 {recon.data?.checked ?? 0} 条，差异 {recon.data?.mismatched ?? 0} 条，差异率 {recon.data?.rate == null ? '—' : `${(recon.data.rate * 100).toFixed(1)}%`}。
          </Typography.Paragraph>
          <DataTable
            rowKey="inquiryId"
            loading={recon.isLoading}
            rows={reconRows}
            columns={[
              { title: '询盘 ID', dataIndex: 'inquiryId', align: 'right', format: 'num' },
              { title: '当前投影', dataIndex: 'projected', dim: true },
              { title: '回放期望', dataIndex: 'replayed', dim: true },
            ]}
          />
        </ChartCard>
      </div>

      <div style={{ marginTop: 12 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          未开放：导出审批与水印（二期项）；CAC、渠道 ROI 已通过外部投放资料开放，见上方「市场媒体投放 ROI 分析」；详见 PRD 第九章。
        </Typography.Text>
      </div>
    </div>
  );
}

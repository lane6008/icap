// M4/sales 销售统计（M4-03，仅 sales_manager + owner/gm 旁路）：
// 首响/跟进/赢单 KPI · 人员多维雷达与赢单排行 · 持有 vs 负载上限 · 首响工时分布 · 成交周期趋势 · 报价金额直方 · 报价状态×审批档 · Incoterm · 背调灯色 · 审批时效。
// 数据来自 /analytics/sales 与 /analytics/people（口径已在 @icap/domain 算好），前端仅渲染。
import { useMemo } from 'react';
import { Alert, Col, Row, Typography } from 'antd';
import { ChartCard } from '../../bi/ChartCard.js';
import { DataTable } from '../../bi/DataTable.js';
import { KpiRow } from '../../bi/KpiRow.js';
import type { KpiDef } from '../../bi/KpiRow.js';
import { PeriodBar, useBiPeriod } from '../../bi/PeriodBar.js';
import { useBi } from '../../bi/useBi.js';
import { barOption, histogramOption, multiSeriesBarOption, pieOption, radarOption, timeLineOption } from '../../bi/options.js';

interface Bucket {
  key: string;
  value: number;
}
interface TimePoint {
  bucket: string;
  value: number;
}
interface RateResult {
  denominator: number;
  numerator: number;
  rate: number | null;
}
interface Bin {
  label: string;
  lo: number;
  hi: number;
  count: number;
}
interface Sales {
  firstResponse: RateResult;
  touchCoverage: RateResult;
  winRate: RateResult & { unclaimed: number };
  quotationWinRate: RateResult & { unclaimed: number };
  dealCycle: { count: number; median: number | null; p90: number | null };
  firstResponseHistogram: Bin[];
  amountHistogram: Bin[];
  amountStats: { count: number; sum: number; min: number | null; max: number | null };
  quotationStatus: Bucket[];
  approvalTier: Bucket[];
  incoterm: Bucket[];
  backgroundLight: Bucket[];
  backgroundScheme: Bucket[];
  redlineCount: number;
  approvalLatency: { total: number; decided: number; medianHours: number | null; p90Hours: number | null; pending: number; overdue: number };
  dealCycleWeekly: TimePoint[];
}
interface PersonRow {
  personId: number;
  name: string;
  owned: number;
  won: number;
  winRate: number | null;
  quotationWinRate: number | null;
  touchRate: number | null;
  loadCap: number | null;
  loadRate: number | null;
  overloaded: boolean;
}
interface People {
  rows: PersonRow[];
}

const pct = (r: number | null | undefined): number | null => (r === null || r === undefined ? null : Number((r * 100).toFixed(1)));

export function BiSalesPage() {
  const sinceDays = useBiPeriod();
  const q = useBi<Sales>('/analytics/sales', sinceDays);
  const p = useBi<People>('/analytics/people', sinceDays);
  const d = q.data;
  const people = p.data?.rows ?? [];

  const kpi = useMemo<KpiDef[]>(() => {
    if (!d) return [];
    const avgOwned = people.length ? Math.round((people.reduce((s, r) => s + r.owned, 0) / people.length) * 10) / 10 : null;
    return [
      { key: 'firstResponse', label: '首响达标率', value: pct(d.firstResponse.rate), format: 'pct', tone: d.firstResponse.rate == null ? 'neutral' : 'info', hint: 'A≤4h、其余≤24h 工作小时' },
      { key: 'touch', label: '跟进覆盖率', value: pct(d.touchCoverage.rate), format: 'pct', hint: '进入 S4+ 三档均覆盖' },
      { key: 'win', label: '赢单率', value: pct(d.winRate.rate), format: 'pct', tone: 'good', hint: '分母含复核后丢单' },
      { key: 'qwin', label: '报价→赢单率', value: pct(d.quotationWinRate.rate), format: 'pct', tone: 'good' },
      { key: 'deal', label: '成交周期中位(工作日)', value: d.dealCycle.median, format: 'int', hint: `样本 n=${d.dealCycle.count}` },
      { key: 'avgOwned', label: '人均持有', value: avgOwned, format: 'int', hint: `人员数 ${people.length}` },
      { key: 'redline', label: '背调红线件', value: d.redlineCount, format: 'int', tone: d.redlineCount ? 'danger' : 'neutral' },
      { key: 'overdue', label: '审批超时待办', value: d.approvalLatency.overdue, format: 'int', tone: d.approvalLatency.overdue ? 'warn' : 'neutral' },
    ];
  }, [d, people]);

  const radarOpt = useMemo(() => {
    const top = people.slice(0, 3);
    if (!top.length) return null;
    return radarOption(
      [{ name: '赢单率' }, { name: '报价→赢单' }, { name: '跟进覆盖' }, { name: '负载率' }],
      top.map((r) => ({ name: r.name, values: [pct(r.winRate) ?? 0, pct(r.quotationWinRate) ?? 0, pct(r.touchRate) ?? 0, pct(r.loadRate) ?? 0] })),
    );
  }, [people]);

  const winRankOpt = useMemo(() => {
    const buckets = people.filter((r) => r.winRate !== null).map((r) => ({ key: r.name, value: pct(r.winRate) ?? 0 }));
    return buckets.length ? barOption(buckets, { horizontal: true, label: '赢单率 %', color: '#52c41a' }) : null;
  }, [people]);

  const loadOpt = useMemo(() => {
    if (!people.length) return null;
    return multiSeriesBarOption(
      people.map((r) => r.name),
      [
        { name: '持有量', type: 'bar', data: people.map((r) => r.owned) },
        { name: '负载上限', type: 'bar', data: people.map((r) => r.loadCap), color: '#faad14' },
      ],
    );
  }, [people]);

  const firstRespOpt = useMemo(() => {
    const bins = d?.firstResponseHistogram ?? [];
    if (!bins.some((b) => b.count > 0)) return null;
    return histogramOption(bins, { markLineValue: 1, markLineLabel: 'A级门线 4h' });
  }, [d]);

  const amountOpt = useMemo(() => {
    const bins = d?.amountHistogram ?? [];
    return bins.some((b) => b.count > 0) ? histogramOption(bins) : null;
  }, [d]);

  const dealWeekOpt = useMemo(() => {
    const pts = d?.dealCycleWeekly ?? [];
    return pts.some((p2) => p2.value > 0) ? timeLineOption([{ name: '成交工作日', points: pts, area: true }], { xLabel: '周' }) : null;
  }, [d]);

  const approvalRows = useMemo(
    () =>
      d
        ? [
            {
              key: 'approval',
              total: d.approvalLatency.total,
              decided: d.approvalLatency.decided,
              medianHours: d.approvalLatency.medianHours,
              p90Hours: d.approvalLatency.p90Hours,
              pending: d.approvalLatency.pending,
              overdue: d.approvalLatency.overdue,
            },
          ]
        : [],
    [d],
  );

  const dealRows = useMemo(
    () =>
      d
        ? [
            {
              key: 'deal',
              count: d.dealCycle.count,
              median: d.dealCycle.median,
              p90: d.dealCycle.p90,
              amountCount: d.amountStats.count,
              amountSum: d.amountStats.sum,
              amountMin: d.amountStats.min,
              amountMax: d.amountStats.max,
            },
          ]
        : [],
    [d],
  );

  const personRows = useMemo(() => people as unknown as Record<string, unknown>[], [people]);

  if (q.isError) {
    return (
      <>
        <PeriodBar />
        <Alert type="error" showIcon message="加载销售统计失败" description={(q.error as Error)?.message ?? '请稍后重试。'} />
      </>
    );
  }

  return (
    <div>
      <PeriodBar />
      <KpiRow items={kpi} span={3} />
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="人员多维雷达" note="Top3 人员：赢单 / 报价→赢单 / 跟进覆盖 / 负载（0–100，PRD M4-03）" option={radarOpt} loading={p.isLoading} height={300} empty="暂无人员数据" />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="人员赢单率排行" note="未复核丢单不入分母（PRD 9.1）" option={winRankOpt} loading={p.isLoading} height={300} empty="暂无赢单样本" />
        </Col>
        <Col xs={24} xl={8}>
          <ChartCard title="持有量 vs 负载上限" note="超过 load_cap 需关注（assign_profile）" option={loadOpt} loading={p.isLoading} height={300} empty="暂无人员数据" />
        </Col>
        <Col xs={24} md={12} xl={12}>
          <ChartCard title="首响工作小时分布" note="仅计入的正式首响；门线 A=4h（虚线，PRD 9.1）" option={firstRespOpt} loading={q.isLoading} height={300} empty="暂无首响样本（首响留痕未填）" />
        </Col>
        <Col xs={24} md={12} xl={12}>
          <ChartCard title="成交周期趋势" note="won 询盘入库→S8 置位 各周合计工作日" option={dealWeekOpt} loading={q.isLoading} height={300} empty="暂无成交样本" />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="报价金额分箱" note="quotation.amount_usd 5 档直方（USD）" option={amountOpt} loading={q.isLoading} height={280} empty="暂无报价金额" />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="报价状态" note="quotation.status（内环单列）" option={d?.quotationStatus?.some((b) => b.value) ? pieOption(d.quotationStatus, { ring: true }) : null} loading={q.isLoading} height={280} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="审批档结构" note="quotation.approval_tier（supervisor / manager_gm / self）" option={d?.approvalTier?.some((b) => b.value) ? pieOption(d.approvalTier) : null} loading={q.isLoading} height={280} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="Incoterm 结构" note="FOB / CIF / EXW / DDP" option={d?.incoterm?.some((b) => b.value) ? barOption(d.incoterm) : null} loading={q.isLoading} height={280} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="背调灯色" note={`background_report.light（红线件 ${d?.redlineCount ?? 0}）`} option={d?.backgroundLight?.some((b) => b.value) ? pieOption(d.backgroundLight, { ring: true }) : null} loading={q.isLoading} height={280} />
        </Col>
        <Col xs={24} md={12} xl={8}>
          <ChartCard title="背调方案" note="background_report.scheme（quick / deep）" option={d?.backgroundScheme?.some((b) => b.value) ? barOption(d.backgroundScheme) : null} loading={q.isLoading} height={280} />
        </Col>
      </Row>

      <div style={{ marginTop: 16 }}>
        <Row gutter={[16, 16]}>
          <Col xs={24} xl={12}>
            <ChartCard title="报价审批时效" note="approval_node：仅已决策节点入时效，未决策单列">
              <DataTable
                rowKey="key"
                loading={q.isLoading}
                rows={approvalRows}
                columns={[
                  { title: '节点总数', dataIndex: 'total', align: 'right', format: 'int' },
                  { title: '已决策', dataIndex: 'decided', align: 'right', format: 'int' },
                  { title: '中位(时)', dataIndex: 'medianHours', align: 'right', format: 'num' },
                  { title: 'P90(时)', dataIndex: 'p90Hours', align: 'right', format: 'num' },
                  { title: '待决策', dataIndex: 'pending', align: 'right', format: 'int' },
                  { title: '超时', dataIndex: 'overdue', align: 'right', format: 'int' },
                ]}
              />
            </ChartCard>
          </Col>
          <Col xs={24} xl={12}>
            <ChartCard title="成交周期 / 报价金额明细" note="中位+P90 工作日；金额 USD">
              <DataTable
                rowKey="key"
                loading={q.isLoading}
                rows={dealRows}
                columns={[
                  { title: '成交样本', dataIndex: 'count', align: 'right', format: 'int' },
                  { title: '中位(日)', dataIndex: 'median', align: 'right', format: 'num' },
                  { title: 'P90(日)', dataIndex: 'p90', align: 'right', format: 'num' },
                  { title: '报价金额合计', dataIndex: 'amountSum', align: 'right', format: 'money' },
                  { title: '最低', dataIndex: 'amountMin', align: 'right', format: 'money' },
                  { title: '最高', dataIndex: 'amountMax', align: 'right', format: 'money' },
                ]}
              />
            </ChartCard>
          </Col>
        </Row>
      </div>

      <div style={{ marginTop: 16 }}>
        <ChartCard title="人员明细" note="按赢单率降序；未认领询盘不入人员分母">
          <DataTable
            rowKey="personId"
            loading={p.isLoading}
            rows={personRows}
            columns={[
              { title: '人员', dataIndex: 'name' },
              { title: '持有', dataIndex: 'owned', align: 'right', format: 'int' },
              { title: '赢单', dataIndex: 'won', align: 'right', format: 'int' },
              { title: '赢单率', dataIndex: 'winRate', align: 'right', format: 'pct' },
              { title: '报价→赢单', dataIndex: 'quotationWinRate', align: 'right', format: 'pct' },
              { title: '跟进覆盖', dataIndex: 'touchRate', align: 'right', format: 'pct' },
              { title: '负载上限', dataIndex: 'loadCap', align: 'right', format: 'int' },
              { title: '负载率', dataIndex: 'loadRate', align: 'right', format: 'pct' },
            ]}
          />
        </ChartCard>
      </div>

      <div style={{ marginTop: 12 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          未开放：寄样转化率（sample_record 无状态与费用列）、回款 / 账期 / 出运 / 毛利（属 ERP 口径）；详见 PRD 第九章。
        </Typography.Text>
      </div>
    </div>
  );
}

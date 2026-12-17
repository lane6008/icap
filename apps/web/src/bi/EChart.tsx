// 通用 ECharts 容器：回调 ref 在容器真正挂载时 init（首帧 loading 时 div 不在 DOM，useEffect [] 会漏初始化），
// ResizeObserver 自适应；单点数据强制显示 symbol（演示数据稀疏避免看不出有线）。
// 仅渲染，不做口径运算（口径已在 @icap/domain + api 侧完成）。
import { useCallback, useEffect, useRef } from 'react';
import { Empty, Spin } from 'antd';
import { echarts } from './echarts.js';

type Option = Record<string, unknown>;

interface EChartProps {
  option: Option | null;
  height?: number;
  loading?: boolean;
  /** 无数据时的兜底文案；为空则不渲染兜底。 */
  empty?: string;
}

/** 单点折线强制显示 symbol（数据点 <=1 时避免"看不出有线"）。 */
function withSinglePointSymbol(opt: Option): Option {
  const series = (opt.series as Option[] | undefined) ?? [];
  if (!Array.isArray(series)) return opt;
  return {
    ...opt,
    series: series.map((s) => {
      if (s && (s.type === 'line' || s.type === 'scatter')) {
        const data = (s.data as unknown[]) ?? [];
        if (data.length <= 1) return { showSymbol: true, symbolSize: 10, ...s };
      }
      return s;
    }),
  };
}

export function EChart({ option, height = 280, loading = false, empty }: EChartProps) {
  const chartRef = useRef<ReturnType<typeof echarts.init> | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);
  // 容器挂载时刻可能早于/晚于 option effect（如数据已缓存的首帧），用 ref 保证 init 时能拿到最新 option。
  const optionRef = useRef(option);
  optionRef.current = option;

  const setHost = useCallback((host: HTMLDivElement | null) => {
    if (!host) {
      roRef.current?.disconnect();
      roRef.current = null;
      chartRef.current?.dispose();
      chartRef.current = null;
      return;
    }
    const chart = echarts.init(host);
    chartRef.current = chart;
    const opt = optionRef.current;
    if (opt) chart.setOption(withSinglePointSymbol(opt), true);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(host);
    roRef.current = ro;
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (option) {
      chart.setOption(withSinglePointSymbol(option), true);
      chart.resize();
    }
  }, [option]);

  if (loading) {
    return (
      <div style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Spin />
      </div>
    );
  }
  if (!option) {
    return (
      <div style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty ?? '暂无样本'} />
      </div>
    );
  }
  return <div ref={setHost} style={{ width: '100%', height }} />;
}

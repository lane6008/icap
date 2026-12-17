// ECharts 按需注册（不全量 import 'echarts'，避免 web chunk 膨胀触发 vite 产物尺寸告警）。
// 仅登记 M4 经营看板用到的图表类型与组件；新增图型时在此追加，勿在业务组件内直接引 echarts 原包。
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart, RadarChart, FunnelChart, ScatterChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  MarkLineComponent,
  MarkAreaComponent,
  DataZoomComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  RadarChart,
  FunnelChart,
  ScatterChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  TitleComponent,
  MarkLineComponent,
  MarkAreaComponent,
  DataZoomComponent,
  CanvasRenderer,
]);

export { echarts };

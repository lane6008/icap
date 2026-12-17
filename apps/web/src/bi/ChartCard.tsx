// 图卡：Card + 标题 + 一句口径注（含 PRD 出处）+ 空数据兜底 + 内嵌 EChart（或自定义 children，如明细表）。
// 口径注一律浅色文字（禁蓝框 Alert，遵全局纪律）。
import type { ReactNode } from 'react';
import { Card, Typography } from 'antd';
import { EChart } from './EChart.js';

type Option = Record<string, unknown>;

interface ChartCardProps {
  title: string;
  /** 口径注（含 PRD 出处，如「PRD 9.1」）；缺省不显示。 */
  note?: string;
  option?: Option | null;
  height?: number;
  loading?: boolean;
  /** 分母 0 / 无样本时的兜底文案。 */
  empty?: string;
  /** 传入则渲染自定义内容（明细表等），忽略 option/EChart。 */
  children?: ReactNode;
}

export function ChartCard({ title, note, option = null, height = 280, loading = false, empty, children }: ChartCardProps) {
  return (
    <Card
      size="small"
      title={title}
      style={{ height: '100%' }}
      styles={{ body: { paddingTop: 12 } }}
    >
      {note ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>
          {note}
        </Typography.Paragraph>
      ) : null}
      {children !== undefined ? children : <EChart option={option} height={height} loading={loading} empty={empty} />}
    </Card>
  );
}

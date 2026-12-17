// 明细表格：列渲染复用 labels.ts（dim/field 走中文映射），数字走 theme 格式化。
// 支持自定义 render（覆盖默认），列级 labels 优先于全局（规避跨模块同名键覆盖）。
import type { CSSProperties, ReactNode } from 'react';
import { Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { dimLabel, valueLabel } from '../pages/ops/labels.js';
import { fmtInt, fmtMoney, fmtNum, fmtPct } from './theme.js';

export interface BiColumn {
  title: string;
  dataIndex: string;
  key?: string;
  width?: number;
  align?: 'left' | 'right' | 'center';
  /** 该列取值按枚举码渲染中文。 */
  dim?: boolean;
  /** 传入字段名走字段级标签（列级优先）。 */
  field?: string;
  /** 数值格式化。 */
  format?: 'int' | 'money' | 'pct' | 'num';
  render?: (value: unknown, row: Record<string, unknown>) => ReactNode;
}

interface DataTableProps {
  rows: Record<string, unknown>[];
  columns: BiColumn[];
  rowKey?: string | ((row: Record<string, unknown>, index?: number) => string);
  loading?: boolean;
  size?: 'small' | 'middle';
  onRow?: (row: Record<string, unknown>) => { onClick?: () => void; style?: CSSProperties };
}

function defaultRender(col: BiColumn, value: unknown, row: Record<string, unknown>): ReactNode {
  if (value === null || value === undefined || value === '') return <Typography.Text type="secondary">—</Typography.Text>;
  if (col.render) return col.render(value, row);
  if (col.format) {
    const n = Number(value);
    if (col.format === 'pct') return fmtPct(n);
    if (col.format === 'money') return fmtMoney(n);
    if (col.format === 'int') return fmtInt(n);
    return fmtNum(n);
  }
  if (col.field) return valueLabel(col.field, value);
  if (col.dim) return dimLabel(value);
  return String(value);
}

export function DataTable({ rows, columns, rowKey = 'key', loading, size = 'small', onRow }: DataTableProps) {
  const cols: ColumnsType<Record<string, unknown>> = columns.map((c) => ({
    title: c.title,
    dataIndex: c.dataIndex,
    key: c.key ?? c.dataIndex,
    width: c.width,
    align: c.align,
    render: (value: unknown, row: Record<string, unknown>) => defaultRender(c, value, row),
  }));
  return <Table columns={cols} dataSource={rows} rowKey={rowKey} loading={loading} size={size} pagination={false} onRow={onRow} scroll={{ x: 'max-content' }} />;
}

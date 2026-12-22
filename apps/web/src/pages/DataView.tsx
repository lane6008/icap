// 通用数据渲染：数组 → antd Table（列由对象键自动推导）；对象 → Descriptions；标量 → 文本。
// 纪律：键名一律经 ops/labels.ts 转中文后再显示（fieldLabel），码值经 renderValue 转中文，
//   未收录的键/值原样透出以便发现缺口；本组件被详情弹窗与只读面板共用。
import { Descriptions, Empty, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { renderValue } from './ops/cells.js';
import { fieldLabel } from './ops/labels.js';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 单个值：长文本保换行，容器递归下钻，标量交 renderValue 做码值中文。 */
/** 报价 15 要素在详情回显时的中文标签（避免全局 quantity 被物流「箱数」占用）。 */
const ELEMENT_CN: Record<string, string> = {
  product_name: '品名', model: '型号', hs_code: 'HS 编码', spec: '规格', quantity: '采购数量',
  unit_price: '单价', currency: '币种', incoterm: '贸易术语', incoterm_place: '交货地点',
  payment_term: '付款条件', lead_time: '交期', validity_days: '报价有效期（天）', moq: '起订量',
  packing: '包装方式', cert_requirement: '认证要求', dest_country: '目的国',
};

/** 字符串若以 { 或 [ 开头且能解析成对象/数组，则按结构化数据渲染，避免在详情弹窗里直接露出代码原文。 */
function parseEmbedded(v: unknown): unknown | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return undefined;
  try {
    const p: unknown = JSON.parse(t);
    if (p !== null && typeof p === 'object') return p;
  } catch {
    // 普通文本含花括号时按原文展示
  }
  return undefined;
}

function cell(v: unknown, key?: string): ReactNode {
  if (v === null || v === undefined || v === '') return <Typography.Text type="secondary">–</Typography.Text>;
  const embedded = parseEmbedded(v);
  if (embedded !== undefined)
    return <div style={{ maxWidth: 560 }}><DataView data={embedded} labels={key === 'elements' ? ELEMENT_CN : undefined} /></div>;
  // 纯标量数组（如闸门红线、出境字段清单）带字段上下文内联渲染，不再拆成无表头单列表（否则码值丢映射）
  if (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object'))
    return <div style={{ maxWidth: 560 }}>{renderValue(v, undefined, undefined, key)}</div>;
  if (isPlainObject(v) || Array.isArray(v))
    return <div style={{ maxWidth: 560 }}><DataView data={v} labels={key === 'elements' ? ELEMENT_CN : undefined} /></div>;
  if (typeof v === 'string' && (v.length > 80 || v.includes('\n')))
    return <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{v}</span>;
  return renderValue(v, undefined, undefined, key);
}

function uniqueKeys(rows: Record<string, unknown>[]): string[] {
  const set: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!set.includes(k)) set.push(k);
  return set;
}

export function DataView({ data, labels }: { data: unknown; labels?: Record<string, string> }) {
  const view = useMemo(() => {
    if (!Array.isArray(data)) return null;
    if (data.length === 0) return <Empty description="无数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />;
    const rows = data.filter(isPlainObject) as Record<string, unknown>[];
    if (rows.length !== data.length) {
      // 标量/混合数组 → 单列表
      const scalarRows = (data as unknown[]).map((v, i) => ({ __i: i, __v: v }));
      const columns: ColumnsType<{ __i: number; __v: unknown }> = [
        { title: '值', dataIndex: '__v', render: (v: unknown) => cell(v) },
      ];
      return <Table size="small" rowKey={(r) => String(r.__i)} columns={columns} dataSource={scalarRows} pagination={{ pageSize: 10, hideOnSinglePage: true }} />;
    }
    const keys = uniqueKeys(rows).slice(0, 12);
    const columns: ColumnsType<Record<string, unknown>> = keys.map((k) => ({
      title: labels?.[k] ?? fieldLabel(k),
      dataIndex: k,
      ellipsis: true,
      render: (v: unknown) => cell(v, k),
    }));
    // antd 已废弃 rowKey 回调的 index 参数：行主键改为预先算入 __rk，无主键时回退行序号
    const keyed = rows.map((r, i) => ({ ...r, __rk: String(r.id ?? r.userId ?? r.inquiryId ?? r.code ?? `row-${i}`) }));
    return (
      <Table
        size="small"
        rowKey="__rk"
        columns={columns}
        dataSource={keyed}
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
        scroll={{ x: 'max-content' }}
      />
    );
  }, [data, labels]);

  if (view) return view;
  if (data === null || data === undefined) return <Empty description="无数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />;
  if (isPlainObject(data)) {
    const entries = Object.entries(data);
    return (
      <Descriptions bordered size="small" column={1}>
        {entries.map(([k, v]) => (
          <Descriptions.Item key={k} label={labels?.[k] ?? fieldLabel(k)}>
            {cell(v, k)}
          </Descriptions.Item>
        ))}
      </Descriptions>
    );
  }
  return <Typography.Text>{String(data)}</Typography.Text>;
}

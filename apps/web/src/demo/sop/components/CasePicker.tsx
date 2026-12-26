import { Segmented, Space, Tag, Typography } from 'antd';
import { useSopDemoStore } from '../store.js';
import type { CaseId } from '../types.js';

const SHORT_LABELS: Record<CaseId, string> = {
  'CASE-A': '案例 A·欧美品牌商成交线',
  'CASE-B': '案例 B·低 MOQ 挽救线',
  'CASE-C': '案例 C·十连环与唤醒线',
};

export function CasePicker(props: { value: CaseId; onChange: (v: CaseId) => void; showMeta?: boolean }) {
  const cases = useSopDemoStore((s) => s.cases);
  const current = cases[props.value];
  return (
    <Space direction="vertical" style={{ width: '100%', marginBottom: 12 }} size={4}>
      <Segmented
        value={props.value}
        onChange={(v) => props.onChange(v as CaseId)}
        options={(Object.keys(SHORT_LABELS) as CaseId[]).map((k) => ({ value: k, label: SHORT_LABELS[k] }))}
      />
      {props.showMeta !== false && current ? (
        <Space wrap>
          <Tag color="blue">{current.level} 级线索</Tag>
          <Tag>国家：{current.country}</Tag>
          <Tag>当前环节：{current.stageLabel}</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            产品：{current.product} · 数量 {current.qty.toLocaleString('zh-CN')} / MOQ {current.moq.toLocaleString('zh-CN')} 件
          </Typography.Text>
        </Space>
      ) : null}
    </Space>
  );
}

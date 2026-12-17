// 统计周期选择器（7 / 30 / 90 / 365 天），值挂 URL ?sinceDays=，四页共享；含「刷新」按钮。
import { Button, Segmented, Space, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';

export const BI_PERIOD_OPTIONS = [7, 30, 90, 365];
export const BI_PERIOD_DEFAULT = 30;

export function useBiPeriod(): number {
  const [params] = useSearchParams();
  const raw = Number(params.get('sinceDays'));
  return BI_PERIOD_OPTIONS.includes(raw) ? raw : BI_PERIOD_DEFAULT;
}

export function PeriodBar() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const value = useBiPeriod();

  const onChange = (v: number) => {
    params.set('sinceDays', String(v));
    setParams(params, { replace: true });
  };

  return (
    <Space style={{ marginBottom: 16, flexWrap: 'wrap' }}>
      <Typography.Text type="secondary" style={{ fontSize: 13 }}>
        统计周期
      </Typography.Text>
      <Segmented
        value={value}
        onChange={(v) => onChange(Number(v))}
        options={BI_PERIOD_OPTIONS.map((d) => ({ label: `近 ${d} 天`, value: d }))}
      />
      <Button
        size="small"
        icon={<ReloadOutlined />}
        onClick={() => void queryClient.invalidateQueries({ queryKey: ['bi'] })}
      >
        刷新
      </Button>
    </Space>
  );
}

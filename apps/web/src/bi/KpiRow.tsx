// 顶部 KPI 方框排（复用 antd Statistic）；tone 语义对齐现有 StatCardDef。值已由后端算好，此处仅格式化。
import { Card, Col, Row, Statistic, Tooltip, Typography } from 'antd';
import { InfoCircleOutlined } from '@ant-design/icons';
import { TONE_COLOR, fmtInt, fmtMoney, fmtPct } from './theme.js';

export interface KpiDef {
  key: string;
  label: string;
  value: number | null;
  format?: 'int' | 'money' | 'pct';
  tone?: 'good' | 'info' | 'warn' | 'danger' | 'neutral';
  /** 悬浮口径说明。 */
  hint?: string;
}

function render(v: number | null, format?: string): string {
  if (v === null) return '—';
  if (format === 'money') return fmtMoney(v);
  if (format === 'pct') return fmtPct(v);
  return fmtInt(v);
}

export function KpiRow({ items, span = 4 }: { items: KpiDef[]; span?: number }) {
  return (
    <Row gutter={[12, 12]}>
      {items.map((it) => (
        <Col key={it.key} xs={12} sm={8} md={span} lg={span} xl={span}>
          <Card size="small" styles={{ body: { padding: '12px 16px' } }}>
            <Statistic
              title={
                <span>
                  {it.label}
                  {it.hint ? (
                    <Tooltip title={it.hint}>
                      <InfoCircleOutlined style={{ marginLeft: 4, color: '#bfbfbf' }} />
                    </Tooltip>
                  ) : null}
                </span>
              }
              value={render(it.value, it.format)}
              valueStyle={{ color: it.tone ? TONE_COLOR[it.tone] : undefined, fontSize: 22 }}
            />
            {it.value === null ? (
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                暂无样本
              </Typography.Text>
            ) : null}
          </Card>
        </Col>
      ))}
    </Row>
  );
}

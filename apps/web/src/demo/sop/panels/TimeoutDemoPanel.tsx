import { useState } from 'react';
import { Button, Card, Col, InputNumber, Row, Space, Typography, message } from 'antd';
import { useSopDemoStore } from '../store.js';
import { PLAYBOOK_STEPS } from '../fixtures.js';
import { DemoShell } from '../components/Common.js';

export function TimeoutDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const rhythm = useSopDemoStore((s) => s.rhythm);
  const updateRhythm = useSopDemoStore((s) => s.updateRhythm);
  const [gaps, setGaps] = useState<number[]>(rhythm.stepGapsWorkdays);
  const [s5Second, setS5Second] = useState(rhythm.s5SecondWorkdays);
  const [s5Third, setS5Third] = useState(rhythm.s5ThirdWorkdays);

  return (
    <DemoShell title="SOP 演示：十连环前密后疏节奏与 S5 超时参数预览" subtitle="对应表2 第6项节奏参数（WP-06）。保存只更新本地演示排期参数，不修改正式 M6-06 超时规则" readOnly={readOnly}>
      <Card size="small" title="十连环价值触点间隔（工作日）" extra={!readOnly ? <Button type="primary" size="small" onClick={() => { updateRhythm({ stepGapsWorkdays: gaps, s5SecondWorkdays: s5Second, s5ThirdWorkdays: s5Third }); message.success('演示节奏参数已保存（跟单十连环排期即时采用）'); }}>保存演示参数</Button> : null}>
        <Row gutter={[12, 12]}>
          {PLAYBOOK_STEPS.map((s, i) => (
            <Col xs={12} md={6} lg={3} key={s.index} style={{ minWidth: 150 }}>
              <Typography.Text style={{ fontSize: 12, display: 'block' }}>{`第 ${s.index + 1} 步间隔`}</Typography.Text>
              <InputNumber min={1} max={90} value={gaps[i] ?? s.gapWorkdays} disabled={readOnly} onChange={(v) => setGaps((g) => g.map((x, idx) => (idx === i ? (v ?? 1) : x)))} />
              <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block' }}>工作日</Typography.Text>
            </Col>
          ))}
        </Row>
        <Row gutter={24} style={{ marginTop: 16 }}>
          <Col xs={24} md={8}>
            <Typography.Text>S5-2 二次跟进演示超时（工作日）：</Typography.Text>
            <InputNumber min={1} max={30} value={s5Second} disabled={readOnly} onChange={(v) => setS5Second(v ?? 7)} style={{ marginLeft: 8 }} />
          </Col>
          <Col xs={24} md={8}>
            <Typography.Text>S5-3 三次跟进演示超时（工作日）：</Typography.Text>
            <InputNumber min={1} max={45} value={s5Third} disabled={readOnly} onChange={(v) => setS5Third(v ?? 14)} style={{ marginLeft: 8 }} />
          </Col>
        </Row>
        <Space direction="vertical" style={{ marginTop: 12 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            说明：剧本默认前密后疏间隔为 1 / 2 / 3 / 5 / 7 / 7 / 7 / 14 个工作日，避免把 72 小时-1 周-2 周-1 月的线性慢节奏机械套用到所有触点。
          </Typography.Text>
        </Space>
      </Card>
    </DemoShell>
  );
}

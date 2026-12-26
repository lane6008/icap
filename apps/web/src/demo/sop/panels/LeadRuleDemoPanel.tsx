import { useState } from 'react';
import { Card, Col, InputNumber, Row, Slider, Space, Switch, Tag, Typography } from 'antd';
import { LEAD_LEVEL_LABELS, labelOf } from '../labels.js';
import { evaluateLeadScore } from '../rules.js';
import { DemoShell } from '../components/Common.js';

export function LeadRuleDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const [dims, setDims] = useState({ background: 85, completeness: 75, urgency: 80, match: 88, interaction: 70, moqPercent: 100, substitutable: true });
  const res = evaluateLeadScore({ ...dims, moqRatio: dims.moqPercent / 100 });

  const sliderRow = (label: string, key: 'background' | 'completeness' | 'urgency' | 'match' | 'interaction') => (
    <Col xs={24} md={12} key={key}>
      <Typography.Text>{label}：{dims[key]} 分</Typography.Text>
      <Slider min={0} max={100} value={dims[key]} disabled={readOnly} onChange={(v) => setDims((d) => ({ ...d, [key]: v }))} />
    </Col>
  );

  return (
    <DemoShell title="SOP 演示：线索等级规则试算（MOQ 达成与工艺可替代性）" subtitle="对应表2 第1项（WP-01）。此处参数仅作本地试算，不修改正式 M6-03 规则" readOnly={readOnly}>
      <Row gutter={16}>
        <Col xs={24} lg={16}>
          <Card size="small" title="五维权重试算（背景25% / 完整25% / 紧急20% / 匹配15% / 互动15%）">
            <Row gutter={[16, 4]}>
              {sliderRow('背景实力', 'background')}
              {sliderRow('需求完整度', 'completeness')}
              {sliderRow('采购紧急度', 'urgency')}
              {sliderRow('产品匹配度', 'match')}
              {sliderRow('互动积极度', 'interaction')}
              <Col xs={24} md={12} style={{ marginTop: 12 }}>
                <Space direction="vertical">
                  <span>MOQ 达成比例（%）：</span>
                  <InputNumber min={0} max={200} value={dims.moqPercent} disabled={readOnly} onChange={(v) => setDims((d) => ({ ...d, moqPercent: v ?? 100 }))} />
                </Space>
              </Col>
              <Col xs={24} md={12} style={{ marginTop: 12 }}>
                <Space direction="vertical">
                  <span>可通过现货/贴纸/拼单替代：</span>
                  <Switch checked={dims.substitutable} disabled={readOnly} onChange={(v) => setDims((d) => ({ ...d, substitutable: v }))} checkedChildren="可替代" unCheckedChildren="不可替代" />
                </Space>
              </Col>
            </Row>
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card size="small" title="试算结果">
            <div style={{ fontSize: 36, fontWeight: 700, color: res.level === 'A' ? '#237804' : res.level === 'B' ? '#1677ff' : '#d46b08' }}>{res.score} 分</div>
            <Tag color={res.level === 'A' ? 'green' : res.level === 'B' ? 'blue' : 'orange'} style={{ marginTop: 8 }}>{labelOf(LEAD_LEVEL_LABELS, res.level)}</Tag>
            <Typography.Paragraph style={{ marginTop: 12, marginBottom: 0 }}>{res.strategyLabel}</Typography.Paragraph>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
              说明：不设国别一刀切歧视规则；MOQ 不足但可替代时给补救加分与替代方案指引。
            </Typography.Paragraph>
          </Card>
        </Col>
      </Row>
    </DemoShell>
  );
}

import { useState } from 'react';
import { Button, Card, Checkbox, Col, Input, InputNumber, Progress, Radio, Row, Segmented, Select, Slider, Space, Table, Tag, Typography, message } from 'antd';
import {
  APPROVAL_KIND_LABELS,
  INCOTERM_LABELS,
  PAYMENT_TERM_LABELS,
  QUOTE_NATURE_LABELS,
  QUOTE_STATUS_LABELS,
  labelOf,
} from '../labels.js';
import { buildValueArgumentDraft, calcTierMargins, evaluateRequirementReadiness, explainQuoteApproval } from '../rules.js';
import { useSopDemoStore } from '../store.js';
import type { CaseId, TierInput } from '../types.js';
import { CasePicker } from '../components/CasePicker.js';
import { DemoShell } from '../components/Common.js';
import { OpenApprovalCenterButton } from '../components/ApprovalCenter.js';

const CONCESSION_OPTIONS = [
  '数量提升一档',
  '定金比例提高至 50%',
  '交期弹性延长 10 天',
  '年度框架采购承诺',
  '品牌案例授权',
];

export function QuoteDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const [caseId, setCaseId] = useState<CaseId>('CASE-A');
  const [extendDays, setExtendDays] = useState(10);
  const quotations = useSopDemoStore((s) => s.quotations);
  const cases = useSopDemoStore((s) => s.cases);
  const factSheet = useSopDemoStore((s) => s.factSheet);
  const updateQuotation = useSopDemoStore((s) => s.updateQuotation);
  const submitQuoteApproval = useSopDemoStore((s) => s.submitQuoteApproval);
  const requestQuoteExtend = useSopDemoStore((s) => s.requestQuoteExtend);
  const requestPriceTermCountersign = useSopDemoStore((s) => s.requestPriceTermCountersign);

  const q = quotations[caseId];
  const readiness = evaluateRequirementReadiness(cases[caseId].profile);
  const tierRows = calcTierMargins(q.tiers, q.baseUnitCost, q.moldFeeUsd, q.freightTotalUsd);
  const explain = explainQuoteApproval({
    discountRate: q.discountRate,
    amountUsd: q.amountUsd,
    paymentRiskLabel: q.paymentRiskLabel,
    incoterm: q.incoterm,
  });

  const updateTier = (index: number, patch: Partial<TierInput>): void => {
    const nextTiers = q.tiers.map((t, idx) => (idx === index ? { ...t, ...patch } : t));
    updateQuotation(caseId, { tiers: nextTiers });
  };

  const showResult = (res: { ok: boolean; message: string }): void => {
    if (res.ok) message.success(res.message);
    else message.warning(res.message);
  };

  return (
    <DemoShell
      title="SOP 演示：报价完备度、阶梯毛利、分级审批与让步交换"
      subtitle="对应表2 第8、9、10、11项（WP-08/09/10/11）。与上方正式报价台账相互独立，审批提交到本地演示审批中心"
      readOnly={readOnly}
      extra={<OpenApprovalCenterButton readOnly={readOnly} />}
    >
      <CasePicker value={caseId} onChange={setCaseId} />

      <Row gutter={[12, 12]}>
        <Col xs={24} lg={9}>
          <Card size="small" title={`报价前需求条件核对（完备度 ${readiness.percent}%）`}>
            <Progress percent={readiness.percent} size="small" status={readiness.percent >= 75 ? 'success' : 'active'} />
            <Space wrap style={{ marginTop: 8 }}>
              {readiness.items.map((it) => (
                <Tag key={it.key} color={it.ready ? 'green' : 'orange'}>{`${it.ready ? '已具备' : '待补充'}：${it.label}`}</Tag>
              ))}
            </Space>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
              可在「跟单 → SOP 演示」的需求画像页签补全画像后再回来核对。
            </Typography.Paragraph>
          </Card>
        </Col>
        <Col xs={24} lg={15}>
          <Card size="small" title="报价性质、贸易条款与汇率偏差" extra={<Tag color={q.status === 'approved' ? 'green' : q.status === 'pending' ? 'orange' : q.status === 'rejected' ? 'red' : 'default'}>{labelOf(QUOTE_STATUS_LABELS, q.status)}</Tag>}>
            <Space direction="vertical" style={{ width: '100%' }} size={8}>
              <Space wrap>
                <span>报价性质：</span>
                <Segmented
                  value={q.nature}
                  disabled={readOnly}
                  onChange={(v) => updateQuotation(caseId, { nature: v as 'formal' | 'indicative' })}
                  options={Object.keys(QUOTE_NATURE_LABELS).map((k) => ({ value: k, label: labelOf(QUOTE_NATURE_LABELS, k) }))}
                />
                {q.nature === 'indicative' ? <Tag color="orange">非约束估算 · 仅供参考 · 不可作正式凭证</Tag> : <Tag color="blue">正式商务报价</Tag>}
              </Space>
              <Space wrap>
                <span>贸易术语：</span>
                <Select style={{ width: 210 }} value={q.incoterm} disabled={readOnly} options={Object.keys(INCOTERM_LABELS).map((k) => ({ value: k, label: labelOf(INCOTERM_LABELS, k) }))} onChange={(v) => updateQuotation(caseId, { incoterm: v })} />
                <span>付款方式：</span>
                <Select style={{ width: 230 }} value={q.paymentTerm} disabled={readOnly} options={Object.keys(PAYMENT_TERM_LABELS).map((k) => ({ value: k, label: labelOf(PAYMENT_TERM_LABELS, k) }))} onChange={(v) => updateQuotation(caseId, { paymentTerm: v })} />
              </Space>
              <Space wrap>
                <span>付款风险：</span>
                <Select style={{ width: 100 }} value={q.paymentRiskLabel} disabled={readOnly} options={['低', '中', '高', '极高'].map((v) => ({ value: v, label: v }))} onChange={(v) => updateQuotation(caseId, { paymentRiskLabel: v })} />
                <span>汇率偏差（%）：</span>
                <InputNumber min={0} max={20} step={0.5} value={q.fxDeviationPct} disabled={readOnly} onChange={(v) => updateQuotation(caseId, { fxDeviationPct: v ?? 0 })} />
                <span>有效期（天）：</span>
                <InputNumber min={1} max={120} value={q.validityDays} disabled={readOnly} onChange={(v) => updateQuotation(caseId, { validityDays: v ?? 15 })} />
              </Space>
            </Space>
          </Card>
        </Col>
      </Row>

      <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
        <Col xs={24} lg={15}>
          <Card size="small" title="阶梯报价与毛利率试算（单件摊销 = 基础成本 + 模具/数量 + 运费/数量，毛利红线 15%）">
            <Table
              rowKey={(r) => String(r.qty)}
              size="small"
              pagination={false}
              dataSource={tierRows}
              columns={[
                { title: '选用', width: 64, render: (_: unknown, _r, idx) => <Radio checked={q.selectedTierIndex === idx} disabled={readOnly} onChange={() => updateQuotation(caseId, { selectedTierIndex: idx })} /> },
                { title: '阶梯数量', width: 140, render: (_: unknown, r, idx) => <InputNumber min={100} step={500} value={r.qty} disabled={readOnly} onChange={(v) => updateTier(idx, { qty: v ?? 0 })} /> },
                { title: '报价单价（$）', width: 130, render: (_: unknown, r, idx) => <InputNumber min={0.1} step={0.05} value={r.unitPrice} disabled={readOnly} onChange={(v) => updateTier(idx, { unitPrice: v ?? 0.1 })} /> },
                { title: '摊销成本', width: 100, dataIndex: 'allocatedCost' },
                { title: '毛利率', width: 150, render: (_: unknown, r) => <Tag color={r.belowFloor ? 'red' : 'green'}>{(r.marginRate * 100).toFixed(1)}%{r.belowFloor ? ' 触发审批' : ''}</Tag> },
              ]}
            />
            <Space direction="vertical" style={{ width: '100%', marginTop: 12 }} size={4}>
              <Typography.Text>申请折扣：{(q.discountRate * 100).toFixed(0)}%（折扣后选中档总额约 {q.amountUsd.toLocaleString('zh-CN')} 美元）</Typography.Text>
              <Slider min={0} max={30} value={Math.round(q.discountRate * 100)} disabled={readOnly} onChange={(v) => updateQuotation(caseId, { discountRate: v / 100 })} />
            </Space>
          </Card>
        </Col>
        <Col xs={24} lg={9}>
          <Card size="small" title="报价分级审批落档预判">
            <Tag color={explain.tierKey === 'self' ? 'green' : explain.tierKey === 'supervisor' ? 'orange' : 'red'} style={{ fontSize: 14, padding: '4px 10px' }}>{explain.tierLabel}</Tag>
            <div style={{ marginTop: 10 }}>
              {explain.reasons.map((r) => <div key={r} style={{ fontSize: 13, marginBottom: 4 }}>· {r}</div>)}
            </div>
            <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
              审批链：{explain.chainLabels.join(' → ')}
            </Typography.Text>
          </Card>
        </Col>
      </Row>

      <Card size="small" title="让步交换条件（折扣让利必须换取对价）" style={{ marginTop: 12 }}>
        <Checkbox.Group
          value={q.concessions}
          disabled={readOnly}
          onChange={(vals) => updateQuotation(caseId, { concessions: vals.map(String) })}
          options={CONCESSION_OPTIONS}
        />
        <Space direction="vertical" style={{ width: '100%', marginTop: 10 }}>
          <Input
            placeholder="补充让步条件明细（例如：年采购承诺不低于 120,000 件，分 4 个季度提货）"
            value={q.concessionNote}
            disabled={readOnly}
            onChange={(e) => updateQuotation(caseId, { concessionNote: e.target.value })}
          />
          <Space wrap>
            <Button disabled={readOnly} onClick={() => {
              updateQuotation(caseId, { valueArgumentDraft: buildValueArgumentDraft(factSheet), negotiationRound: q.negotiationRound + 1 });
              message.success('价格论证参考已生成（不直接外发）');
            }}>生成价格论证助手参考</Button>
            {!readOnly ? (
              <>
                <Button type="primary" onClick={() => showResult(submitQuoteApproval(caseId))}>提交报价审批（演示）</Button>
                <Space size={4}><span>延期天数</span><InputNumber min={1} max={90} value={extendDays} onChange={(v) => setExtendDays(v ?? 10)} style={{ width: 90 }} /></Space>
                <Button onClick={() => showResult(requestQuoteExtend(caseId, extendDays))}>申请报价延期（演示）</Button>
                <Button onClick={() => showResult(requestPriceTermCountersign(caseId))}>测试汇率与条款会签</Button>
              </>
            ) : null}
          </Space>
        </Space>
        {q.valueArgumentDraft ? (
          <Card size="small" style={{ marginTop: 10, background: '#fafafa' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>价格论证参考（第 {q.negotiationRound} 轮议价准备）：</Typography.Text>
            <div style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{q.valueArgumentDraft}</div>
          </Card>
        ) : null}
        {q.extraApplications.length > 0 ? (
          <Table
            style={{ marginTop: 12 }}
            rowKey={(r) => `${r.kind}-${r.summary}`}
            size="small"
            pagination={false}
            dataSource={q.extraApplications}
            columns={[
              { title: '附加申请类型', dataIndex: 'kind', width: 240, render: (v: string) => labelOf(APPROVAL_KIND_LABELS, v) },
              { title: '申请说明', dataIndex: 'summary' },
              { title: '处理状态', dataIndex: 'statusLabel', width: 120, render: (v: string) => <Tag color={v === '已通过' ? 'green' : v === '已驳回' ? 'red' : 'orange'}>{v}</Tag> },
            ]}
          />
        ) : null}
      </Card>
    </DemoShell>
  );
}

import { useState } from 'react';
import { Button, Card, Form, Input, InputNumber, Radio, Select, Space, Table, Tabs, Tag, Timeline, Typography, message } from 'antd';
import {
  SAMPLE_FEEDBACK_LABELS,
  SAMPLE_FREIGHT_PAYER_LABELS,
  SAMPLE_KIND_LABELS,
  SAMPLE_STATUS_LABELS,
  labelOf,
} from '../labels.js';
import { calcSamplePolicy, demoIsoFromOffset } from '../rules.js';
import { useSopDemoStore } from '../store.js';
import type { SampleDemo, SamplePolicyRule } from '../types.js';
import { DemoModal, DemoShell, ModalFormFooter } from '../components/Common.js';
import { OpenApprovalCenterButton } from '../components/ApprovalCenter.js';

interface CreateFormValues {
  caseId: 'CASE-A' | 'CASE-B' | 'CASE-C';
  kind: SampleDemo['kind'];
  sampleValueUsd: number;
  freightUsd: number;
  freightPayer: 'customer' | 'supplier';
  freightAccount: string;
}

export function SampleDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const samples = useSopDemoStore((s) => s.samples);
  const policies = useSopDemoStore((s) => s.samplePolicies);
  const params = useSopDemoStore((s) => s.approvalParams);
  const cases = useSopDemoStore((s) => s.cases);
  const updateSamplePolicy = useSopDemoStore((s) => s.updateSamplePolicy);
  const createSampleRecord = useSopDemoStore((s) => s.createSampleRecord);
  const shipSample = useSopDemoStore((s) => s.shipSample);
  const advanceSampleTransit = useSopDemoStore((s) => s.advanceSampleTransit);
  const signSampleDemo = useSopDemoStore((s) => s.signSampleDemo);
  const submitSampleFeedback = useSopDemoStore((s) => s.submitSampleFeedback);
  const confirmPresample = useSopDemoStore((s) => s.confirmPresample);

  const [createOpen, setCreateOpen] = useState(false);
  const [shipTarget, setShipTarget] = useState<string | null>(null);
  const [shipForm] = Form.useForm<{ carrier: string; trackingNo: string }>();
  const [createForm] = Form.useForm<CreateFormValues>();
  const [fbTarget, setFbTarget] = useState<string | null>(null);
  const [fbResult, setFbResult] = useState<'positive' | 'neutral' | 'failed'>('positive');
  const [planTarget, setPlanTarget] = useState<string | null>(null);

  const planSample = samples.find((s) => s.id === planTarget) ?? null;

  return (
    <DemoShell
      title="SOP 演示：样品政策矩阵、费用审批、物流轨迹与 3/7/20 反馈"
      subtitle="对应表2 第12、13项（WP-12/13）。样品签收自动生成 3/7/20 工作日反馈任务到销售工作台（M1-02 演示任务驾驶舱），反馈失败可触发退回重报价确认"
      readOnly={readOnly}
      extra={
        <Space wrap>
          {!readOnly ? <Button type="primary" size="small" onClick={() => setCreateOpen(true)}>登记寄样（演示）</Button> : null}
          <OpenApprovalCenterButton readOnly={readOnly} />
        </Space>
      }
    >
      <Tabs
        items={[
          {
            key: 'policy',
            label: '样品费用政策矩阵',
            children: (
              <Card size="small" title="样品费用与运费承担规则（可直接改默认费用与运费默认值保存）">
                <Table<SamplePolicyRule>
                  rowKey="kind"
                  size="small"
                  pagination={false}
                  dataSource={policies}
                  columns={[
                    { title: '样品类型', dataIndex: 'kind', width: 110, render: (v: string) => <Tag color="blue">{labelOf(SAMPLE_KIND_LABELS, v)}</Tag> },
                    { title: '收费政策说明', dataIndex: 'feePolicy' },
                    {
                      title: '默认收取样品费（美元）',
                      dataIndex: 'defaultFeeUsd',
                      width: 200,
                      render: (v: number, p) => (
                        <InputNumber min={0} max={500} value={v} disabled={readOnly || p.kind === 'stock'} onChange={(val) => updateSamplePolicy(p.kind, { defaultFeeUsd: val ?? 0 })} />
                      ),
                    },
                    {
                      title: '默认运费承担方',
                      dataIndex: 'freightDefault',
                      width: 190,
                      render: (v: 'customer' | 'supplier', p) => (
                        <Select
                          style={{ width: 165 }}
                          value={v}
                          disabled={readOnly}
                          options={Object.keys(SAMPLE_FREIGHT_PAYER_LABELS).map((k) => ({ value: k, label: labelOf(SAMPLE_FREIGHT_PAYER_LABELS, k) }))}
                          onChange={(val) => updateSamplePolicy(p.kind, { freightDefault: val })}
                        />
                      ),
                    },
                    { title: '大货抵扣约定', dataIndex: 'offsetText' },
                  ]}
                />
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 10, marginBottom: 0 }}>
                  免审门槛提示：非定制样样品费超过 {params.sampleFeeApproveOverUsd} 美元、定制样超过 {params.customSampleApproveOverUsd} 美元，或我方承担运费超过 {params.sampleFeeApproveOverUsd} 美元时，登记后将自动进入样品费审批（演示），通过后才能录单发货。禁止「先加价再返样费」话术。
                </Typography.Paragraph>
              </Card>
            ),
          },
          {
            key: 'records',
            label: `寄样台账与测试反馈（${samples.length} 条）`,
            children: (
              <Table<SampleDemo>
                rowKey="id"
                size="small"
                dataSource={samples}
                columns={[
                  {
                    title: '样品编号 / 客户',
                    key: 'info',
                    width: 220,
                    render: (_, s) => (
                      <div>
                        <div style={{ fontWeight: 600 }}>{s.id}</div>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{cases[s.caseId].customerName}</Typography.Text>
                        <div><Tag>{labelOf(SAMPLE_KIND_LABELS, s.kind)}</Tag></div>
                      </div>
                    ),
                  },
                  {
                    title: '样品费与运费',
                    key: 'fee',
                    width: 200,
                    render: (_, s) => (
                      <div style={{ fontSize: 12 }}>
                        <div>收样费：{s.feeChargedUsd} 美元</div>
                        <div>运费：{s.freightUsd} 美元（{labelOf(SAMPLE_FREIGHT_PAYER_LABELS, s.freightPayer)}）</div>
                        <Typography.Text type="secondary">{s.offsetText}</Typography.Text>
                      </div>
                    ),
                  },
                  {
                    title: '状态与反馈',
                    key: 'status',
                    width: 220,
                    render: (_, s) => (
                      <Space direction="vertical" size={4}>
                        <Tag color={s.status === 'signed' ? 'green' : s.status === 'pending_fee' ? 'orange' : 'blue'}>{labelOf(SAMPLE_STATUS_LABELS, s.status)}</Tag>
                        <Tag color={s.feedbackResult === 'positive' ? 'green' : s.feedbackResult === 'failed' ? 'red' : 'default'}>
                          反馈：{labelOf(SAMPLE_FEEDBACK_LABELS, s.feedbackResult)}
                        </Tag>
                        {s.kind === 'pre' ? <Tag color={s.presampleConfirmed ? 'green' : 'default'}>{s.presampleConfirmed ? '产前样已确认' : '产前样待确认'}</Tag> : null}
                        {s.failReturnApproved ? <Tag color="purple">失败退回重报价已放行</Tag> : null}
                        {s.carrier ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>{s.carrier}：{s.trackingNo}</Typography.Text> : null}
                      </Space>
                    ),
                  },
                  {
                    title: '操作',
                    key: 'ops',
                    render: (_, s) => (
                      <Space wrap>
                        <Button type="link" size="small" onClick={() => setPlanTarget(s.id)}>轨迹与计划</Button>
                        {!readOnly && s.status === 'ready_to_ship' ? (
                          <Button type="link" size="small" onClick={() => {
                            setShipTarget(s.id);
                            shipForm.setFieldsValue({ carrier: 'DHL', trackingNo: `DHL${Date.now().toString().slice(-8)}` });
                          }}>录单发货</Button>
                        ) : null}
                        {!readOnly && (s.status === 'shipped' || s.status === 'in_transit') ? (
                          <Button type="link" size="small" onClick={() => { advanceSampleTransit(s.id); message.success('演示物流轨迹已推进'); }}>推进轨迹</Button>
                        ) : null}
                        {!readOnly && (s.status === 'shipped' || s.status === 'in_transit') ? (
                          <Button type="link" size="small" onClick={() => { signSampleDemo(s.id); message.success('已模拟客户签收：自动生成 3/7/20 工作日反馈任务，请到销售工作台演示任务池查看'); }}>模拟签收</Button>
                        ) : null}
                        {!readOnly && s.status === 'signed' ? (
                          <Button type="link" size="small" onClick={() => { setFbTarget(s.id); setFbResult('positive'); }}>填写反馈</Button>
                        ) : null}
                        {!readOnly && s.kind === 'pre' && !s.presampleConfirmed && s.status !== 'draft' && s.status !== 'pending_fee' ? (
                          <Button type="link" size="small" onClick={() => { confirmPresample(s.id); message.success('产前样已确认放行大货'); }}>确认产前样</Button>
                        ) : null}
                      </Space>
                    ),
                  },
                ]}
              />
            ),
          },
        ]}
      />

      <DemoModal
        title="登记寄样申请（演示）"
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        width={640}
        footer={<ModalFormFooter formId="sop-sample-create-form" okText="提交登记" onCancel={() => setCreateOpen(false)} />}
      >
        <Form<CreateFormValues>
          id="sop-sample-create-form"
          form={createForm}
          layout="vertical"
          initialValues={{ caseId: 'CASE-A', kind: 'stock', sampleValueUsd: 120, freightUsd: 80, freightPayer: 'customer', freightAccount: '' }}
          onFinish={(vals) => {
            const res = createSampleRecord(vals);
            if (res.ok) {
              message.success(res.message);
              setCreateOpen(false);
            } else {
              message.warning(res.message);
            }
          }}
        >
          <Form.Item noStyle shouldUpdate>
            {() => {
              const kind = createForm.getFieldValue('kind') as SampleDemo['kind'];
              const fv = createForm.getFieldsValue() as CreateFormValues;
              const calc = calcSamplePolicy({ ...fv, policies, params });
              return (
                <>
                  <Form.Item name="caseId" label="所属演示案例" rules={[{ required: true }]}>
                    <Select options={(Object.keys(cases) as ('CASE-A' | 'CASE-B' | 'CASE-C')[]).map((k) => ({ value: k, label: cases[k].title }))} />
                  </Form.Item>
                  <Form.Item name="kind" label="样品类型" rules={[{ required: true }]}>
                    <Select options={Object.keys(SAMPLE_KIND_LABELS).map((k) => ({ value: k, label: labelOf(SAMPLE_KIND_LABELS, k) }))} />
                  </Form.Item>
                  <Form.Item name="sampleValueUsd" label="样品货值（美元）" rules={[{ required: true }]}>
                    <InputNumber min={0} max={5000} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name="freightUsd" label="预估运费（美元）" rules={[{ required: true }]}>
                    <InputNumber min={0} max={2000} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name="freightPayer" label="运费承担方" rules={[{ required: true }]}>
                    <Select options={Object.keys(SAMPLE_FREIGHT_PAYER_LABELS).map((k) => ({ value: k, label: labelOf(SAMPLE_FREIGHT_PAYER_LABELS, k) }))} />
                  </Form.Item>
                  <Form.Item name="freightAccount" label="客户到付账号（选客户承担时填写）">
                    <Input placeholder={kind === 'stock' ? '例如：DHL 到付账号 123456789' : '可留空'} />
                  </Form.Item>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>{calc.reason}（当前预计收样品费 {calc.feeChargedUsd} 美元）</Typography.Text>
                </>
              );
            }}
          </Form.Item>
        </Form>
      </DemoModal>

      <DemoModal
        title="录入快递公司与单号（演示发货）"
        open={Boolean(shipTarget)}
        onClose={() => setShipTarget(null)}
        width={560}
        footer={<ModalFormFooter formId="sop-sample-ship-form" okText="确认寄出" onCancel={() => setShipTarget(null)} />}
      >
        <Form
          id="sop-sample-ship-form"
          form={shipForm}
          layout="vertical"
          onFinish={(vals: { carrier: string; trackingNo: string }) => {
            if (!shipTarget) return;
            const res = shipSample(shipTarget, vals.carrier, vals.trackingNo);
            if (res.ok) {
              message.success(res.message);
              setShipTarget(null);
            } else message.warning(res.message);
          }}
        >
          <Form.Item name="carrier" label="快递公司" rules={[{ required: true, message: '请填写快递公司' }]}><Input /></Form.Item>
          <Form.Item name="trackingNo" label="运单号" rules={[{ required: true, message: '请填写运单号' }]}><Input /></Form.Item>
        </Form>
      </DemoModal>

      <DemoModal
        title="样品测试反馈（演示）"
        open={Boolean(fbTarget)}
        onClose={() => setFbTarget(null)}
        width={620}
        footer={
          <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setFbTarget(null)}>取消</Button>
            <Button type="primary" onClick={() => {
              if (!fbTarget) return;
              const text = submitSampleFeedback(fbTarget, fbResult);
              message.info(text);
              setFbTarget(null);
            }}>保存反馈</Button>
          </Space>
        }
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          反馈「测试失败」且样品为定制样或开启了「失败一律复核」参数时，会自动生成「样品失败回退确认」演示审批，通过后样品可重新寄出（S7 回退 S6 演示）。
        </Typography.Paragraph>
        <Radio.Group value={fbResult} onChange={(e) => setFbResult(e.target.value)}>
          <Radio value="positive">测试通过 / 正面反馈</Radio>
          <Radio value="neutral">一般 / 待改进</Radio>
          <Radio value="failed">测试失败（触发回退评估）</Radio>
        </Radio.Group>
      </DemoModal>

      <DemoModal title={`物流轨迹与反馈排期：${planSample?.id ?? ''}`} open={Boolean(planSample)} onClose={() => setPlanTarget(null)} width={720}>
        {planSample ? (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Card size="small" title="演示物流时间轴">
              <Timeline
                items={planSample.timeline.map((t) => ({ children: `${demoIsoFromOffset(t.dayOffset)} · ${t.text}` }))}
              />
            </Card>
            <Card size="small" title="签收后 3 / 7 / 20 工作日反馈计划（自动派至销售工作台演示任务池）">
              {planSample.feedbackPlan.length > 0 ? (
                planSample.feedbackPlan.map((p, idx) => (
                  <div key={`${p.dueIso}-${idx}`} style={{ padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                    <Tag color={p.done ? 'green' : 'blue'}>{p.done ? '已完成' : '待反馈'}</Tag>
                    <span>{p.label}（计划日期：{p.dueIso}）</span>
                  </div>
                ))
              ) : (
                <Typography.Text type="secondary">签收后自动生成 3/7/20 反馈计划</Typography.Text>
              )}
            </Card>
          </Space>
        ) : null}
      </DemoModal>
    </DemoShell>
  );
}

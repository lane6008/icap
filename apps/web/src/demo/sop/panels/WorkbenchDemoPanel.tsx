import { useState } from 'react';
import { Button, Card, Col, InputNumber, Progress, Row, Select, Slider, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import {
  SAMPLE_FEEDBACK_LABELS,
  TASK_STATUS_LABELS,
  TASK_TYPE_LABELS,
  labelOf,
} from '../labels.js';
import { composeReviveDraft, explainQuoteApproval } from '../rules.js';
import { useSopDemoStore } from '../store.js';
import type { DemoTask } from '../types.js';
import { ApprovalCenterPanel } from '../components/ApprovalCenter.js';
import { DemoModal, DemoShell, DraftBodyBox } from '../components/Common.js';

export function WorkbenchDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [fbTask, setFbTask] = useState<DemoTask | null>(null);
  const [fbResult, setFbResult] = useState<'positive' | 'neutral' | 'failed'>('positive');
  const [wakePreview, setWakePreview] = useState<{ taskId: string; body: string } | null>(null);
  const [simDiscount, setSimDiscount] = useState(8);
  const [simAmount, setSimAmount] = useState(45000);

  const tasks = useSopDemoStore((s) => s.tasks);
  const samples = useSopDemoStore((s) => s.samples);
  const cases = useSopDemoStore((s) => s.cases);
  const factSheet = useSopDemoStore((s) => s.factSheet);
  const demoDayOffset = useSopDemoStore((s) => s.demoDayOffset);
  const approvals = useSopDemoStore((s) => s.approvals);
  const params = useSopDemoStore((s) => s.approvalParams);

  const completeTask = useSopDemoStore((s) => s.completeTask);
  const submitSampleFeedback = useSopDemoStore((s) => s.submitSampleFeedback);
  const fastForwardDays = useSopDemoStore((s) => s.fastForwardDays);

  const filtered = tasks.filter((t) => typeFilter === 'all' || t.type === typeFilter);
  const openCount = tasks.filter((t) => t.status === 'open').length;
  const doneCount = tasks.length - openCount;
  const pendingApprovalCount = approvals.filter((a) => a.status === 'pending').length;
  const explain = explainQuoteApproval({ discountRate: simDiscount / 100, amountUsd: simAmount, paymentRiskLabel: '低', incoterm: 'FOB' });

  return (
    <DemoShell
      title="SOP 演示：销售工作台任务驾驶舱与审批联动"
      subtitle="对应表2 第6、10、13、14、18、19、21项的任务汇聚（M1-02 侧演示）。此处任务由十连环、样品签收、PI 发送、输单唤醒、复购与停滞预警自动生成"
      readOnly={readOnly}
      extra={!readOnly ? (
        <Button size="small" onClick={() => { fastForwardDays(5); message.success(`演示时钟已快进到第 +${demoDayOffset + 5} 天（相对基准日偏移），临期任务自动检查完成`); }}>快进 5 个演示日</Button>
      ) : undefined}
    >
      <Tabs
        items={[
          {
            key: 'tasks',
            label: `演示任务驾驶舱（待处理 ${openCount} / 共 ${tasks.length}）`,
            children: (
              <Card
                size="small"
                title="跨业务自动派单任务池"
                extra={
                  <Select
                    style={{ width: 200 }}
                    value={typeFilter}
                    onChange={setTypeFilter}
                    options={[{ value: 'all', label: '全部任务类型' }, ...Object.keys(TASK_TYPE_LABELS).map((k) => ({ value: k, label: labelOf(TASK_TYPE_LABELS, k) }))]}
                  />
                }
              >
                <Space direction="vertical" style={{ width: '100%', marginBottom: 10 }}>
                  <Progress percent={tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0} size="small" format={(p) => `已核销 ${p ?? 0}%`} />
                </Space>
                <Table<DemoTask>
                  rowKey="id"
                  size="small"
                  dataSource={filtered}
                  columns={[
                    { title: '任务类型', dataIndex: 'type', width: 140, render: (v: string) => <Tag color="blue">{labelOf(TASK_TYPE_LABELS, v)}</Tag> },
                    { title: '任务标题与说明', key: 'title', render: (_, t) => <div><div style={{ fontWeight: 600 }}>{t.title}</div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t.detail}</Typography.Text></div> },
                    { title: '截止日期', dataIndex: 'dueIso', width: 130 },
                    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <Tag color={v === 'done' ? 'green' : 'orange'}>{labelOf(TASK_STATUS_LABELS, v)}</Tag> },
                    {
                      title: '操作',
                      key: 'ops',
                      width: 270,
                      render: (_, t) => {
                        const sample = t.refId ? samples.find((s) => s.id === t.refId) : undefined;
                        return (
                          <Space wrap>
                            {!readOnly && t.status === 'open' && t.type === 'sample_feedback' && sample ? (
                              <>
                                <Button type="link" size="small" onClick={() => { setFbTask(t); setFbResult('positive'); }}>填测试反馈</Button>
                                <Button type="link" size="small" onClick={() => { completeTask(t.id, '已完成样品跟进并记录正面反馈（演示）'); message.success('任务已核销，样品反馈同步更新为正面'); }}>记正面并核销</Button>
                              </>
                            ) : null}
                            {!readOnly && t.status === 'open' && t.type === 'wake' ? (
                              <Button type="link" size="small" onClick={() => setWakePreview({ taskId: t.id, body: composeReviveDraft(cases[t.caseId], factSheet) })}>唤醒话术与核销</Button>
                            ) : null}
                            {!readOnly && t.status === 'open' ? (
                              <Button type="link" size="small" onClick={() => { completeTask(t.id); message.success('演示任务已核销完成'); }}>完成核销</Button>
                            ) : null}
                            {sample ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>样品反馈当前：{labelOf(SAMPLE_FEEDBACK_LABELS, sample.feedbackResult)}</Typography.Text> : null}
                          </Space>
                        );
                      },
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'approvals',
            label: `演示审批待办（${pendingApprovalCount} 单待批）`,
            children: <ApprovalCenterPanel readOnly={readOnly} />,
          },
          {
            key: 'ruleCard',
            label: '审批档位规则卡（试算）',
            children: (
              <Card size="small" title="销售侧报价审批档位规则速查与试算">
                <Row gutter={24}>
                  <Col xs={24} md={12}>
                    <div>试算折扣率：{simDiscount}%</div>
                    <Slider min={0} max={30} value={simDiscount} onChange={setSimDiscount} />
                    <Space style={{ marginTop: 8 }}>
                      <span>报价总额（美元）：</span>
                      <InputNumber min={5000} max={500000} step={5000} value={simAmount} onChange={(v) => setSimAmount(v ?? 50000)} />
                    </Space>
                  </Col>
                  <Col xs={24} md={12}>
                    <Tag color={explain.tierKey === 'self' ? 'green' : explain.tierKey === 'supervisor' ? 'orange' : 'red'}>{explain.tierLabel}</Tag>
                    <div style={{ marginTop: 8 }}>{explain.reasons.map((r) => <div key={r}>· {r}</div>)}</div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>审批链：{explain.chainLabels.join(' → ')}</Typography.Text>
                  </Col>
                </Row>
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
                  当前门控参数：折扣超 5% 让步硬约束{params.concessionHardBlock ? '开启' : '关闭'} · 报价免审延期上限 {params.quoteExtendFreeDays} 天 · 汇率偏差阈值 {params.fxDeviationThresholdPct}%（可在 M6-09 演示参数卡调整）。
                </Typography.Paragraph>
              </Card>
            ),
          },
        ]}
      />

      <DemoModal
        title={`样品测试反馈：${fbTask?.title ?? ''}`}
        open={Boolean(fbTask)}
        onClose={() => setFbTask(null)}
        width={640}
        footer={
          <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setFbTask(null)}>取消</Button>
            <Button type="primary" onClick={() => {
              if (!fbTask?.refId) return;
              const text = submitSampleFeedback(fbTask.refId, fbResult, fbTask.id);
              message.success(text);
              setFbTask(null);
            }}>提交并核销任务</Button>
          </Space>
        }
      >
        <Space direction="vertical">
          <Typography.Text>请选择客户对该样品的测试反馈结果：</Typography.Text>
          <Select
            style={{ width: 320 }}
            value={fbResult}
            onChange={setFbResult}
            options={[
              { value: 'positive', label: labelOf(SAMPLE_FEEDBACK_LABELS, 'positive') },
              { value: 'neutral', label: labelOf(SAMPLE_FEEDBACK_LABELS, 'neutral') },
              { value: 'failed', label: `${labelOf(SAMPLE_FEEDBACK_LABELS, 'failed')}（触发退回重报价评估）` },
            ]}
          />
        </Space>
      </DemoModal>

      <DemoModal
        title="输单客户唤醒任务"
        open={Boolean(wakePreview)}
        onClose={() => setWakePreview(null)}
        width={780}
        footer={
          <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setWakePreview(null)}>关闭</Button>
            {!readOnly && wakePreview ? (
              <Button type="primary" onClick={() => { completeTask(wakePreview.taskId, '已完成唤醒触达（演示）'); message.success('唤醒任务已核销'); setWakePreview(null); }}>已触达，完成核销</Button>
            ) : null}
          </Space>
        }
      >
        {wakePreview ? <DraftBodyBox draft={{ subject: 'Reconnect on sourcing plan', body: wakePreview.body, tier: 'info', evidenceNote: '演示唤醒参考文案（未外发）' }} /> : null}
      </DemoModal>
    </DemoShell>
  );
}

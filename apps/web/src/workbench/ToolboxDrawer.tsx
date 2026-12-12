// WP-18 外贸工具箱首批 5 项抽屉（M1-04-01…05）——只读计算展示。
// 后端 /api/toolbox/*（沿用所属单据 capability，无业务表写入）。
// 纪律：缺参数/待核价 → pending_param/pending_pricing 出提示而非数字；倒计时与 libs/sla 同源。
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Descriptions, Drawer, Empty, Form, Input, InputNumber, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { fieldLabel } from '../pages/ops/labels.js';

const API_BASE = (import.meta as unknown as { env?: { VITE_API_BASE?: string } }).env?.VITE_API_BASE ?? '/api';

type ToolOutcome<T> = { status: 'ok'; data: T } | { status: 'pending_param'; missing: string[] } | { status: 'pending_pricing'; reason: string };

interface Countdown {
  slaWorkHours: number;
  dueAt: string;
  remainingWorkHours: number;
  elapsedWorkHours: number;
  alert: 'ok' | 'yellow' | 'red' | 'breached';
  breached: boolean;
}
interface WonItem {
  key: string;
  label: string;
  done: boolean;
}
interface WonGate {
  passed: boolean;
  items: WonItem[];
  missing: string[];
}
interface FieldChange {
  field: string;
  from: string;
  to: string;
}
interface QuotDiff {
  fromVersion: number;
  toVersion: number;
  changes: FieldChange[];
  priceDirection: 'up' | 'down' | 'unchanged' | 'unknown';
  note: string | null;
}
interface LeadTime {
  orderDate: string;
  shipByDate: string;
  etaDate: string;
  totalCalendarDays: number;
}
interface ContainerPick {
  code: string;
  count: number;
  cbmUtilization: number;
  weightUtilization: number;
}
interface ContainerEstimate {
  cbmPerCarton: number;
  totalCbm: number;
  totalGrossKg: number;
  recommended: ContainerPick;
  options: ContainerPick[];
}

const ALERT_COLOR: Record<Countdown['alert'], string> = { ok: 'green', yellow: 'orange', red: 'red', breached: 'red' };
const DIR_LABEL: Record<QuotDiff['priceDirection'], string> = { up: '↑ 上调', down: '↓ 下调', unchanged: '= 未变', unknown: '? 待定' };

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}/toolbox/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`请求失败（${res.status}）`);
  return (await res.json()) as T;
}

/** 待核价/缺参数提示（不显示数字），ok 时渲染内容。 */
function OutcomeView<T>({ outcome, render }: { outcome: ToolOutcome<T> | null; render: (d: T) => React.ReactNode }) {
  if (!outcome) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="填写参数后计算" />;
  if (outcome.status === 'pending_param') return <Alert type="warning" showIcon message="参数不足" description={`缺少：${outcome.missing.map((x) => fieldLabel(x)).join('、')}（不臆造结果）`} />;
  if (outcome.status === 'pending_pricing') return <Alert type="warning" showIcon message="待核价" description={outcome.reason} />;
  return <>{render(outcome.data)}</>;
}

function FirstResponseTab() {
  const [id, setId] = useState<number | null>(null);
  const m = useMutation({ mutationFn: () => post<{ result: ToolOutcome<Countdown> }>('first-response', { inquiryId: id }) });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space.Compact style={{ width: '100%' }}>
        <InputNumber placeholder="询盘编号" value={id} onChange={setId} style={{ flex: 1 }} />
        <Button type="primary" loading={m.isPending} onClick={() => m.mutate()} disabled={id == null}>
          计算倒计时
        </Button>
      </Space.Compact>
      {m.isError ? <Alert type="error" showIcon message={(m.error as Error).message} /> : null}
      <OutcomeView
        outcome={m.data?.result ?? null}
        render={(d) => (
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="SLA 标准">{d.slaWorkHours} 工作小时</Descriptions.Item>
            <Descriptions.Item label="截止时刻">{new Date(d.dueAt).toLocaleString()}</Descriptions.Item>
            <Descriptions.Item label="剩余">
              <Tag color={ALERT_COLOR[d.alert]}>{d.remainingWorkHours.toFixed(2)} 工作小时</Tag>
              {d.breached ? <Tag color="red">已超时</Tag> : null}
            </Descriptions.Item>
            <Descriptions.Item label="已耗">{d.elapsedWorkHours.toFixed(2)} 工作小时</Descriptions.Item>
          </Descriptions>
        )}
      />
    </Space>
  );
}

function WonChecklistTab() {
  const [id, setId] = useState<number | null>(null);
  const m = useMutation({ mutationFn: () => post<WonGate>('won-checklist', { inquiryId: id }) });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space.Compact style={{ width: '100%' }}>
        <InputNumber placeholder="询盘编号" value={id} onChange={setId} style={{ flex: 1 }} />
        <Button type="primary" loading={m.isPending} onClick={() => m.mutate()} disabled={id == null}>
          校验赢单凭证
        </Button>
      </Space.Compact>
      {m.isError ? <Alert type="error" showIcon message={(m.error as Error).message} /> : null}
      {m.data ? (
        <>
          <Alert
            type={m.data.passed ? 'success' : 'warning'}
            showIcon
            message={m.data.passed ? '赢单门禁：全部凭证齐备（可确认赢单）' : `赢单门禁：未通过，缺 ${m.data.missing.length} 项`}
          />
          <Table<WonItem>
            size="small"
            rowKey="key"
            pagination={false}
            dataSource={m.data.items}
            columns={[
              { title: '凭证', dataIndex: 'label' },
              { title: '状态', dataIndex: 'done', width: 96, render: (v: boolean) => (v ? <Tag color="green">已完成</Tag> : <Tag>未完成</Tag>) },
            ]}
          />
        </>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="填写询盘编号后校验（与后端赢单闸门同一口径）" />
      )}
    </Space>
  );
}

function QuotationDiffTab() {
  const [id, setId] = useState<number | null>(null);
  const m = useMutation({ mutationFn: () => post<ToolOutcome<QuotDiff> & { quotationId: number }>('quotation-diff', { quotationId: id }) });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space.Compact style={{ width: '100%' }}>
        <InputNumber placeholder="报价版本编号（当前版）" value={id} onChange={setId} style={{ flex: 1 }} />
        <Button type="primary" loading={m.isPending} onClick={() => m.mutate()} disabled={id == null}>
          对比上一版本
        </Button>
      </Space.Compact>
      {m.isError ? <Alert type="error" showIcon message={(m.error as Error).message} /> : null}
      <OutcomeView
        outcome={m.data ?? null}
        render={(d) => (
          <>
            <Typography.Paragraph>
              版本 {d.fromVersion} → {d.toVersion}　价格方向：<Tag>{DIR_LABEL[d.priceDirection]}</Tag>
              {d.note ? <Typography.Text type="secondary">（{d.note}）</Typography.Text> : null}
            </Typography.Paragraph>
            {d.changes.length > 0 ? (
              <Table<FieldChange>
                size="small"
                rowKey="field"
                pagination={false}
                dataSource={d.changes}
                columns={[
                  { title: '字段', dataIndex: 'field', render: (v: string) => fieldLabel(v) },
                  { title: '原值', dataIndex: 'from' },
                  { title: '新值', dataIndex: 'to' },
                ]}
              />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无字段变更" />
            )}
          </>
        )}
      />
    </Space>
  );
}

function LeadTimeTab() {
  const [form] = Form.useForm();
  const m = useMutation({ mutationFn: (v: { orderDate: string; productionDays: number; transitDays: number }) => post<ToolOutcome<LeadTime>>('lead-time', v) });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Form form={form} layout="vertical" onFinish={(v) => m.mutate(v)}>
        <Form.Item name="orderDate" label="下单确认日" rules={[{ required: true, message: '必填' }]}>
          <Input type="date" />
        </Form.Item>
        <Form.Item name="productionDays" label="生产周期（天）" rules={[{ required: true, message: '必填' }]}>
          <InputNumber min={0} style={{ width: '100%' }} placeholder="缺项将返回待补参数而非日期" />
        </Form.Item>
        <Form.Item name="transitDays" label="运输周期（天）" rules={[{ required: true, message: '必填' }]}>
          <InputNumber min={0} style={{ width: '100%' }} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={m.isPending}>
          试算交期
        </Button>
      </Form>
      {m.isError ? <Alert type="error" showIcon message={(m.error as Error).message} /> : null}
      <OutcomeView
        outcome={m.data ?? null}
        render={(d) => (
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="预计发货">{new Date(d.shipByDate).toLocaleDateString()}</Descriptions.Item>
            <Descriptions.Item label="预计到货 ETA">{new Date(d.etaDate).toLocaleDateString()}</Descriptions.Item>
            <Descriptions.Item label="合计（天）">{d.totalCalendarDays}</Descriptions.Item>
          </Descriptions>
        )}
      />
    </Space>
  );
}

function ContainerTab() {
  const [form] = Form.useForm();
  const m = useMutation({ mutationFn: (v: unknown) => post<ToolOutcome<ContainerEstimate>>('container', v) });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Form form={form} layout="vertical" onFinish={(v) => m.mutate(v)}>
        <Space wrap>
          <Form.Item name="lengthCm" label="长(cm)" rules={[{ required: true, message: '必填' }]} style={{ marginBottom: 8 }}>
            <InputNumber min={0} />
          </Form.Item>
          <Form.Item name="widthCm" label="宽(cm)" rules={[{ required: true, message: '必填' }]} style={{ marginBottom: 8 }}>
            <InputNumber min={0} />
          </Form.Item>
          <Form.Item name="heightCm" label="高(cm)" rules={[{ required: true, message: '必填' }]} style={{ marginBottom: 8 }}>
            <InputNumber min={0} />
          </Form.Item>
          <Form.Item name="quantity" label="箱数" rules={[{ required: true, message: '必填' }]} style={{ marginBottom: 8 }}>
            <InputNumber min={0} />
          </Form.Item>
          <Form.Item name="grossKg" label="单箱毛重(kg)" rules={[{ required: true, message: '必填' }]} style={{ marginBottom: 8 }}>
            <InputNumber min={0} />
          </Form.Item>
        </Space>
        <div>
          <Button type="primary" htmlType="submit" loading={m.isPending}>
            估算柜型
          </Button>
        </div>
      </Form>
      {m.isError ? <Alert type="error" showIcon message={(m.error as Error).message} /> : null}
      <OutcomeView
        outcome={m.data ?? null}
        render={(d) => (
          <>
            <Typography.Paragraph>
              单箱体积 {d.cbmPerCarton} m³　总体积 {d.totalCbm} m³　总毛重 {d.totalGrossKg} kg　推荐：
              <Tag color="blue">
                {d.recommended.code} × {d.recommended.count}
              </Tag>
            </Typography.Paragraph>
            <Table<ContainerPick>
              size="small"
              rowKey="code"
              pagination={false}
              dataSource={d.options}
              columns={[
                { title: '柜型', dataIndex: 'code' },
                { title: '所需柜数', dataIndex: 'count' },
                { title: '容积利用', dataIndex: 'cbmUtilization', render: (v: number) => `${(v * 100).toFixed(1)}%` },
                { title: '载重利用', dataIndex: 'weightUtilization', render: (v: number) => `${(v * 100).toFixed(1)}%` },
              ]}
            />
          </>
        )}
      />
    </Space>
  );
}

export function ToolboxTabs() {
  return (
    <Tabs
      tabPosition="top"
      items={[
        { key: 'fr', label: '首响倒计时', children: <FirstResponseTab /> },
        { key: 'won', label: '赢单凭证清单', children: <WonChecklistTab /> },
        { key: 'diff', label: '报价版本对比', children: <QuotationDiffTab /> },
        { key: 'lead', label: '交期试算', children: <LeadTimeTab /> },
        { key: 'container', label: 'CBM 柜型', children: <ContainerTab /> },
      ]}
    />
  );
}

export function ToolboxDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Drawer title="外贸工具箱（只读）" placement="right" width={560} open={open} onClose={onClose} destroyOnClose>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
        工具仅计算与展示，不写入业务库；结果可回填草稿。缺参数/待核价时给出提示而非数字。
      </Typography.Paragraph>
      <ToolboxTabs />
    </Drawer>
  );
}

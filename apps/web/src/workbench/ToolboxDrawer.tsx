// WP-18 外贸工具箱（M11-01-01…05 只读计算 + M11-01-07/08 文本安全检测）——结果展示，不写业务库。
// 后端 /api/toolbox/*（沿用所属单据 capability；两个扫描端点用 guardrail:scan，业务人员可用）。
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

interface InboundScanResult {
  allow: boolean;
  severity: string;
  confidence: number;
  cleaned: string;
  flagged: boolean;
  matchedNotes: string[];
}
interface OutboundScanResult {
  allow: boolean;
  action: string;
  masked: string;
  categories: string[];
}

const SEVERITY_LABEL: Record<string, string> = { none: '未发现', low: '低危', medium: '中危', high: '高危' };
const SEVERITY_COLOR: Record<string, string> = { none: 'green', low: 'blue', medium: 'orange', high: 'red' };
const DLP_ACTION_LABEL: Record<string, string> = { clean: '无敏感信息', mask: '已脱敏', block: '已拦截' };
const DLP_CATEGORY_LABEL: Record<string, string> = { pii: '个人信息', credential: '凭据密钥', cost: '核价成本' };
/** 单次检测文本上限（与后端 /toolbox/*-scan 入参校验同口径）。 */
const SCAN_TEXT_MAX = 10000;

/** 入站注入安全检测（M11-01-07）：高危拒绝进入 AI 上下文，中危清洗后放行。 */
function InboundScanTab() {
  const [text, setText] = useState('');
  const m = useMutation({ mutationFn: () => post<InboundScanResult>('inbound-scan', { text }) });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 4 }}>
        粘贴准备交给 AI 处理的文本（如客户来信、网页摘录），检测其中是否含试图操纵 AI 的指令。
      </Typography.Paragraph>
      <Input.TextArea
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="在此粘贴要检测的文本"
        maxLength={SCAN_TEXT_MAX}
        showCount
      />
      <Button type="primary" loading={m.isPending} onClick={() => m.mutate()} disabled={!text.trim()}>
        检测
      </Button>
      {m.isError ? <Alert type="error" showIcon message={(m.error as Error).message} /> : null}
      {m.data ? (
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="结论">
            <Tag color={m.data.allow ? 'green' : 'red'}>{m.data.allow ? '可放行' : '拒绝进入 AI 上下文'}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="危险等级">
            <Tag color={SEVERITY_COLOR[m.data.severity] ?? 'default'}>{SEVERITY_LABEL[m.data.severity] ?? m.data.severity}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="置信度">{Math.round(m.data.confidence * 100)}%</Descriptions.Item>
          <Descriptions.Item label="命中信号">{m.data.matchedNotes.length > 0 ? m.data.matchedNotes.join('、') : '无'}</Descriptions.Item>
          <Descriptions.Item label="可用文本">
            {m.data.allow ? (
              <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{m.data.cleaned}</Typography.Paragraph>
            ) : (
              '已拒绝，不提供可用文本'
            )}
          </Descriptions.Item>
        </Descriptions>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="粘贴文本后检测" />
      )}
    </Space>
  );
}

/** 出境数据防泄漏扫描（M11-01-08）：凭据 / 成本拦截，个人信息脱敏后放行。 */
function OutboundScanTab() {
  const [text, setText] = useState('');
  const m = useMutation({ mutationFn: () => post<OutboundScanResult>('outbound-scan', { text }) });
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 4 }}>
        粘贴准备外发给客户或外部的文本，检测是否含凭据密钥、核价成本与个人信息。
      </Typography.Paragraph>
      <Input.TextArea
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="在此粘贴准备外发的文本"
        maxLength={SCAN_TEXT_MAX}
        showCount
      />
      <Button type="primary" loading={m.isPending} onClick={() => m.mutate()} disabled={!text.trim()}>
        扫描
      </Button>
      {m.isError ? <Alert type="error" showIcon message={(m.error as Error).message} /> : null}
      {m.data ? (
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="结论">
            <Tag color={m.data.allow ? 'green' : 'red'}>{m.data.allow ? '可外发' : '禁止外发'}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="处理方式">
            <Tag>{DLP_ACTION_LABEL[m.data.action] ?? m.data.action}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="命中类别">
            {m.data.categories.length > 0 ? m.data.categories.map((c) => DLP_CATEGORY_LABEL[c] ?? c).join('、') : '无'}
          </Descriptions.Item>
          <Descriptions.Item label="可外发文本">
            {m.data.allow ? (
              <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{m.data.masked}</Typography.Paragraph>
            ) : (
              '已拦截，不提供可外发文本'
            )}
          </Descriptions.Item>
        </Descriptions>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="粘贴文本后扫描" />
      )}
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
        { key: 'inbound-scan', label: '入站注入安全检测', children: <InboundScanTab /> },
        { key: 'outbound-scan', label: '出境防泄漏扫描', children: <OutboundScanTab /> },
      ]}
    />
  );
}

/**
 * 单工具面板（M11 二级菜单按工具逐项进入）：tool 与后端 /toolbox/* 端点段同名。
 * 未识别的 tool 回落全部页签（不出现空白页）。
 */
export function ToolboxTool({ tool }: { tool: string }) {
  switch (tool) {
    case 'first-response':
      return <FirstResponseTab />;
    case 'won-checklist':
      return <WonChecklistTab />;
    case 'quotation-diff':
      return <QuotationDiffTab />;
    case 'lead-time':
      return <LeadTimeTab />;
    case 'container':
      return <ContainerTab />;
    case 'inbound-scan':
      return <InboundScanTab />;
    case 'outbound-scan':
      return <OutboundScanTab />;
    default:
      return <ToolboxTabs />;
  }
}

export function ToolboxDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Drawer title="外贸工具箱（只读）" placement="right" width={560} open={open} onClose={onClose} destroyOnClose>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
        工具仅计算与展示，不写入业务库；结果可回填草稿。缺参数/待核价时给出提示而非数字。文本安全检测只做只读扫描并留痕。
      </Typography.Paragraph>
      <ToolboxTabs />
    </Drawer>
  );
}

// M3 背调页「选源 → 手动发起 → Agent 汇总报告」弹窗（替代通用表单弹窗）。
// 数据源候选来自 GET /ingest/sources/scenario/background_check（只含已关联「背调采集」场景的源，不含 config 明文）。
// 提交 POST /diligence/run（带 sourceIds），随后 GET /diligence/:id 回读报告，按 8 层证据链展示 Agent 汇总结果，
//   并列出本次选用的数据源快照（含地域）。境外源的回溯取证由服务端自动联动摆渡完成，页面不出现摆渡术语（使用者无感）。
// 纪律：本阶段不接真实检索/外呼，未取证的层如实标「未查到 / 待取证」，绝不伪造成已验证。
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Checkbox, Descriptions, InputNumber, Modal, Select, Space, Switch, Table, Tag, Typography, message } from 'antd';
import { apiGet, apiPost } from '../../api.js';
import { valueLabel } from './labels.js';

const PAYMENT_TYPES = ['tt_100_prepay', 'tt_30_70', 'lc_sight', 'lc_usance', 'dp', 'da', 'oa'];
const CHANNEL_OPTIONS = [
  'alibaba', 'mic', 'globalsources', 'email', 'website', 'whatsapp', 'facebook', 'instagram', 'linkedin', 'card', 'manual', 'feishu_forward',
];
/** 证据层中文（与 domain EVIDENCE_LAYERS 顺序一致）。 */
const LAYER_CN: Record<string, string> = {
  entity: '企业主体',
  control: '控制关系',
  operation: '经营能力',
  trade: '贸易真实性',
  financial: '财务状况',
  judicial: '司法风险',
  compliance: '合规制裁',
  identity: '联系人身份',
};
const LIGHT_CN: Record<string, string> = { green: '绿灯 可开发', yellow: '黄灯 有条件', orange: '橙灯 重点核查', red: '红灯 红线' };
const LIGHT_COLOR: Record<string, string> = { green: 'success', yellow: 'warning', orange: 'warning', red: 'error' };

interface SourceOption {
  id: number;
  channel_type: string;
  label: string;
  region: string;
  access_mode: string;
  health: string;
  enabled: boolean;
  configured: boolean;
}

interface EvidenceRow {
  layer: string;
  conclusion: string;
  source: string;
  verified?: boolean;
  notFound?: boolean;
}

export interface DiligenceRunModalProps {
  open: boolean;
  /** 行操作时传入的询盘行（含 id / channel / customer_id）；页面级操作为 null。 */
  row: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

export function DiligenceRunModal({ open, row, onClose, onDone }: DiligenceRunModalProps): ReactElement {
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [inquiryId, setInquiryId] = useState<number | undefined>(undefined);
  const [customerId, setCustomerId] = useState<number | undefined>(undefined);
  const [channel, setChannel] = useState<string | undefined>(undefined);
  const [paymentType, setPaymentType] = useState<string | undefined>(undefined);
  const [isNewCustomer, setIsNewCustomer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Record<string, unknown> | null>(null);
  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!open) return;
    setInquiryId(row?.id != null ? Number(row.id) : undefined);
    setCustomerId(row?.customer_id != null ? Number(row.customer_id) : undefined);
    setChannel(row?.channel != null ? String(row.channel) : undefined);
    setPaymentType(undefined);
    setIsNewCustomer(true);
    setSelected([]);
    setReport(null);
    setSummary(null);
    setError(null);
    setBusy(false);
    setLoadingSources(true);
    void apiGet<SourceOption[]>('/ingest/sources/scenario/background_check')
      .then((list) => setSources(Array.isArray(list) ? list : []))
      .catch((e) => setError((e as Error).message ?? '背调可选数据源读取失败'))
      .finally(() => setLoadingSources(false));
  }, [open, row]);

  const handleRun = async (): Promise<void> => {
    if (!inquiryId && !customerId) {
      setError('询盘编号与客户编号至少填一个');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiPost<Record<string, unknown>>('/diligence/run', {
        inquiryId,
        customerId,
        channel,
        paymentType,
        isNewCustomer,
        sourceIds: selected,
      });
      setSummary(res);
      const detail = await apiGet<Record<string, unknown>>(`/diligence/${Number(res.id)}`);
      setReport(detail);
      message.success(`背调已完成（报告编号 ${res.id}）`);
      onDone?.();
    } catch (e) {
      setError((e as Error).message ?? '背调执行失败');
    } finally {
      setBusy(false);
    }
  };

  const evidence: EvidenceRow[] = Array.isArray(report?.evidence) ? (report!.evidence as EvidenceRow[]) : [];
  const usedSources = Array.isArray(summary?.sources) ? (summary!.sources as Record<string, unknown>[]) : [];
  const ferryTasks = Array.isArray(summary?.ferryTasks) ? (summary!.ferryTasks as Record<string, unknown>[]) : [];
  const ferryErrors = Array.isArray(summary?.ferryErrors) ? (summary!.ferryErrors as Record<string, unknown>[]) : [];
  const light = String(report?.light ?? summary?.light ?? '');

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="发起背调 · 选择数据源"
      width={820}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      footer={
        <Space>
          <Button onClick={onClose}>关闭</Button>
          <Button type="primary" loading={busy} onClick={() => void handleRun()}>
            发起背调
          </Button>
        </Space>
      }
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
        背调采集属于按需发起：只能在此选源后手动开始，不会被定时自动执行。勾选的源会写入报告（可追溯哪条结论靠哪个源取证）；
        位于新加坡前置区的源，取证指令由系统自动下发、结果异步回传并入本报告，你无需做任何采集/摆渡操作。
      </Typography.Paragraph>

      <Card size="small" title="背调对象" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              询盘编号
            </Typography.Text>
            <InputNumber size="small" style={{ width: '100%' }} value={inquiryId} onChange={(v) => setInquiryId(v ?? undefined)} placeholder="如 4002" />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              客户编号
            </Typography.Text>
            <InputNumber size="small" style={{ width: '100%' }} value={customerId} onChange={(v) => setCustomerId(v ?? undefined)} placeholder="无询盘时填" />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              来源渠道
            </Typography.Text>
            <Select
              size="small"
              style={{ width: '100%' }}
              allowClear
              value={channel}
              onChange={(v) => setChannel(v)}
              options={CHANNEL_OPTIONS.map((c) => ({ value: c, label: valueLabel('channel_type', c) }))}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              付款方式
            </Typography.Text>
            <Select
              size="small"
              style={{ width: '100%' }}
              allowClear
              value={paymentType}
              onChange={(v) => setPaymentType(v)}
              options={PAYMENT_TYPES.map((p) => ({ value: p, label: valueLabel('payment_type', p) }))}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              新客户（决定快调/深调基线）
            </Typography.Text>
            <div>
              <Switch size="small" checked={isNewCustomer} onChange={(v) => setIsNewCustomer(v)} />
            </div>
          </div>
        </div>
      </Card>

      <Card
        size="small"
        title={`选择背调数据源（已选 ${selected.length} 个）`}
        style={{ marginBottom: 12 }}
        extra={
          <Space size={8}>
            <Button size="small" type="link" onClick={() => setSelected(sources.map((s) => s.id))}>
              全选
            </Button>
            <Button size="small" type="link" onClick={() => setSelected([])}>
              清空
            </Button>
          </Space>
        }
      >
        {loadingSources ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            正在读取可选数据源…
          </Typography.Text>
        ) : sources.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            暂无关联「背调采集」场景的数据源（请到 系统设置 → 采集数据源 勾选场景）。
          </Typography.Text>
        ) : (
          <Checkbox.Group
            value={selected}
            onChange={(v) => setSelected(v as number[])}
            style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, width: '100%' }}
          >
            {sources.map((s) => (
              <Checkbox key={s.id} value={s.id} style={{ marginLeft: 0 }}>
                <Space size={6} wrap>
                  <span>{s.label}</span>
                  <Tag>{valueLabel('channel_type', s.channel_type)}</Tag>
                  <Tag color={s.region === 'sg' ? 'blue' : 'default'}>{s.region === 'sg' ? '新加坡前置区' : '广州本地'}</Tag>
                  {s.channel_type === 'gemini_search' ? <Tag color="purple">联网检索</Tag> : null}
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    #{s.id}
                  </Typography.Text>
                </Space>
              </Checkbox>
            ))}
          </Checkbox.Group>
        )}
        {selected.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            未选数据源：将沿用分渠道默认快/深调方案（Agent 内置 mock 取证），不影响红线筛查。
          </Typography.Text>
        ) : null}
      </Card>

      {summary ? (
        <Card size="small" title="Agent 汇总报告" style={{ marginBottom: 12 }}>
          <Descriptions size="small" column={4} styles={{ label: { fontSize: 12 } }}>
            <Descriptions.Item label="报告编号">{String(summary.id)}</Descriptions.Item>
            <Descriptions.Item label="风险灯">
              <Tag color={LIGHT_COLOR[light] ?? 'default'}>{LIGHT_CN[light] ?? (light || '—')}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="红线">{summary.redline ? <Tag color="error">命中</Tag> : <Tag>未命中</Tag>}</Descriptions.Item>
            <Descriptions.Item label="方案">{valueLabel('scheme', summary.scheme)}</Descriptions.Item>
            <Descriptions.Item label="审核状态">{valueLabel('review_status', summary.reviewStatus)}</Descriptions.Item>
            <Descriptions.Item label="名单覆盖">{valueLabel('coverage', (summary.screening as Record<string, unknown> | undefined)?.coverage)}</Descriptions.Item>
            <Descriptions.Item label="耗时">{String(summary.durationMs ?? '—')} ms</Descriptions.Item>
            <Descriptions.Item label="触达门">{summary.outreach ? ((summary.outreach as Record<string, unknown>).canOutreach ? '允许' : '不允许') : '—'}</Descriptions.Item>
          </Descriptions>

          {evidence.length > 0 ? (
            <Table<EvidenceRow>
              size="small"
              style={{ marginTop: 8 }}
              pagination={false}
              rowKey={(r) => `${r.layer}`}
              dataSource={evidence}
              columns={[
                { title: '证据层', dataIndex: 'layer', width: 110, render: (v: string) => LAYER_CN[v] ?? v },
                { title: '结论', dataIndex: 'conclusion', ellipsis: true },
                { title: '取证来源', dataIndex: 'source', width: 200, ellipsis: true },
                {
                  title: '状态',
                  dataIndex: 'verified',
                  width: 96,
                  render: (_v: boolean | undefined, r: EvidenceRow) =>
                    r.verified ? <Tag color="success">已验证</Tag> : r.notFound ? <Tag>未查到</Tag> : <Tag color="warning">待取证</Tag>,
                },
              ]}
            />
          ) : null}

          {usedSources.length > 0 ? (
            <Typography.Paragraph style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
              本次取证数据源：
              {usedSources.map((s) => (
                <Tag key={String(s.id)}>
                  {String(s.label)}（{valueLabel('channel_type', s.channel)} · {s.region === 'sg' ? '新加坡采集' : '广州采集'}）
                </Tag>
              ))}
            </Typography.Paragraph>
          ) : null}

          {ferryTasks.length > 0 ? (
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 12 }}
              message={
                <span style={{ fontSize: 12 }}>
                  已提交后台取证任务（结果异步回传，无需人工干预）：
                  {ferryTasks.map((t) => (
                    <Tag key={String(t.taskId)}>
                      源 #{String(t.sourceId)} · 任务 {String(t.taskId)}
                    </Tag>
                  ))}
                </span>
              }
            />
          ) : null}

          {ferryErrors.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 12 }}
              message={
                <span style={{ fontSize: 12 }}>
                  部分数据源取证未成功（不影响本报告出具，可稍后重新发起）：
                  {ferryErrors.map((e) => `源 #${String(e.sourceId)}：${String(e.reason)}`).join('；')}
                </span>
              }
            />
          ) : null}
        </Card>
      ) : null}

      {error ? <Alert type="error" showIcon message={error} closable onClose={() => setError(null)} /> : null}
    </Modal>
  );
}

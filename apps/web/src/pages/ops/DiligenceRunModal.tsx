// M3 背调页「选源 → 手动发起 → Agent 汇总报告」弹窗（由背调工作台 DiligencePage 上下两区调用）。
// 数据源候选来自 GET /ingest/sources/scenario/background_check（只含已关联「背调采集」场景的源，不含 config 明文）。
// 提交 POST /diligence/run（带 sourceIds），随后 GET /diligence/:id 回读报告，按 8 层证据链展示 Agent 汇总结果，
//   并列本次渠道取证结果（成功 / 失败）；失败渠道可点「重试」只对该源重新取证（生成新一份报告，结论以最新为准）。
//   境外源的回溯取证由服务端自动联动摆渡完成，页面不出现摆渡术语（使用者无感）。
// 纪律：本阶段不接真实检索/外呼，未取证的层如实标「未查到 / 待取证」，绝不伪造成已验证。
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Checkbox, Descriptions, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag, Typography, message } from 'antd';
import { apiGet, apiPost } from '../../api.js';
import { FIELD_VALUE_LABELS, valueLabel } from './labels.js';

const PAYMENT_TYPES = ['tt_100_prepay', 'tt_30_70', 'lc_sight', 'lc_usance', 'dp', 'da', 'oa'];
// 背调方案逐单选择候选（原 M6-04-01 分渠道方案迁入）：中文标签取自 labels，禁直出字段码。
const PLAN_OPTIONS = Object.entries(FIELD_VALUE_LABELS.plan ?? {}).map(([value, label]) => ({ value, label }));
const DS_OPTIONS = Object.entries(FIELD_VALUE_LABELS.dataSources ?? {}).map(([value, label]) => ({ value, label }));
const REDLINE_OPTIONS = Object.entries(FIELD_VALUE_LABELS.redlineList ?? {}).map(([value, label]) => ({ value, label }));
/** 逐单选择默认值（与 domain 分渠道默认口径一致：快调 + 注册/工商核验 + 基础名单）。 */
const PLAN_DEFAULT = { plan: 'quick', dataSources: ['domain_registry', 'business_registration'], redlineList: 'sanction_basic' } as const;
const CHANNEL_OPTIONS = [
  'alibaba', 'mic', 'globalsources', 'email', 'website', 'whatsapp', 'facebook', 'instagram', 'linkedin', 'card', 'manual', 'feishu_forward',
];
/** 风险灯中文/颜色（M3 背调工作台与本页共用，与 domain RiskLight 枚举同集）。 */
export const LIGHT_CN: Record<string, string> = { green: '绿灯 可开发', yellow: '黄灯 有条件', orange: '橙灯 重点核查', red: '红灯 红线' };
export const LIGHT_COLOR: Record<string, string> = { green: 'success', yellow: 'warning', orange: 'warning', red: 'error' };
/** 证据层中文（与 domain EVIDENCE_LAYERS 顺序一致；背调工作台回显报告共用）。 */
export const LAYER_CN: Record<string, string> = {
  entity: '企业主体',
  control: '控制关系',
  operation: '经营能力',
  trade: '贸易真实性',
  financial: '财务状况',
  judicial: '司法风险',
  compliance: '合规制裁',
  identity: '联系人身份',
};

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

/**
 * 人工补充取证网址（「其他数据源」表单）：只随本次报告留痕，不登记为 M9 数据源
 * （数据源配置权归系统管理员，业务侧只做选择）。下列三个常量是 @icap/domain 的镜像，改口径两边同步。
 */
const SUPPLEMENT_MAX = 10; // domain SUPPLEMENT_URL_MAX
const CN_TLD = ['.cn', '.com.cn', '.net.cn', '.org.cn', '.gov.cn', '.edu.cn'];
/** 取证地启发式（domain inferSupplementRegion）：境内后缀 → 广州本地直连，其余默认境外。 */
function inferSupplementRegion(url: string): 'cn' | 'sg' {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return CN_TLD.some((s) => host.endsWith(s)) ? 'cn' : 'sg';
  } catch {
    return 'sg';
  }
}
const REGION_OPTIONS = [
  { value: 'cn', label: '境内（本地直连）' },
  { value: 'sg', label: '境外（经新加坡前置区）' },
];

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
  /** 其他数据源：人工补充的取证网址行（可多行，空行不提交）。 */
  const [supplements, setSupplements] = useState<{ url: string; layer: string | null; region: 'cn' | 'sg' }[]>([]);
  /** 本次逐单选定的背调方案（快/深调）、取证维度数据源、红线清单（原「分渠道背调方案」小节迁入表单）。 */
  const [plan, setPlan] = useState<string>(PLAN_DEFAULT.plan);
  const [dataSources, setDataSources] = useState<string[]>([...PLAN_DEFAULT.dataSources]);
  const [redlineList, setRedlineList] = useState<string>(PLAN_DEFAULT.redlineList);
  const [inquiryId, setInquiryId] = useState<number | undefined>(undefined);
  const [customerId, setCustomerId] = useState<number | undefined>(undefined);
  const [channel, setChannel] = useState<string | undefined>(undefined);
  const [paymentType, setPaymentType] = useState<string | undefined>(undefined);
  const [isNewCustomer, setIsNewCustomer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Record<string, unknown> | null>(null);
  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);
  /** 重试中（存失败源编号，用于只禁用该重试按钮）。 */
  const [retrying, setRetrying] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setInquiryId(row?.id != null ? Number(row.id) : undefined);
    setCustomerId(row?.customer_id != null ? Number(row.customer_id) : undefined);
    setChannel(row?.channel != null ? String(row.channel) : undefined);
    setPaymentType(undefined);
    setIsNewCustomer(true);
    setSelected([]);
    setSupplements([]);
    setPlan(PLAN_DEFAULT.plan);
    setDataSources([...PLAN_DEFAULT.dataSources]);
    setRedlineList(PLAN_DEFAULT.redlineList);
    setReport(null);
    setSummary(null);
    setRetrying(null);
    setError(null);
    setBusy(false);
    setLoadingSources(true);
    void apiGet<SourceOption[]>('/ingest/sources/scenario/background_check')
      .then((list) => setSources(Array.isArray(list) ? list : []))
      .catch((e) => setError((e as Error).message ?? '背调可选数据源读取失败'))
      .finally(() => setLoadingSources(false));
  }, [open, row]);

  const handleRun = async (overrideSourceIds?: number[]): Promise<void> => {
    if (!inquiryId && !customerId) {
      setError('询盘编号与客户编号至少填一个');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        inquiryId,
        customerId,
        channel,
        paymentType,
        isNewCustomer,
        plan,
        dataSources,
        redlineList,
        sourceIds: overrideSourceIds ?? selected,
        supplements: supplements
          .filter((s) => s.url.trim().length > 0)
          .map((s) => ({ url: s.url.trim(), layer: s.layer, region: s.region })),
      };
      const res = await apiPost<Record<string, unknown>>('/diligence/run', payload);
      setSummary(res);
      const detail = await apiGet<Record<string, unknown>>(`/diligence/${Number(res.id)}`);
      setReport(detail);
      message.success(overrideSourceIds ? `重试完成（新报告编号 ${res.id}）` : `背调已完成（报告编号 ${res.id}）`);
      onDone?.();
    } catch (e) {
      setError((e as Error).message ?? '背调执行失败');
    } finally {
      setBusy(false);
      setRetrying(null);
    }
  };

  const evidence: EvidenceRow[] = Array.isArray(report?.evidence) ? (report!.evidence as EvidenceRow[]) : [];
  const usedSources = Array.isArray(summary?.sources) ? (summary!.sources as Record<string, unknown>[]) : [];
  const ferryTasks = Array.isArray(summary?.ferryTasks) ? (summary!.ferryTasks as Record<string, unknown>[]) : [];
  const ferryErrors = Array.isArray(summary?.ferryErrors) ? (summary!.ferryErrors as Record<string, unknown>[]) : [];
  const sourceSkips = Array.isArray(summary?.sourceSkips) ? (summary!.sourceSkips as Record<string, unknown>[]) : [];
  const supplementRejections = Array.isArray(summary?.supplementRejections)
    ? (summary!.supplementRejections as Record<string, unknown>[])
    : [];
  const supplementNotes = Array.isArray(summary?.supplementNotes) ? (summary!.supplementNotes as unknown[]).map(String) : [];
  /** 本次已写入报告的补充网址（与已登记数据源分开列，避重）。 */
  const supplementRows = usedSources.filter((s) => String(s.channel) === 'supplement');
  const light = String(report?.light ?? summary?.light ?? '');

  /**
   * 本次渠道取证结果（成功 / 失败）：
   *  - 失败 = 未能被采用的源（停用 / 未关联背调场景 / 不存在）+ 境外取证指令下发失败的源；
   *  - 成功 = 本次已写入报告的源（报告 sources 快照）扣除失败项；未选源时走内置快/深调方案，不列渠道。
   */
  const failedChannels = [
    ...sourceSkips.map((s) => ({ id: Number(s.id), reason: String(s.reason) })),
    ...ferryErrors.map((e) => ({ id: Number(e.sourceId), reason: `跨境取证指令下发失败：${String(e.reason)}` })),
  ].filter((f) => Number.isInteger(f.id) && f.id > 0);
  const failedIds = new Set(failedChannels.map((f) => f.id));
  const okChannels = usedSources.filter((s) => String(s.channel) !== 'supplement' && !failedIds.has(Number(s.id)));
  const channelName = (id: number): string =>
    String(usedSources.find((s) => Number(s.id) === id)?.label ?? sources.find((s) => s.id === id)?.label ?? `源 #${id}`);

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

      <Card size="small" title="本次背调方案（逐单选择）" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              背调方案
            </Typography.Text>
            <Select
              size="small"
              style={{ width: '100%' }}
              value={plan}
              onChange={(v) => setPlan(v)}
              options={PLAN_OPTIONS}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              红线清单
            </Typography.Text>
            <Select
              size="small"
              style={{ width: '100%' }}
              value={redlineList}
              onChange={(v) => setRedlineList(v)}
              options={REDLINE_OPTIONS}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              背调数据源（取证维度，至少选一项）
            </Typography.Text>
            <Select
              mode="multiple"
              size="small"
              style={{ width: '100%' }}
              placeholder="至少选一项"
              maxTagCount="responsive"
              optionFilterProp="label"
              value={dataSources}
              onChange={(v) => setDataSources(v)}
              options={DS_OPTIONS}
            />
          </div>
        </div>
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
          方案/数据源/红线清单逐单生效：快/深调决定本次取证深度，数据源为所选采集源承担取证维度，红线清单决定本次纳入筛查的名单范围（基础名单不含高风险国家项）。
        </Typography.Text>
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
                  {s.channel_type === 'customs_data' ? <Tag color="geekblue">海关提单</Tag> : null}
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

      <Card
        size="small"
        title={`其他数据源 · 补充取证网址（已填 ${supplements.filter((s) => s.url.trim().length > 0).length} 条）`}
        style={{ marginBottom: 12 }}
        extra={
          <Button
            size="small"
            type="link"
            disabled={supplements.length >= SUPPLEMENT_MAX}
            onClick={() => setSupplements([...supplements, { url: '', layer: null, region: 'sg' }])}
          >
            添加一条
          </Button>
        }
      >
        {supplements.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            无。可手动补充目标网址（如客户官网、平台店铺页、工商/司法公开页）作为取证线索，一次最多 {String(SUPPLEMENT_MAX)} 条。
          </Typography.Text>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {supplements.map((row, idx) => (
              <div key={idx} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 150px 190px 60px', gap: 8, alignItems: 'center' }}>
                <Input
                  size="small"
                  value={row.url}
                  placeholder="https:// 目标网址"
                  onChange={(e) => {
                    const url = e.target.value;
                    setSupplements(supplements.map((r, i) => (i === idx ? { ...r, url, region: r.url.trim() ? r.region : inferSupplementRegion(url) } : r)));
                  }}
                />
                <Select
                  size="small"
                  allowClear
                  placeholder="不限层"
                  value={row.layer ?? undefined}
                  onChange={(v) => setSupplements(supplements.map((r, i) => (i === idx ? { ...r, layer: (v as string) ?? null } : r)))}
                  options={Object.entries(LAYER_CN).map(([value, label]) => ({ value, label }))}
                />
                <Select
                  size="small"
                  value={row.region}
                  onChange={(v) => setSupplements(supplements.map((r, i) => (i === idx ? { ...r, region: v as 'cn' | 'sg' } : r)))}
                  options={REGION_OPTIONS}
                />
                <Button size="small" type="link" danger onClick={() => setSupplements(supplements.filter((_, i) => i !== idx))}>
                  删除
                </Button>
              </div>
            ))}
          </div>
        )}
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
          补充网址只随本次背调报告留痕（不会新增数据源配置）；选境外取证地的网址会随已勾选的境外数据源一并下发取证指令，未勾选境外数据源时仅登记、本次不出境。
        </Typography.Text>
      </Card>

      {summary ? (
        <Card size="small" title="智能背调汇总报告" style={{ marginBottom: 12 }}>
          <Descriptions size="small" column={4} styles={{ label: { fontSize: 12 } }}>
            <Descriptions.Item label="报告编号">{String(summary.id)}</Descriptions.Item>
            <Descriptions.Item label="风险灯">
              <Tag color={LIGHT_COLOR[light] ?? 'default'}>{LIGHT_CN[light] ?? (light || '—')}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="红线">{summary.redline ? <Tag color="error">命中</Tag> : <Tag>未命中</Tag>}</Descriptions.Item>
            <Descriptions.Item label="方案">{valueLabel('scheme', summary.scheme)}</Descriptions.Item>
            <Descriptions.Item label="红线清单">
              {summary.redlineList ? valueLabel('redlineList', summary.redlineList) : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="背调数据源" span={2}>
              {Array.isArray(summary.dataSources) && summary.dataSources.length > 0
                ? (summary.dataSources as unknown[]).map((d) => valueLabel('dataSources', d)).join('、')
                : '—'}
            </Descriptions.Item>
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

          {usedSources.length > 0 || failedChannels.length > 0 || supplementRejections.length > 0 ? (
            <div style={{ marginTop: 12 }}>
              <Typography.Text strong style={{ fontSize: 13 }}>
                渠道取证结果
              </Typography.Text>
              <div style={{ marginTop: 6, lineHeight: '26px' }}>
                {okChannels.map((s) => (
                  <Tag key={`ok-${String(s.id)}`} color="success">
                    成功：{String(s.label)}（{valueLabel('channel_type', s.channel)} · {s.region === 'sg' ? '新加坡采集' : '广州采集'}）
                  </Tag>
                ))}
                {supplementRows.map((s, i) => (
                  <Tag key={`sup-${String(s.url)}-${String(i)}`} color="processing">
                    {`已登记补充网址：${String(s.url)}`}（{String(s.layer ? (LAYER_CN[String(s.layer)] ?? '不限层') : '不限层')} ·{' '}
                    {s.region === 'sg' ? '境外取证' : '境内直连'}）
                  </Tag>
                ))}
                {supplementRejections.map((r, i) => (
                  <Space key={`supreject-${String(i)}`} size={4} style={{ marginRight: 10 }}>
                    <Tag color="error">补充网址未采纳：{String(r.url)}</Tag>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {String(r.reason)}
                    </Typography.Text>
                  </Space>
                ))}
                {failedChannels.map((f) => (
                  <Space key={`fail-${f.id}`} size={4} style={{ marginRight: 10 }}>
                    <Tag color="error">失败：{channelName(f.id)}</Tag>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {f.reason}
                    </Typography.Text>
                    <Button
                      size="small"
                      loading={retrying === f.id}
                      disabled={busy && retrying !== f.id}
                      onClick={() => {
                        setRetrying(f.id);
                        void handleRun([f.id]);
                      }}
                    >
                      重试
                    </Button>
                  </Space>
                ))}
              </div>
              {ferryTasks.length > 0 ? (
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
                  已提交后台取证任务（结果异步回传，无需人工干预）：
                  {ferryTasks.map((t) => `源 #${String(t.sourceId)}（任务 ${String(t.taskId)}）`).join('、')}
                </Typography.Paragraph>
              ) : null}
              {supplementNotes.length > 0 ? (
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
                  {supplementNotes.join('；')}。
                </Typography.Paragraph>
              ) : null}
              {failedChannels.length > 0 ? (
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
                  失败渠道不影响本报告出具；点「重试」只对该渠道重新取证，并生成新一份报告（背调结论以最新一份为准）。
                </Typography.Paragraph>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}

      {error ? <Alert type="error" showIcon message={error} closable onClose={() => setError(null)} /> : null}
    </Modal>
  );
}

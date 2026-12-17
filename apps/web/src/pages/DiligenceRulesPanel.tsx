// 背调规则维护面板（M6-03）：分渠道背调方案 + 通过与不通过判定规则。
// 读取 GET /compliance/rules（diligence 段）与 GET /compliance/rules/diligence-verdict，
// 保存 POST /compliance/rules/diligence 与 POST /compliance/rules/diligence-verdict
//（rule:edit：两部门经理；gm/owner/系统管理员走全开旁路；保存即生效并留审计）。
// 口径：每个采集渠道独立配置「背调方案 / 数据源组合 / 红线清单」；判定规则给出绿/黄/红灯的门槛。
// 纪律：数据源与红线清单不允许为空（后端虽落库但会告警，前端先行拦截）；删除某渠道行 = 该渠道回落保守深调兜底。
// 排版走 rules/RuleKit：两张可改卡各自保存，只读纪律单独成卡。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, InputNumber, Popconfirm, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { apiGet, apiPost } from '../api.js';
import { FIELD_VALUE_LABELS } from './ops/labels.js';
import {
  RuleDiscipline,
  RuleField,
  RuleFooterNote,
  RuleSaveResult,
  RuleSection,
  RuleVersionTags,
  ruleErrText as errText,
} from './rules/RuleKit.js';

interface ChannelDiligenceRule {
  channel: string;
  plan: string;
  dataSources: string[];
  trigger: string;
  redlineList: string;
}

/** 通过与不通过判定规则（与 domain DiligenceVerdictRule 同形状）。 */
interface VerdictRule {
  passMinVerifiedLayers: number;
  passMaxPendingItems: number;
  blockHighPaymentRisk: boolean;
  blockHighRiskCountry: boolean;
}

interface VerdictView {
  rule: VerdictRule;
  defaults: VerdictRule;
  is_default: boolean;
  active: boolean;
  version: number;
  updated_at: string | null;
  warnings: string[];
}

interface RulesView {
  collectionFilter: unknown;
  collectionActive: boolean;
  diligence: Record<string, ChannelDiligenceRule>;
  diligenceActive: boolean;
}

type FormState = Record<string, ChannelDiligenceRule>;

/** 判定规则表单状态（null = 用户清空未填；提交前禁止空值，避免后端静默回落默认造成误解）。 */
interface VerdictForm {
  passMinVerifiedLayers: number | null;
  passMaxPendingItems: number | null;
  blockHighPaymentRisk: boolean;
  blockHighRiskCountry: boolean;
}

/** 判定纪律：后端 domain 恒定执行，界面不提供开关。 */
const VERDICT_DISCIPLINE: { label: string; hint: string }[] = [
  { label: '名单命中即红线', hint: '制裁 / 出口管制 / 不可靠实体名单命中，或人工追加红线标记 → 红灯判「不通过」，不随本页阈值变化。' },
  { label: '红线报告不得判通过', hint: '改判弹窗不给红线报告选「通过」，只能判不通过或走「人工放行（解除红线）」；放行只解除首响挂起与阶段门，发信仍拦。' },
  { label: '名单覆盖不全不给绿灯', hint: '权威名单源未接入（当前为人工清单）时「未查到 ≠ 无风险」，一律最多黄灯。' },
  { label: '不自动确认可开发', hint: '无论灯色多绿都不自动写「已通过」，必须人工在「销售转化 → 背调」页改判留痕。' },
];

/** 已知可配渠道（对齐 domain DILIGENCE_CHANNELS），按业务主线排序展示。 */
const CHANNEL_ORDER = [
  'alibaba', 'mic', 'globalsources', 'email', 'website', 'whatsapp',
  'facebook', 'instagram', 'linkedin', 'card', 'feishu_forward', 'gemini_search',
];
/** 新增渠道行的保守初始值（与 domain 默认口径一致：快调 + 注册/工商核验 + 基础名单）。 */
const NEW_ROW_DEFAULT = { plan: 'quick', dataSources: ['domain_registry', 'business_registration'], redlineList: 'sanction_basic', trigger: 'on_new_inquiry' };
/** 触发条件中文（字典外的口径在本面板补齐，禁止直出字段码）。 */
const TRIGGER_CN: Record<string, string> = { ...FIELD_VALUE_LABELS.trigger, manual_on_demand: '按需手动取证' };
const PLAN_LABELS: Record<string, string> = FIELD_VALUE_LABELS.plan ?? {};
const DS_LABELS: Record<string, string> = FIELD_VALUE_LABELS.dataSources ?? {};
const REDLINE_LABELS: Record<string, string> = FIELD_VALUE_LABELS.redlineList ?? {};
const CHANNEL_CN: Record<string, string> = FIELD_VALUE_LABELS.channel ?? {};

export function DiligenceRulesPanel({ readOnly = false }: { readOnly?: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['compliance-rules'], queryFn: () => apiGet<RulesView>('/compliance/rules'), retry: false });
  const vq = useQuery({ queryKey: ['rules-diligence-verdict'], queryFn: () => apiGet<VerdictView>('/compliance/rules/diligence-verdict'), retry: false });

  const [f, setF] = useState<FormState>({});
  const [vf, setVf] = useState<VerdictForm | null>(null);
  useEffect(() => {
    if (q.data?.diligence) setF(q.data.diligence);
  }, [q.data]);
  useEffect(() => {
    const r = vq.data?.rule;
    if (r) {
      setVf({
        passMinVerifiedLayers: r.passMinVerifiedLayers,
        passMaxPendingItems: r.passMaxPendingItems,
        blockHighPaymentRisk: r.blockHighPaymentRisk,
        blockHighRiskCountry: r.blockHighRiskCountry,
      });
    }
  }, [vq.data]);

  const mut = useMutation({
    mutationFn: (body: FormState) => apiPost<{ warnings: string[] }>('/compliance/rules/diligence', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['compliance-rules'] }),
  });

  const vmut = useMutation({
    mutationFn: (body: VerdictRule) => apiPost<{ rule: VerdictRule; warnings: string[] }>('/compliance/rules/diligence-verdict', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['rules-diligence-verdict'] }),
  });

  const rows = useMemo(
    () =>
      Object.entries(f).sort(
        (a, b) => (CHANNEL_ORDER.indexOf(a[0]) + 1 || CHANNEL_ORDER.length + 1) - (CHANNEL_ORDER.indexOf(b[0]) + 1 || CHANNEL_ORDER.length + 1),
      ),
    [f],
  );
  const addable = CHANNEL_ORDER.filter((c) => !(c in f));
  /** 前端拦截：任一行数据源为空 / 红线清单为空 / 方案非法即禁止保存（避免后端带着告警落库生效）。 */
  const invalid = rows.some(([, r]) => !r.plan || !r.redlineList || !r.dataSources.length);
  const verdictInvalid = vf === null || vf.passMinVerifiedLayers === null || vf.passMaxPendingItems === null;

  if (q.isLoading || vq.isLoading) return <Typography.Text type="secondary">加载中…</Typography.Text>;
  if (q.isError || !q.data) return <Alert type="warning" showIcon message={q.error ? errText(q.error) : '数据不可用'} />;
  if (vq.isError || !vq.data || !vf) return <Alert type="warning" showIcon message={vq.error ? errText(vq.error) : '判定规则数据不可用'} />;
  const vd = vq.data;

  const setRow = (ch: string, patch: Partial<ChannelDiligenceRule>) =>
    setF((s) => ({ ...s, [ch]: { channel: ch, ...NEW_ROW_DEFAULT, ...(s[ch] ?? {}), ...patch } }));

  const save = () =>
    mut.mutate(
      Object.fromEntries(
        rows.map(([ch, r]) => [ch, { channel: ch, plan: r.plan, dataSources: r.dataSources, redlineList: r.redlineList, trigger: r.trigger ?? NEW_ROW_DEFAULT.trigger }]),
      ),
    );

  const saveVerdict = () =>
    vmut.mutate({
      passMinVerifiedLayers: vf.passMinVerifiedLayers as number,
      passMaxPendingItems: vf.passMaxPendingItems as number,
      blockHighPaymentRisk: vf.blockHighPaymentRisk,
      blockHighRiskCountry: vf.blockHighRiskCountry,
    });

  return (
    <div>
      <RuleSection
        no="01"
        title="分渠道背调方案"
        note="询盘进入背调时按来源渠道取本行方案执行；删除某渠道行＝该渠道回落保守深调兜底（不是不查）。"
        extra={
          readOnly ? null : (
            <Space size={8} wrap>
              <Button size="small" disabled={!addable.length} onClick={() =>
                setF((s) => {
                  const ch = CHANNEL_ORDER.find((c) => !(c in s));
                  if (!ch) return s;
                  return { ...s, [ch]: { channel: ch, ...NEW_ROW_DEFAULT } };
                })
              }>
                添加渠道
              </Button>
              <Button size="small" type="primary" loading={mut.isPending} disabled={invalid || !rows.length} onClick={save}>
                保存背调规则
              </Button>
            </Space>
          )
        }
      >
        <Table<{ channel: string } & ChannelDiligenceRule>
          size="small"
          rowKey={(r) => r.channel}
          dataSource={rows.map(([channel, r]) => ({ ...r, channel }))}
          pagination={false}
          scroll={{ x: 900 }}
          columns={[
            {
              title: '渠道',
              dataIndex: 'channel',
              width: 150,
              render: (v: string) => (
                <Space size={6}>
                  <Typography.Text strong style={{ fontSize: 13 }}>{CHANNEL_CN[v] ?? v}</Typography.Text>
                  {!CHANNEL_ORDER.includes(v) ? <Tag color="orange">未知渠道</Tag> : null}
                </Space>
              ),
            },
            {
              title: '背调方案',
              dataIndex: 'plan',
              width: 120,
              render: (_, r) => (
                <Select
                  size="small"
                  style={{ width: '100%' }}
                  disabled={readOnly}
                  value={r.plan}
                  options={Object.entries(PLAN_LABELS).map(([value, label]) => ({ value, label }))}
                  onChange={(v) => setRow(r.channel, { plan: v })}
                />
              ),
            },
            {
              title: '背调数据源（至少选一项）',
              dataIndex: 'dataSources',
              width: 260,
              render: (_, r) => (
                <Select
                  mode="multiple"
                  size="small"
                  style={{ width: '100%' }}
                  disabled={readOnly}
                  placeholder="至少选一项"
                  maxTagCount="responsive"
                  value={r.dataSources}
                  options={Object.keys(DS_LABELS).map((value) => ({ value, label: DS_LABELS[value] }))}
                  optionFilterProp="label"
                  onChange={(v) => setRow(r.channel, { dataSources: v })}
                />
              ),
            },
            {
              title: '红线清单',
              dataIndex: 'redlineList',
              width: 150,
              render: (_, r) => (
                <Select
                  size="small"
                  style={{ width: '100%' }}
                  disabled={readOnly}
                  value={r.redlineList}
                  options={Object.entries(REDLINE_LABELS).map(([value, label]) => ({ value, label }))}
                  onChange={(v) => setRow(r.channel, { redlineList: v })}
                />
              ),
            },
            {
              title: '触发条件',
              dataIndex: 'trigger',
              width: 130,
              render: (v: string) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{TRIGGER_CN[v] ?? v}</Typography.Text>,
            },
            ...(readOnly
              ? []
              : [
                  {
                    title: '操作',
                    key: 'ops',
                    width: 70,
                    render: (_: unknown, r: ChannelDiligenceRule) => (
                      <Popconfirm
                        title="删除该渠道规则？"
                        description="删除后该渠道背调回落保守兜底（深度背调 + 完整名单），不是不查。"
                        okText="删除"
                        okButtonProps={{ danger: true }}
                        cancelText="取消"
                        onConfirm={() =>
                          setF((s) => {
                            const next = { ...s };
                            delete next[r.channel];
                            return next;
                          })
                        }
                      >
                        <Button size="small" type="link" danger>
                          删除
                        </Button>
                      </Popconfirm>
                    ),
                  },
                ]),
          ]}
        />
        {invalid ? (
          <Alert style={{ marginTop: 12 }} type="warning" showIcon message="存在数据源为空或红线清单缺失的渠道行，请先补齐再保存。" />
        ) : null}
        {mut.isError ? <Alert style={{ marginTop: 12 }} type="error" showIcon message={errText(mut.error)} /> : null}
        {mut.isSuccess ? (
          <RuleSaveResult warnings={mut.data.warnings} summary={`共 ${rows.length} 个渠道的背调方案已按上表生效（下次背调执行即按新规则取方案）。`} />
        ) : null}
      </RuleSection>

      <RuleSection
        no="02"
        title="通过与不通过判定规则"
        note="背调出结论时按本节阈值定灯色：绿灯＝可判「通过（确认可开发）」，黄灯＝需人工复核后定，红灯＝命中红线只能判不通过或人工放行。"
        extra={
          <Space size={8} wrap>
            <RuleVersionTags isDefault={vd.is_default} updatedAt={vd.updated_at} active={vd.active} />
            {!readOnly ? (
              <Button size="small" type="primary" loading={vmut.isPending} disabled={verdictInvalid} onClick={saveVerdict}>
                保存判定规则
              </Button>
            ) : null}
          </Space>
        }
      >
        <RuleField
          label="通过所需已验证证据层数（层）"
          hint={`8 层证据链中已核验通过的层数至少达本值才可能给绿灯。范围 1~8，默认 ${vd.defaults.passMinVerifiedLayers}（全层齐备）。`}
        >
          <InputNumber
            min={1}
            max={8}
            step={1}
            style={{ width: 180 }}
            disabled={readOnly}
            value={vf.passMinVerifiedLayers}
            onChange={(x) => setVf((s) => ({ ...(s as VerdictForm), passMinVerifiedLayers: x }))}
          />
        </RuleField>
        <RuleField
          label="允许待核实项上限（项）"
          hint={`报告内「未查到 / 未验证」条数不超过本值才可能给绿灯；调高即容忍部分证据未核完。范围 0~20，默认 ${vd.defaults.passMaxPendingItems}。`}
        >
          <InputNumber
            min={0}
            max={20}
            step={1}
            style={{ width: 180 }}
            disabled={readOnly}
            value={vf.passMaxPendingItems}
            onChange={(x) => setVf((s) => ({ ...(s as VerdictForm), passMaxPendingItems: x }))}
          />
        </RuleField>
        <RuleField label="付款风险高/极高不得判通过" hint="开启时 D/P、远期 L/C、D/A、O/A 等高风险条款一律压黄灯需上级审批；关闭后只作提示不再拦绿灯。">
          <Switch
            checked={vf.blockHighPaymentRisk}
            disabled={readOnly}
            checkedChildren="拦"
            unCheckedChildren="放"
            onChange={(x) => setVf((s) => ({ ...(s as VerdictForm), blockHighPaymentRisk: x }))}
          />
        </RuleField>
        <RuleField label="命中高风险国家不得判通过" hint="开启时 FATF 灰/黑名单等存疑命中一律压黄灯人工复核；制裁名单命中属红线，不受本开关影响。">
          <Switch
            checked={vf.blockHighRiskCountry}
            disabled={readOnly}
            checkedChildren="拦"
            unCheckedChildren="放"
            onChange={(x) => setVf((s) => ({ ...(s as VerdictForm), blockHighRiskCountry: x }))}
          />
        </RuleField>
        {verdictInvalid ? (
          <Alert style={{ marginTop: 12 }} type="warning" showIcon message="请先填齐两个数值项（留空会被后端回落默认值）。" />
        ) : null}
        {vmut.isError ? <Alert style={{ marginTop: 12 }} type="error" showIcon message={errText(vmut.error)} /> : null}
        {vmut.isSuccess ? (
          <RuleSaveResult
            warnings={vmut.data.warnings}
            summary={`判定口径已生效：已验证证据 ≥${vmut.data.rule.passMinVerifiedLayers} 层、待核实 ≤${vmut.data.rule.passMaxPendingItems} 项${
              vmut.data.rule.blockHighPaymentRisk ? '、高付款风险拦通过' : '、高付款风险不拦通过'
            }${vmut.data.rule.blockHighRiskCountry ? '、高风险国家拦通过' : '、高风险国家不拦通过'}。`}
          />
        ) : null}
      </RuleSection>

      <RuleSection
        no="03"
        title="判定纪律"
        mode="readonly"
        note="背调域合规红线纪律，防「机器自动放行」与「绕过人工复核」，不随本页判定规则的调整而改变。"
      >
        <RuleDiscipline items={VERDICT_DISCIPLINE} />
      </RuleSection>

      <RuleFooterNote>
        本页保存需「业务规则编辑」权限；保存后立即生效（只影响此后新出具的报告，历史报告按当时口径留存），规则版本 +1 并留存审计。
      </RuleFooterNote>
    </div>
  );
}

// 跨境摆渡通道配置弹窗（M8-03「修改配置」，对应 icap_setting(key='ferry.channel')）。
// 本弹窗只呈现可填参数表单：通道现状（复制规则、防环前缀、回调主机、跨境门禁、就绪缺项）在页面
// 「摆渡通道」卡片与顶部统计里只读展示，此处不重复，也不写说明性段落。
// 敏感项 cnAccessKeySecret / sgAccessKeySecret / callbackSecret 保存后不回显，留空即保持库中原值。
// 读写走 GET | PATCH /ferry/channel；变更 100% 写 agent_audit_event（只记字段名，不落明文密钥）。
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { Alert, Card, Input, InputNumber, Modal, Select, Switch, Tag, Typography, message } from 'antd';
import { apiGet, apiPatch } from '../../api.js';

type Kind = 'text' | 'secret' | 'number' | 'switch' | 'select' | 'textarea';

interface FieldSpec {
  key: string;
  label: string;
  kind?: Kind;
  options?: string[];
  optionLabels?: Record<string, string>;
  hint?: string;
  placeholder?: string;
  /** 数值输入后缀单位（仅展示）。 */
  suffix?: string;
}

interface SectionSpec {
  title: string;
  fields: FieldSpec[];
}

const CREDENTIAL_MODES = ['ram_ak', 'sts_role', 'ecs_ram_role'];
const CREDENTIAL_MODE_LABELS: Record<string, string> = {
  ram_ak: 'RAM 子账号 AccessKey（AK/SK 直配）',
  sts_role: 'STS 角色扮演（须填角色 ARN）',
  ecs_ram_role: 'ECS/ACK 实例 RAM 角色（免密钥）',
};
const REPLICATION_STATUSES = ['enabled', 'initializing', 'deleting', 'disabled'];
const REPLICATION_STATUS_LABELS: Record<string, string> = {
  enabled: '已启用（复制规则生效）',
  initializing: '初始化中（首次全量复制）',
  deleting: '删除中',
  disabled: '未启用（仅登记口径）',
};
const DATA_ORIGINS = ['sample', 'real'];
const DATA_ORIGIN_LABELS: Record<string, string> = {
  sample: '脱敏样本（联调，不受门禁约束）',
  real: '真实客户数据（受跨境合规门禁约束）',
};
const SECTIONS: SectionSpec[] = [
  {
    title: '双地域存储桶',
    fields: [
      { key: 'cnRegion', label: '广州侧地域', placeholder: 'cn-guangzhou' },
      { key: 'sgRegion', label: '新加坡侧地域', placeholder: 'ap-southeast-1' },
      { key: 'cnBucket', label: '广州侧 Bucket', placeholder: 'icap-cn-primary-data' },
      { key: 'sgBucket', label: '新加坡侧 Bucket', placeholder: 'icap-sg-collector' },
      { key: 'cnEndpoint', label: '广州侧 Endpoint', placeholder: 'oss-cn-guangzhou.aliyuncs.com', hint: '只填主机名，不含协议前缀' },
      { key: 'sgEndpoint', label: '新加坡侧 Endpoint', placeholder: 'oss-ap-southeast-1.aliyuncs.com' },
    ],
  },
  {
    title: '访问凭据',
    fields: [
      { key: 'credentialMode', label: '凭据方式', kind: 'select', options: CREDENTIAL_MODES, optionLabels: CREDENTIAL_MODE_LABELS },
      { key: 'replicationRoleArn', label: '复制角色 ARN', placeholder: 'acs:ram::<uid>:role/oss-replication', hint: 'STS 方式必填' },
      { key: 'cnAccessKeyId', label: '广州侧 AccessKey ID' },
      { key: 'cnAccessKeySecret', label: '广州侧 AccessKey Secret', kind: 'secret' },
      { key: 'sgAccessKeyId', label: '新加坡侧 AccessKey ID' },
      { key: 'sgAccessKeySecret', label: '新加坡侧 AccessKey Secret', kind: 'secret' },
      { key: 'sseKmsKeyId', label: '服务端加密 KMS 主密钥 ID', placeholder: '可留空（默认 SSE-OSS）' },
    ],
  },
  {
    title: '跨区域复制规则（CRR，批量通道）',
    fields: [
      { key: 'crrRuleId', label: '复制规则 ID', placeholder: 'icap-ferry-crr' },
      { key: 'replicationStatus', label: '规则状态', kind: 'select', options: REPLICATION_STATUSES, optionLabels: REPLICATION_STATUS_LABELS },
      {
        key: 'outboundPrefixes',
        label: '去程前缀（每行一条）',
        kind: 'textarea',
        placeholder: 'tasks/',
        hint: '须以 tasks/ 开头',
      },
      {
        key: 'inboundPrefixes',
        label: '回程前缀（每行一条）',
        kind: 'textarea',
        placeholder: 'results/\nmeta/\nshots/',
        hint: '须以 results/ | meta/ | shots/ 开头',
      },
      { key: 'rtcEnabled', label: 'RTCP 实时复制', kind: 'switch' },
      { key: 'transferAcceleration', label: '传输加速', kind: 'switch' },
      { key: 'replicateDeletions', label: '复制删除操作', kind: 'switch', hint: '须保持关闭' },
      { key: 'replicateDeleteMarkers', label: '复制删除标记', kind: 'switch', hint: '须保持关闭' },
    ],
  },
  {
    title: '事件通知与 HTTPS 回调（单条实时通道）',
    fields: [
      { key: 'eventRuleName', label: '事件通知规则名', placeholder: 'icap-ferry-notify' },
      { key: 'mnsQueue', label: '通知目标队列（MNS）', placeholder: 'icap-ferry-results' },
      {
        key: 'callbackUrl',
        label: '回调地址',
        placeholder: 'https://api.example.com/ferry/callback',
        hint: '须为 https，且以 /ferry/callback 结尾',
      },
      { key: 'callbackSecret', label: '回调 HMAC 密钥', kind: 'secret' },
      { key: 'callbackIpAllowlist', label: '来源 IP 白名单（每行一条）', kind: 'textarea', placeholder: '203.0.113.10\n198.51.100.0/24' },
      { key: 'callbackMtls', label: '回调双向 TLS（mTLS）', kind: 'switch' },
      { key: 'replayWindowSec', label: '时间戳防重放窗口（秒）', kind: 'number', suffix: '秒' },
      { key: 'rateLimitPerMin', label: '回调限流（次/分）', kind: 'number', suffix: '次/分' },
    ],
  },
  {
    title: '任务租约与重试调度',
    fields: [
      { key: 'leaseTtlSec', label: '租约有效期（秒）', kind: 'number', suffix: '秒' },
      { key: 'maxAttempts', label: '默认最大重试次数', kind: 'number', suffix: '次' },
      { key: 'retryBackoffBaseSec', label: '重试退避基数（秒）', kind: 'number', suffix: '秒' },
      { key: 'retryBackoffCapSec', label: '重试退避封顶（秒）', kind: 'number', suffix: '秒' },
      { key: 'claimBatchSize', label: '单次领取条数', kind: 'number', suffix: '条' },
      { key: 'workerConcurrency', label: 'worker 并发数', kind: 'number', suffix: '个' },
      { key: 'dataOrigin', label: '数据来源默认口径', kind: 'select', options: DATA_ORIGINS, optionLabels: DATA_ORIGIN_LABELS },
    ],
  },
];

const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 };
const LABEL_STYLE: CSSProperties = { display: 'block', marginBottom: 4, fontSize: 13 };
const HINT_STYLE: CSSProperties = { marginTop: 4, fontSize: 12, color: 'rgba(0,0,0,0.45)' };

/** 数组类字段（提交前按行/逗号拆分为字符串数组）。 */
const LIST_KEYS = ['outboundPrefixes', 'inboundPrefixes', 'callbackIpAllowlist'];
/** 数值类字段（提交前转 number，空串交由后端回落默认）。 */
const NUMBER_KEYS = new Set(SECTIONS.flatMap((sec) => sec.fields.filter((f) => f.kind === 'number').map((f) => f.key)));

export interface FerryConfigModalProps {
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}

const asText = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const asList = (v: unknown): string => (Array.isArray(v) ? v.join('\n') : asText(v));
const toList = (v: string): string[] =>
  v
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

export function FerryConfigModal({ open, onClose, onDone }: FerryConfigModalProps): ReactElement {
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [secretsSet, setSecretsSet] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 打开时只读可填配置本身（掩码后）；就绪度/门禁等只读信息由页面列表展示，本弹窗不拉取
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError(null);
    void (async () => {
      setBusy(true);
      try {
        const v = (await apiGet('/ferry/channel', { full: 1 })) as Record<string, unknown> | null;
        if (!alive) return;
        setForm((v?.config as Record<string, unknown>) ?? {});
        setSecretsSet(Array.isArray(v?.secrets_set) ? (v?.secrets_set as string[]) : []);
      } catch (e) {
        if (!alive) return;
        setError(`通道配置读取失败：${(e as Error)?.message ?? '未知错误'}`);
        setForm({});
        setSecretsSet([]);
      } finally {
        if (alive) setBusy(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [open]);

  const set = (key: string, val: unknown): void => setForm((prev) => ({ ...prev, [key]: val }));

  const renderField = (f: FieldSpec): ReactElement => {
    const kind = f.kind ?? 'text';
    const v = form[f.key];
    const hasSecret = secretsSet.includes(f.key);
    let control: ReactElement;
    if (kind === 'secret') {
      control = (
        <Input
          type="password"
          value={asText(v)}
          placeholder={hasSecret ? '已录入，留空即不改' : '未录入'}
          onChange={(e) => set(f.key, e.target.value)}
          autoComplete="new-password"
        />
      );
    } else if (kind === 'number') {
      control = (
        <InputNumber
          style={{ width: '100%' }}
          value={typeof v === 'number' ? v : v === undefined || v === null || v === '' ? undefined : Number(v)}
          placeholder={f.placeholder}
          onChange={(n) => set(f.key, n ?? '')}
        />
      );
    } else if (kind === 'switch') {
      control = <Switch checked={v === true || v === 'true'} onChange={(c) => set(f.key, c)} />;
    } else if (kind === 'select') {
      control = (
        <Select
          value={asText(v) || undefined}
          placeholder="未设置"
          onChange={(x) => set(f.key, x)}
          options={(f.options ?? []).map((o) => ({ value: o, label: f.optionLabels?.[o] ?? o }))}
        />
      );
    } else if (kind === 'textarea') {
      control = <Input.TextArea rows={3} value={asList(v)} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />;
    } else {
      control = <Input value={asText(v)} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />;
    }
    return (
      <div key={f.key}>
        <Typography.Text type="secondary" style={LABEL_STYLE}>
          {f.label}
          {kind === 'secret' && hasSecret ? <Tag color="gold" style={{ marginLeft: 6 }}>已录入</Tag> : null}
          {kind === 'secret' && !hasSecret ? <Tag style={{ marginLeft: 6 }}>未录入</Tag> : null}
        </Typography.Text>
        {control}
        {f.hint ? (
          <Typography.Text type="secondary" style={HINT_STYLE}>
            {f.hint}
          </Typography.Text>
        ) : null}
      </div>
    );
  };

  const handleSave = async (): Promise<void> => {
    const body: Record<string, unknown> = { ...form };
    for (const key of LIST_KEYS) body[key] = toList(asList(body[key]));
    for (const key of NUMBER_KEYS) {
      const raw = body[key];
      body[key] = raw === '' || raw === undefined || raw === null ? '' : Number(raw);
    }
    setBusy(true);
    setError(null);
    try {
      await apiPatch('/ferry/channel', body);
      message.success('摆渡通道配置已保存（敏感项留空即保持原值）');
      onDone?.();
      onClose();
    } catch (e) {
      setError((e as Error)?.message ?? '保存失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="摆渡通道配置"
      onCancel={onClose}
      onOk={() => void handleSave()}
      okText="保存配置"
      cancelText="取消"
      confirmLoading={busy}
      width={820}
      centered
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
    >
      {error ? (
        <Alert type="error" showIcon style={{ marginBottom: 12 }} message="保存失败" description={<pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{error}</pre>} />
      ) : null}

      {SECTIONS.map((sec) => (
        <Card key={sec.title} size="small" title={sec.title} style={{ marginBottom: 12 }}>
          <div style={GRID}>{sec.fields.map(renderField)}</div>
        </Card>
      ))}
    </Modal>
  );
}

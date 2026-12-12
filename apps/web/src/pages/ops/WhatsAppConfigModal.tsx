// WhatsApp 商务号（WhatsApp Business Platform / Cloud API）配置弹窗（whatsapp 渠道「修改配置」）。
// 真实口径：Cloud API **不提供读取收件箱的接口**，客户来信只能靠 Meta Webhook 推送到回调地址；
// 因此本渠道以「Webhook 被动实时接收」为唯一入站通道，主动拉取区块仅用于回补媒体/状态与漏收（受平台接口能力与审批限制）。
// 一个数据源行内可放多个发送/接收号码（config.numbers 数组，对应「号码池轮换」）；
// 号码级令牌留空则回落顶层 accessToken（系统用户令牌）。
// 敏感项 appSecret / accessToken / verifyToken / numbers[].accessToken 保存后不回显，留空即保持库中原值
// （后端 updateSource 按 numbers[].id 匹配回填）。提交走 PATCH /ingest/sources/:id，全部参数入 config。
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Input, InputNumber, Modal, Select, Space, Switch, Typography, message } from 'antd';
import { apiPatch } from '../../api.js';

interface NumberRow {
  key: number;
  /** Phone number ID（WhatsApp 号码对象 ID，非手机号）：稳定标识，后端按 id 匹配回填留空的访问令牌。 */
  id: string;
  /** 备注名（列表/日志展示用）。 */
  name: string;
  /** 号码本身，E.164 国际格式（如 +8613800000000）。 */
  phoneNumber: string;
  /** 已通过 Meta 审核的显示名（Graph 字段 verified_name）。 */
  verifiedName: string;
  /** 敏感：号级访问令牌，留空=不改（沿用库中原值）；不填则用顶层系统用户令牌。 */
  accessToken: string;
  /** 仅用于占位提示，不提交。 */
  hasSecret: boolean;
  enabled: boolean;
}

// Meta WABA 对象可订阅的 webhook 字段（以官方《WhatsApp Business Platform webhook fields》为准；messages 为询盘入站必需）。
const SUBSCRIBE_FIELDS = [
  'messages',
  'account_alerts',
  'account_review_status',
  'message_template_status_update',
  'phone_number_quality_update',
  'phone_name_quality_update',
  'security_alerts',
  'user_settings',
];
const SUBSCRIBE_LABELS: Record<string, string> = {
  messages: '客户消息（messages）',
  account_alerts: '账号告警（account_alerts）',
  account_review_status: '审核状态（account_review_status）',
  message_template_status_update: '模板审核回执（message_template_status_update）',
  phone_number_quality_update: '号码质量分变更（phone_number_quality_update）',
  phone_name_quality_update: '显示名质量变更（phone_name_quality_update）',
  security_alerts: '安全告警（security_alerts）',
  user_settings: '账号设置变更（user_settings）',
};
// 客服窗口（小时）：窗口内可直接回复自由文本，超出须用已审核模板消息（HSM）。
const CS_WINDOWS = ['24', '72'];
const CS_WINDOW_LABELS: Record<string, string> = {
  '24': '24 小时（标准客服窗口）',
  '72': '72 小时（来自点击广告 / Free entry point 的会话）',
};
const TEMPLATE_LANGUAGES = ['en_US', 'en_GB', 'zh_CN', 'zh_HK', 'es_ES', 'pt_BR', 'ru_RU', 'ar_SA', 'ja_JP', 'de_DE', 'fr_FR'];
const DEFAULT_GRAPH_VERSION = 'v21.0';
const DEFAULT_GRAPH_BASE = 'https://graph.facebook.com';
const WEBHOOK_PATH = '/api/ingest/webhook/whatsapp';

export interface WhatsAppConfigModalProps {
  open: boolean;
  /** 当前数据源行（含 id / label / enabled / config / secretsSet / secretFlags）。 */
  source: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

function newKey(seq: { current: number }): number {
  seq.current += 1;
  return seq.current;
}

/** 生成 48 位十六进制随机串，作 Webhook 回调校验令牌（Verify Token）。 */
function randomToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function currentCallbackUrl(): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}${WEBHOOK_PATH}`;
}

export function WhatsAppConfigModal({ open, source, onClose, onDone }: WhatsAppConfigModalProps): ReactElement {
  // 基础
  const [label, setLabel] = useState('');
  const [enabled, setEnabled] = useState(true);
  // Meta 应用 + WhatsApp 商业账号（WABA）
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [businessAccountId, setBusinessAccountId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [tokenExpireAt, setTokenExpireAt] = useState('');
  const [graphVersion, setGraphVersion] = useState(DEFAULT_GRAPH_VERSION);
  const [graphBaseUrl, setGraphBaseUrl] = useState(DEFAULT_GRAPH_BASE);
  // Webhook 被动接收（唯一入站通道）
  const [webhookEnabled, setWebhookEnabled] = useState(true);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [subscribeFields, setSubscribeFields] = useState<string[]>(['messages']);
  const [verifySignature, setVerifySignature] = useState(true);
  const [dedupByWamid, setDedupByWamid] = useState(true);
  const [receiveStatuses, setReceiveStatuses] = useState(true);
  const [onlyCustomerMessage, setOnlyCustomerMessage] = useState(true);
  // 客服窗口与媒体
  const [csWindowHours, setCsWindowHours] = useState('24');
  const [downloadMedia, setDownloadMedia] = useState(true);
  const [mediaMaxMb, setMediaMaxMb] = useState<number | undefined>(5);
  const [templateNamespace, setTemplateNamespace] = useState('');
  const [templateLanguage, setTemplateLanguage] = useState('en_US');
  // 主动补拉（受平台能力限制）
  const [pollEnabled, setPollEnabled] = useState(false);
  const [intervalMin, setIntervalMin] = useState<number | undefined>(undefined);
  const [pageSize, setPageSize] = useState<number | undefined>(undefined);
  const [sinceCursor, setSinceCursor] = useState('');
  const [timeoutSec, setTimeoutSec] = useState<number | undefined>(undefined);
  // 号码池
  const [numbers, setNumbers] = useState<NumberRow[]>([]);
  const [secretsSet, setSecretsSet] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keySeq = useRef(0);

  const sourceId = Number(source?.id ?? 0);

  // 每次打开按当前行数据初始化（config 内的敏感键已被后端剥除）。
  useEffect(() => {
    if (!open) return;
    const cfg = (source?.config ?? {}) as {
      appId?: string;
      businessAccountId?: string;
      tokenExpireAt?: string;
      graphVersion?: string;
      graphBaseUrl?: string;
      webhookEnabled?: boolean;
      webhookCallbackUrl?: string;
      subscribeFields?: string[];
      verifySignature?: boolean;
      dedupByWamid?: boolean;
      receiveStatuses?: boolean;
      onlyCustomerMessage?: boolean;
      csWindowHours?: number;
      downloadMedia?: boolean;
      mediaMaxMb?: number;
      templateNamespace?: string;
      templateLanguage?: string;
      pollEnabled?: boolean;
      pullIntervalMin?: number;
      pageSize?: number;
      sinceCursor?: string;
      timeoutSec?: number;
      numbers?: Record<string, unknown>[];
    };
    const flags = ((source?.secretFlags ?? {}) as Record<string, boolean[]>).numbers ?? [];
    const rows = Array.isArray(cfg.numbers) ? cfg.numbers : [];
    keySeq.current = 0;
    setLabel(String(source?.label ?? ''));
    setEnabled(source?.enabled !== false);
    setAppId(String(cfg.appId ?? ''));
    setAppSecret('');
    setBusinessAccountId(String(cfg.businessAccountId ?? ''));
    setAccessToken('');
    setTokenExpireAt(String(cfg.tokenExpireAt ?? ''));
    setGraphVersion(String(cfg.graphVersion ?? DEFAULT_GRAPH_VERSION));
    setGraphBaseUrl(String(cfg.graphBaseUrl ?? DEFAULT_GRAPH_BASE));
    setWebhookEnabled(cfg.webhookEnabled !== false);
    setCallbackUrl(String(cfg.webhookCallbackUrl ?? currentCallbackUrl()));
    setVerifyToken('');
    setSubscribeFields(Array.isArray(cfg.subscribeFields) && cfg.subscribeFields.length > 0 ? cfg.subscribeFields : ['messages']);
    setVerifySignature(cfg.verifySignature !== false);
    setDedupByWamid(cfg.dedupByWamid !== false);
    setReceiveStatuses(cfg.receiveStatuses !== false);
    setOnlyCustomerMessage(cfg.onlyCustomerMessage !== false);
    setCsWindowHours(String(cfg.csWindowHours ?? 24));
    setDownloadMedia(cfg.downloadMedia !== false);
    setMediaMaxMb(typeof cfg.mediaMaxMb === 'number' ? cfg.mediaMaxMb : 5);
    setTemplateNamespace(String(cfg.templateNamespace ?? ''));
    setTemplateLanguage(String(cfg.templateLanguage ?? 'en_US'));
    setPollEnabled(cfg.pollEnabled === true);
    setIntervalMin(typeof cfg.pullIntervalMin === 'number' ? cfg.pullIntervalMin : undefined);
    setPageSize(typeof cfg.pageSize === 'number' ? cfg.pageSize : undefined);
    setSinceCursor(String(cfg.sinceCursor ?? ''));
    setTimeoutSec(typeof cfg.timeoutSec === 'number' ? cfg.timeoutSec : undefined);
    setNumbers(
      rows.map((n, i) => ({
        key: newKey(keySeq),
        id: String(n.id ?? ''),
        name: String(n.name ?? ''),
        phoneNumber: String(n.phoneNumber ?? ''),
        verifiedName: String(n.verifiedName ?? ''),
        accessToken: '',
        hasSecret: flags[i] === true,
        enabled: n.enabled !== false,
      })),
    );
    setSecretsSet(Array.isArray(source?.secretsSet) ? (source?.secretsSet as string[]) : []);
    setBusy(false);
    setError(null);
  }, [open, source]);

  const patch = (key: number, patchObj: Partial<NumberRow>): void =>
    setNumbers((prev) => prev.map((r) => (r.key === key ? { ...r, ...patchObj } : r)));

  const addNumber = (): void =>
    setNumbers((prev) => [
      ...prev,
      { key: newKey(keySeq), id: '', name: '', phoneNumber: '', verifiedName: '', accessToken: '', hasSecret: false, enabled: true },
    ]);

  const removeNumber = (key: number): void => setNumbers((prev) => prev.filter((r) => r.key !== key));

  const handleSave = async (): Promise<void> => {
    if (!label.trim()) {
      setError('请填写数据源名称');
      return;
    }
    if (numbers.length === 0) {
      setError('请至少添加一个 WhatsApp 号码（Phone number ID）');
      return;
    }
    if (numbers.some((n) => !n.id.trim())) {
      setError('每个号码都需填写 Phone number ID（Meta 后台 WhatsApp > API setup 可见）');
      return;
    }
    if (numbers.filter((n) => n.enabled).length === 0) {
      setError('至少保留一个启用中的号码，否则无法接收与回复');
      return;
    }
    if (webhookEnabled && !callbackUrl.trim()) {
      setError('启用 Webhook 接收需填写回调地址（须为公网可访问的 HTTPS 地址）');
      return;
    }
    if (webhookEnabled && !verifyToken.trim() && !secretsSet.includes('verifyToken')) {
      setError('启用 Webhook 接收需填写 Verify Token（用于 Meta 回调校验，可点「随机生成」）');
      return;
    }
    if (subscribeFields.length === 0) {
      setError('请至少订阅一个 webhook 字段（询盘入站须订阅 messages）');
      return;
    }
    if (pollEnabled && (intervalMin == null || intervalMin <= 0)) {
      setError('启用主动补拉需设置自动采集间隔时长（分）');
      return;
    }
    if (downloadMedia && (mediaMaxMb == null || mediaMaxMb <= 0)) {
      setError('启用媒体下载需填写单条媒体大小上限（Cloud API 上限 5MB）');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiPatch(`/ingest/sources/${sourceId}`, {
        label: label.trim(),
        enabled,
        config: {
          appId,
          appSecret, // 空串→后端保留原值（留空不改）
          businessAccountId,
          accessToken, // 空串→后端保留原值（顶层系统用户令牌）
          tokenExpireAt,
          graphVersion,
          graphBaseUrl,
          webhookEnabled,
          webhookCallbackUrl: callbackUrl,
          verifyToken, // 空串→后端保留原值（留空不改）
          subscribeFields,
          verifySignature,
          dedupByWamid,
          receiveStatuses,
          onlyCustomerMessage,
          csWindowHours: Number(csWindowHours),
          downloadMedia,
          mediaMaxMb,
          templateNamespace,
          templateLanguage,
          pollEnabled,
          pullIntervalMin: intervalMin,
          pageSize,
          sinceCursor,
          timeoutSec,
          numbers: numbers.map((n) => ({
            id: n.id,
            name: n.name,
            phoneNumber: n.phoneNumber,
            verifiedName: n.verifiedName,
            accessToken: n.accessToken, // 空串→后端按 id 回填原值（留空不改）
            enabled: n.enabled,
          })),
        },
      });
      message.success(`已保存 WhatsApp 配置（${numbers.length} 个号码）`);
      onDone?.();
      onClose();
    } catch (e) {
      setError((e as Error).message ?? '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const labelStyle = { fontSize: 12 } as const;
  const grid2 = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 } as const;
  const grid3 = { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 } as const;
  const hint = (text: string): ReactElement => (
    <Typography.Text type="secondary" style={{ fontSize: 11 }}>
      {text}
    </Typography.Text>
  );

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={`修改配置 · ${label || 'WhatsApp 商务号'}`}
      width={840}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={busy} onClick={() => void handleSave()}>
            保存配置
          </Button>
        </Space>
      }
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
        WhatsApp Business Platform（Cloud API）客户来信<strong>只能由 Meta Webhook 推送入站</strong>（平台不提供读取收件箱的接口），
        故本渠道以 Webhook 实时接收为主通道；「主动补拉」仅用于回补媒体/消息状态与漏收，需相应接口审批。
        App Secret / 访问令牌 / Verify Token 为敏感项，保存后不回显，留空即沿用原值。
      </Typography.Paragraph>

      {/* 基础 */}
      <Card size="small" title="基础" style={{ marginBottom: 12 }}>
        <div style={grid2}>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              数据源名称 *
            </Typography.Text>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="如 WhatsApp 商务号" />
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              启用
            </Typography.Text>
            <div>
              <Switch checked={enabled} onChange={setEnabled} />
            </div>
          </div>
        </div>
      </Card>

      {/* Meta 应用 + WABA */}
      <Card size="small" title="Meta 应用与 WhatsApp 商业账号（WABA）" style={{ marginBottom: 12 }}>
        <div style={grid2}>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              App ID
            </Typography.Text>
            <Input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="Meta for Developers 应用编号" />
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              App Secret
            </Typography.Text>
            <Input.Password
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              placeholder={secretsSet.includes('appSecret') ? '••••••  已配置则留空不改' : '用于校验 X-Hub-Signature-256 签名'}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              WhatsApp 商业账号 ID（WABA ID / business ID）
            </Typography.Text>
            <Input
              value={businessAccountId}
              onChange={(e) => setBusinessAccountId(e.target.value)}
              placeholder="如 1055300111660806（Meta 后台 WhatsApp > API setup）"
            />
            {hint('订阅 webhook 与读取模板、洞察数据都在该商业账号主体上进行。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              访问令牌（System User Access Token）
            </Typography.Text>
            <Input.Password
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              placeholder={secretsSet.includes('accessToken') ? '••••••  已配置则留空不改' : '系统用户长期令牌，号码未填号级令牌时沿用此值'}
            />
            {hint('建议用系统用户令牌（不过期）而非管理员临时令牌；仅存本系统，不回显。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              令牌到期时间（选填）
            </Typography.Text>
            <Input value={tokenExpireAt} onChange={(e) => setTokenExpireAt(e.target.value)} placeholder="2026-12-11T12:00:00Z" />
            {hint('ISO 时间，用于到期前提醒轮换；系统用户令牌可留空。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              Graph API 版本
            </Typography.Text>
            <Input value={graphVersion} onChange={(e) => setGraphVersion(e.target.value)} placeholder={DEFAULT_GRAPH_VERSION} />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <Typography.Text type="secondary" style={labelStyle}>
              Graph API 基础地址
            </Typography.Text>
            <Input value={graphBaseUrl} onChange={(e) => setGraphBaseUrl(e.target.value)} placeholder={DEFAULT_GRAPH_BASE} />
            {hint('发送走 ' + '{graphBaseUrl}/{版本}/{Phone number ID}/messages' + '；媒体下载走 /{media ID}。')}
          </div>
        </div>
      </Card>

      {/* Webhook 实时接收 */}
      <Card
        size="small"
        title="Webhook 实时接收（唯一入站通道 · 不参与定时采集）"
        style={{ marginBottom: 12 }}
        extra={<Switch checked={webhookEnabled} onChange={setWebhookEnabled} checkedChildren="已启用" unCheckedChildren="已停用" />}
      >
        <div style={grid2}>
          <div style={{ gridColumn: '1 / -1' }}>
            <Typography.Text type="secondary" style={labelStyle}>
              回调地址（Callback URL）*
            </Typography.Text>
            <Space.Compact style={{ width: '100%' }}>
              <Input
                value={callbackUrl}
                onChange={(e) => setCallbackUrl(e.target.value)}
                placeholder="https://your-domain/api/ingest/webhook/whatsapp"
              />
              <Button onClick={() => void navigator.clipboard?.writeText(callbackUrl)}>复制</Button>
              <Button onClick={() => setCallbackUrl(currentCallbackUrl())}>当前站点</Button>
            </Space.Compact>
            {hint('须为公网可访问的 HTTPS 地址，填入 Meta 后台「WhatsApp > Configuration」的 Webhook 回调地址（订阅模式需 HTTPS + 有效证书）。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              Verify Token（回调校验令牌）*
            </Typography.Text>
            <Space.Compact style={{ width: '100%' }}>
              <Input.Password
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
                placeholder={secretsSet.includes('verifyToken') ? '••••••  已配置则留空不改' : '自定义字符串，需与 Meta 后台一致'}
              />
              <Button onClick={() => setVerifyToken(randomToken())}>随机生成</Button>
            </Space.Compact>
            {hint('Meta 首次 GET 校验（hub.mode / hub.verify_token / hub.challenge）时比对此值；保存后本系统不再回显。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              订阅字段（WABA 对象）
            </Typography.Text>
            <Select
              mode="multiple"
              style={{ width: '100%' }}
              value={subscribeFields}
              onChange={(v) => setSubscribeFields(v as string[])}
              options={SUBSCRIBE_FIELDS.map((f) => ({ label: SUBSCRIBE_LABELS[f] ?? f, value: f }))}
            />
            {hint('订阅在 Meta 后台对 WABA 生效；只有 messages 会带来客户来信，其余为状态/合规回执。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              校验推送签名（X-Hub-Signature-256）
            </Typography.Text>
            <div>
              <Switch checked={verifySignature} onChange={setVerifySignature} />
            </div>
            {hint('用 App Secret 对请求体 HMAC-SHA256 验签，校验失败拒绝入库。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              按 wamid 去重（防 Meta 重试重复入库）
            </Typography.Text>
            <div>
              <Switch checked={dedupByWamid} onChange={setDedupByWamid} />
            </div>
            {hint('Meta 推送失败会重试，同一条消息可能多次到达；消息 ID（wamid）作幂等键。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              接收消息状态回执（sent / delivered / read）
            </Typography.Text>
            <div>
              <Switch checked={receiveStatuses} onChange={setReceiveStatuses} />
            </div>
            {hint('状态回执只更新已有记录的送达/已读，不生成新询盘。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              仅客户来信计为询盘
            </Typography.Text>
            <div>
              <Switch checked={onlyCustomerMessage} onChange={setOnlyCustomerMessage} />
            </div>
            {hint('过滤我方发出的消息（业务回调），避免把回复当新询盘。')}
          </div>
        </div>
      </Card>

      {/* 客服窗口与媒体 */}
      <Card size="small" title="客服窗口与媒体" style={{ marginBottom: 12 }}>
        <div style={grid3}>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              客服窗口时长
            </Typography.Text>
            <Select
              style={{ width: '100%' }}
              value={csWindowHours}
              onChange={(v) => setCsWindowHours(String(v))}
              options={CS_WINDOWS.map((h) => ({ label: CS_WINDOW_LABELS[h] ?? h, value: h }))}
            />
            {hint('窗口内可自由回复；超窗只能发已审核模板消息（HSM）。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              下载消息媒体附件
            </Typography.Text>
            <div>
              <Switch checked={downloadMedia} onChange={setDownloadMedia} />
            </div>
            {hint('webhook 只给 media ID，需另调 GET /{media ID} 取临时 URL（有效期约 5 分钟）。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              单条媒体大小上限（MB）
            </Typography.Text>
            <InputNumber min={1} max={5} style={{ width: '100%' }} value={mediaMaxMb} onChange={(v) => setMediaMaxMb(v ?? undefined)} placeholder="5" />
            {hint('Cloud API 媒体下载上限 5MB。')}
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              模板命名空间（选填）
            </Typography.Text>
            <Input value={templateNamespace} onChange={(e) => setTemplateNamespace(e.target.value)} placeholder="如 1a2b3c4d_whatsapp_namespace" />
            {hint('发模板消息时用；采集侧可留空。')}
          </div>
          <div style={{ gridColumn: '2 / span 2' }}>
            <Typography.Text type="secondary" style={labelStyle}>
              默认模板语言
            </Typography.Text>
            <Select
              style={{ width: '100%' }}
              value={templateLanguage}
              onChange={(v) => setTemplateLanguage(String(v))}
              options={TEMPLATE_LANGUAGES.map((l) => ({ label: l, value: l }))}
            />
            {hint('超窗回复选模板时按此语言匹配（模板须已通过审核）。')}
          </div>
        </div>
      </Card>

      {/* 主动补拉 */}
      <Card
        size="small"
        title="主动补拉（仅回补漏收/状态，受平台接口能力限制）"
        style={{ marginBottom: 12 }}
        extra={<Switch checked={pollEnabled} onChange={setPollEnabled} checkedChildren="已启用" unCheckedChildren="已停用" />}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
          Cloud API 无「读取收件箱」接口，来信以 Webhook 为准；此处补拉仅用于按消息状态/媒体回补与漏收核对。
          与 Webhook 推送共用 wamid 作幂等键，补拉不会产生重复询盘。停用则完全依赖 Webhook。
        </Typography.Paragraph>
        <div style={grid3}>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              自动采集间隔时长（分）
            </Typography.Text>
            <InputNumber min={1} style={{ width: '100%' }} value={intervalMin} onChange={(v) => setIntervalMin(v ?? undefined)} placeholder="如 30" />
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              每次拉取条数
            </Typography.Text>
            <InputNumber min={1} style={{ width: '100%' }} value={pageSize} onChange={(v) => setPageSize(v ?? undefined)} placeholder="如 50" />
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              连接超时（秒）
            </Typography.Text>
            <InputNumber min={1} style={{ width: '100%' }} value={timeoutSec} onChange={(v) => setTimeoutSec(v ?? undefined)} placeholder="如 30" />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <Typography.Text type="secondary" style={labelStyle}>
              增量起始时间 / 游标
            </Typography.Text>
            <Input value={sinceCursor} onChange={(e) => setSinceCursor(e.target.value)} placeholder="如 2026-12-01T00:00:00Z" />
          </div>
        </div>
      </Card>

      {/* 号码池 */}
      <Card size="small" title="WhatsApp 号码列表（号码池轮换 · 一个数据源可挂多个号码）">
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {numbers.map((n, idx) => (
            <Card
              key={n.key}
              size="small"
              title={`号码 ${idx + 1}${n.name ? `：${n.name}` : ''}`}
              extra={
                <Button type="link" size="small" danger onClick={() => removeNumber(n.key)}>
                  删除
                </Button>
              }
            >
              <div style={grid2}>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    Phone number ID *
                  </Typography.Text>
                  <Input size="small" value={n.id} onChange={(e) => patch(n.key, { id: e.target.value })} placeholder="如 1055300111660807" />
                  {hint('号码对象 ID（webhook 的 metadata.phone_number_id 即此值），用作稳定标识。')}
                </div>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    号码（E.164）
                  </Typography.Text>
                  <Input size="small" value={n.phoneNumber} onChange={(e) => patch(n.key, { phoneNumber: e.target.value })} placeholder="如 +8613800000000" />
                </div>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    备注名
                  </Typography.Text>
                  <Input size="small" value={n.name} onChange={(e) => patch(n.key, { name: e.target.value })} placeholder="如 销售一线号" />
                </div>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    已审核显示名（verified_name）
                  </Typography.Text>
                  <Input size="small" value={n.verifiedName} onChange={(e) => patch(n.key, { verifiedName: e.target.value })} placeholder="如 ICAP Packaging" />
                </div>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    号级访问令牌（选填）
                  </Typography.Text>
                  <Input.Password
                    size="small"
                    value={n.accessToken}
                    onChange={(e) => patch(n.key, { accessToken: e.target.value })}
                    placeholder={n.hasSecret ? '••••••  已配置则留空不改' : '留空则用顶层系统用户令牌'}
                  />
                </div>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    启用
                  </Typography.Text>
                  <div>
                    <Switch size="small" checked={n.enabled} onChange={(v) => patch(n.key, { enabled: v })} />
                  </div>
                </div>
              </div>
            </Card>
          ))}
          <Button type="dashed" block onClick={addNumber}>
            + 添加号码
          </Button>
        </Space>
      </Card>

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} onClose={() => setError(null)} closable /> : null}
    </Modal>
  );
}

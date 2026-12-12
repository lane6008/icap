// Facebook 主页私信配置弹窗（facebook 渠道「修改配置」）：
// 双配口径：Webhook 被动实时接收为主（Meta 主动推送，不参与定时采集）；Graph API 主动拉取仅在「自动采集间隔」与「手动拉取」时生效。
// 提交走 PATCH /ingest/sources/:id，全部参数入 config（pages 为数组）；敏感项 appSecret / verifyToken / pages[].pageAccessToken
// 保存后不回显，留空即保持库中原值（后端按 pages[].id 匹配回填）。
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Input, InputNumber, Modal, Select, Space, Switch, Typography, message } from 'antd';
import { apiPatch } from '../../api.js';

interface PageRow {
  key: number;
  /** 主页 ID（Page ID）：稳定标识，后端按 id 匹配回填留空的 pageAccessToken。 */
  id: string;
  name: string;
  /** 敏感：留空=不改（沿用库中原值）。 */
  pageAccessToken: string;
  /** 仅用于占位提示，不提交。 */
  hasSecret: boolean;
  enabled: boolean;
}

const SUBSCRIBE_FIELDS = ['messages', 'messaging_postbacks', 'message_reads', 'message_deliveries', 'messaging_referrals'];
const SUBSCRIBE_LABELS: Record<string, string> = {
  messages: '新消息（messages）',
  messaging_postbacks: '按钮回执（messaging_postbacks）',
  message_reads: '已读回执（message_reads）',
  message_deliveries: '送达回执（message_deliveries）',
  messaging_referrals: '来源引流（messaging_referrals）',
};
const DEFAULT_GRAPH_VERSION = 'v21.0';
const DEFAULT_GRAPH_BASE = 'https://graph.facebook.com';
const WEBHOOK_PATH = '/api/ingest/webhook/facebook';

export interface FacebookConfigModalProps {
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

export function FacebookConfigModal({ open, source, onClose, onDone }: FacebookConfigModalProps): ReactElement {
  // 基础
  const [label, setLabel] = useState('');
  const [enabled, setEnabled] = useState(true);
  // Meta 应用（共用）
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [graphVersion, setGraphVersion] = useState(DEFAULT_GRAPH_VERSION);
  const [graphBaseUrl, setGraphBaseUrl] = useState(DEFAULT_GRAPH_BASE);
  // Webhook 被动接收
  const [webhookEnabled, setWebhookEnabled] = useState(true);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [subscribeFields, setSubscribeFields] = useState<string[]>(['messages']);
  const [verifySignature, setVerifySignature] = useState(true);
  const [skipEcho, setSkipEcho] = useState(true);
  // Graph API 主动拉取
  const [pollEnabled, setPollEnabled] = useState(false);
  const [intervalMin, setIntervalMin] = useState<number | undefined>(undefined);
  const [pageSize, setPageSize] = useState<number | undefined>(undefined);
  const [sinceCursor, setSinceCursor] = useState('');
  const [timeoutSec, setTimeoutSec] = useState<number | undefined>(undefined);
  // 主页列表
  const [pages, setPages] = useState<PageRow[]>([]);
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
      graphVersion?: string;
      graphBaseUrl?: string;
      webhookEnabled?: boolean;
      webhookCallbackUrl?: string;
      subscribeFields?: string[];
      verifySignature?: boolean;
      skipEcho?: boolean;
      pollEnabled?: boolean;
      pullIntervalMin?: number;
      pageSize?: number;
      sinceCursor?: string;
      timeoutSec?: number;
      pages?: Record<string, unknown>[];
    };
    const flags = ((source?.secretFlags ?? {}) as Record<string, boolean[]>).pages ?? [];
    const rows = Array.isArray(cfg.pages) ? cfg.pages : [];
    keySeq.current = 0;
    setLabel(String(source?.label ?? ''));
    setEnabled(source?.enabled !== false);
    setAppId(String(cfg.appId ?? ''));
    setAppSecret('');
    setGraphVersion(String(cfg.graphVersion ?? DEFAULT_GRAPH_VERSION));
    setGraphBaseUrl(String(cfg.graphBaseUrl ?? DEFAULT_GRAPH_BASE));
    setWebhookEnabled(cfg.webhookEnabled !== false);
    setCallbackUrl(String(cfg.webhookCallbackUrl ?? currentCallbackUrl()));
    setVerifyToken('');
    setSubscribeFields(Array.isArray(cfg.subscribeFields) && cfg.subscribeFields.length > 0 ? cfg.subscribeFields : ['messages']);
    setVerifySignature(cfg.verifySignature !== false);
    setSkipEcho(cfg.skipEcho !== false);
    setPollEnabled(cfg.pollEnabled === true);
    setIntervalMin(typeof cfg.pullIntervalMin === 'number' ? cfg.pullIntervalMin : undefined);
    setPageSize(typeof cfg.pageSize === 'number' ? cfg.pageSize : undefined);
    setSinceCursor(String(cfg.sinceCursor ?? ''));
    setTimeoutSec(typeof cfg.timeoutSec === 'number' ? cfg.timeoutSec : undefined);
    setPages(
      rows.map((p, i) => ({
        key: newKey(keySeq),
        id: String(p.id ?? ''),
        name: String(p.name ?? ''),
        pageAccessToken: '',
        hasSecret: flags[i] === true,
        enabled: p.enabled !== false,
      })),
    );
    setSecretsSet(Array.isArray(source?.secretsSet) ? (source?.secretsSet as string[]) : []);
    setBusy(false);
    setError(null);
  }, [open, source]);

  const patch = (key: number, patchObj: Partial<PageRow>): void =>
    setPages((prev) => prev.map((r) => (r.key === key ? { ...r, ...patchObj } : r)));

  const addPage = (): void =>
    setPages((prev) => [...prev, { key: newKey(keySeq), id: '', name: '', pageAccessToken: '', hasSecret: false, enabled: true }]);

  const removePage = (key: number): void => setPages((prev) => prev.filter((r) => r.key !== key));

  const handleSave = async (): Promise<void> => {
    if (!label.trim()) {
      setError('请填写数据源名称');
      return;
    }
    if (pages.length === 0) {
      setError('请至少添加一个 Facebook 主页');
      return;
    }
    if (pages.some((p) => !p.id.trim())) {
      setError('每个主页都需填写主页 ID（Page ID）');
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
    if (pollEnabled && (intervalMin == null || intervalMin <= 0)) {
      setError('启用 Graph API 自动采集需设置自动采集间隔时长（分）');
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
          graphVersion,
          graphBaseUrl,
          webhookEnabled,
          webhookCallbackUrl: callbackUrl,
          verifyToken, // 空串→后端保留原值（留空不改）
          subscribeFields,
          verifySignature,
          skipEcho,
          pollEnabled,
          pullIntervalMin: intervalMin,
          pageSize,
          sinceCursor,
          timeoutSec,
          pages: pages.map((p) => ({
            id: p.id,
            name: p.name,
            pageAccessToken: p.pageAccessToken, // 空串→后端按 id 回填原值（留空不改）
            enabled: p.enabled,
          })),
        },
      });
      message.success(`已保存 Facebook 私信配置（${pages.length} 个主页）`);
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

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={`修改配置 · ${label || 'Facebook 主页私信'}`}
      width={820}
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
        双配口径：Webhook 为主（Meta 主动推送到回调地址，实时入库，不参与定时采集）；Graph API 仅在「自动采集间隔」与「手动拉取」时生效，用于补漏与回溯。
        App Secret / Verify Token / Page Access Token 为敏感项，保存后不回显，留空即沿用原值。
      </Typography.Paragraph>

      {/* 基础 */}
      <Card size="small" title="基础" style={{ marginBottom: 12 }}>
        <div style={grid2}>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              数据源名称 *
            </Typography.Text>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="如 Facebook 主页私信" />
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

      {/* Meta 应用 */}
      <Card size="small" title="Meta 应用（Webhook 与 Graph API 共用）" style={{ marginBottom: 12 }}>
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
              Graph API 版本
            </Typography.Text>
            <Input value={graphVersion} onChange={(e) => setGraphVersion(e.target.value)} placeholder={DEFAULT_GRAPH_VERSION} />
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              Graph API 基础地址
            </Typography.Text>
            <Input value={graphBaseUrl} onChange={(e) => setGraphBaseUrl(e.target.value)} placeholder={DEFAULT_GRAPH_BASE} />
          </div>
        </div>
      </Card>

      {/* Webhook 被动接收 */}
      <Card
        size="small"
        title="Webhook 实时接收（被动推送 · 不参与定时采集）"
        style={{ marginBottom: 12 }}
        extra={<Switch checked={webhookEnabled} onChange={setWebhookEnabled} checkedChildren="已启用" unCheckedChildren="已停用" />}
      >
        <div style={{ ...grid2, marginBottom: 12 }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <Typography.Text type="secondary" style={labelStyle}>
              回调地址（Callback URL）*
            </Typography.Text>
            <Space.Compact style={{ width: '100%' }}>
              <Input
                value={callbackUrl}
                onChange={(e) => setCallbackUrl(e.target.value)}
                placeholder="https://your-domain/api/ingest/webhook/facebook"
              />
              <Button onClick={() => void navigator.clipboard?.writeText(callbackUrl)}>复制</Button>
              <Button onClick={() => setCallbackUrl(currentCallbackUrl())}>当前站点</Button>
            </Space.Compact>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              须为公网可访问的 HTTPS 地址，填入 Meta 应用后台「Messenger → 设置 → Webhooks」。
            </Typography.Text>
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
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              生成后请复制到 Meta 后台同一字段；保存后本系统不再回显。
            </Typography.Text>
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              订阅事件
            </Typography.Text>
            <Select
              mode="multiple"
              style={{ width: '100%' }}
              value={subscribeFields}
              onChange={(v) => setSubscribeFields(v as string[])}
              options={SUBSCRIBE_FIELDS.map((f) => ({ label: SUBSCRIBE_LABELS[f] ?? f, value: f }))}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              校验推送签名（X-Hub-Signature-256）
            </Typography.Text>
            <div>
              <Switch checked={verifySignature} onChange={setVerifySignature} />
              <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
                用 App Secret 验签，校验失败拒绝入库
              </Typography.Text>
            </div>
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              忽略主页自己发出的消息
            </Typography.Text>
            <div>
              <Switch checked={skipEcho} onChange={setSkipEcho} />
              <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
                过滤 is_echo（我方回复），只把客户来信当询盘
              </Typography.Text>
            </div>
          </div>
        </div>
      </Card>

      {/* Graph API 主动拉取 */}
      <Card
        size="small"
        title="Graph API 主动拉取（自动采集间隔与手动拉取时生效）"
        style={{ marginBottom: 12 }}
        extra={<Switch checked={pollEnabled} onChange={setPollEnabled} checkedChildren="已启用" unCheckedChildren="已停用" />}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
          拉取 /&#123;主页 ID&#125;/conversations 的历史与遗漏消息；需主页令牌具备 pages_messaging、pages_read_engagement 权限。
          与 Webhook 推送共用消息 ID 去重，补拉不会产生重复询盘。
        </Typography.Paragraph>
        <div style={grid3}>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              自动采集间隔时长（分）
            </Typography.Text>
            <InputNumber
              min={1}
              style={{ width: '100%' }}
              value={intervalMin}
              onChange={(v) => setIntervalMin(v ?? undefined)}
              placeholder="如 30"
            />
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

      {/* 主页列表 */}
      <Card size="small" title="主页列表（一个数据源可采集多个主页）">
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {pages.map((p, idx) => (
            <Card
              key={p.key}
              size="small"
              title={`主页 ${idx + 1}${p.name ? `：${p.name}` : ''}`}
              extra={
                <Button type="link" size="small" danger onClick={() => removePage(p.key)}>
                  删除
                </Button>
              }
            >
              <div style={grid2}>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    主页 ID（Page ID）*
                  </Typography.Text>
                  <Input size="small" value={p.id} onChange={(e) => patch(p.key, { id: e.target.value })} placeholder="如 102938475610293" />
                </div>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    主页名称（备注）
                  </Typography.Text>
                  <Input size="small" value={p.name} onChange={(e) => patch(p.key, { name: e.target.value })} placeholder="如 ICAP 官方主页" />
                </div>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    Page Access Token
                  </Typography.Text>
                  <Input.Password
                    size="small"
                    value={p.pageAccessToken}
                    onChange={(e) => patch(p.key, { pageAccessToken: e.target.value })}
                    placeholder={p.hasSecret ? '••••••  已配置则留空不改' : '主页长期访问令牌（Graph API 拉取用）'}
                  />
                </div>
                <div>
                  <Typography.Text type="secondary" style={labelStyle}>
                    启用
                  </Typography.Text>
                  <div>
                    <Switch size="small" checked={p.enabled} onChange={(v) => patch(p.key, { enabled: v })} />
                  </div>
                </div>
              </div>
            </Card>
          ))}
          <Button type="dashed" block onClick={addPage}>
            + 添加主页
          </Button>
        </Space>
      </Card>

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} onClose={() => setError(null)} closable /> : null}
    </Modal>
  );
}

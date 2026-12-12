// LinkedIn 站内沟通配置弹窗（linkedin 渠道「修改配置」）：
// LinkedIn 官方没有通用私信 API（Messages API 仅限已审批合作伙伴），故弹框内按「采集方式」四选一：
//   email_forward  消息通知邮件转发（推荐）：登记型 —— 本行不自己连 IMAP，只登记通知邮箱与识别条件，
//                  实际由企业邮箱源统一拉取，入库前命中邮件改归 linkedin（避免同一邮箱被两源重复入库）
//   lead_sync      官方 Lead Sync：Lead Gen Forms 线索，leadNotifications Webhook 被动推送 + leadFormResponses REST 主动拉取
//   third_party    第三方消息 API：非官方供应商（如 Unipile / ConnectSafely）读取站内私信
//   playwright     浏览器自动化（现状）：有风控/封号与用户协议风险，仅作过渡
// 提交走 PATCH /ingest/sources/:id，全部参数入 config；接入方式列（access_mode）随采集方式联动。
// 敏感项 clientSecret / apiKey / owners[].accessToken / owners[].refreshToken / mailboxes[].password / accounts[].accessToken
// 保存后不回显，留空即保持库中原值（后端按 owners[].id / mailboxes[].account / accounts[].id 匹配回填）。
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Input, InputNumber, Modal, Select, Space, Switch, Typography, message } from 'antd';
import { apiPatch } from '../../api.js';

type Mode = 'email_forward' | 'lead_sync' | 'third_party' | 'playwright';

interface OwnerRow {
  key: number;
  /** 主体 URN（urn:li:sponsoredAccount:xxx / urn:li:organization:xxx）：稳定标识，后端按 id 匹配回填留空令牌。 */
  id: string;
  name: string;
  /** 敏感：留空=不改。 */
  accessToken: string;
  /** 敏感：留空=不改。 */
  refreshToken: string;
  /** 仅用于占位提示，不提交。 */
  hasSecret: boolean;
  tokenExpireAt: string;
  enabled: boolean;
}

interface MailboxRow {
  key: number;
  label: string;
  /** 邮箱账号：稳定标识，后端按 account 匹配回填留空密码。 */
  account: string;
  /** 敏感：留空=不改。 */
  password: string;
  hasSecret: boolean;
  imapHost: string;
  imapPort?: number;
  enabled: boolean;
}

interface TpAccountRow {
  key: number;
  /** 第三方账号 ID：稳定标识，后端按 id 匹配回填留空令牌。 */
  id: string;
  name: string;
  /** 敏感：留空=不改（部分供应商只需顶层 API Key）。 */
  accessToken: string;
  hasSecret: boolean;
  enabled: boolean;
}

const MODES: Mode[] = ['email_forward', 'lead_sync', 'third_party', 'playwright'];
const MODE_LABELS: Record<Mode, string> = {
  email_forward: '消息通知邮件转发（IMAP 采集 · 推荐，无需 LinkedIn 审批）',
  lead_sync: '官方 Lead Sync（Lead Gen Forms 线索 · Webhook 推送 + REST 补拉）',
  third_party: '第三方消息 API（非官方供应商）',
  playwright: '浏览器自动化（现状 · 有风控与合规风险）',
};
const MODE_HINTS: Record<Mode, string> = {
  email_forward:
    'LinkedIn 会把新消息 / InMail 的通知邮件发到账号绑定邮箱。本方式下本数据源不自己连邮箱（同一邮箱被两个源各拉一次会重复入库），只登记「通知邮箱 + 识别条件」：实际由企业邮箱源统一 IMAP 拉取，入库前命中条件的邮件自动改归 linkedin 渠道。无需任何 LinkedIn API 审批，是当前最现实的私信落地路径。',
  lead_sync:
    '采集的是 Lead Gen Forms 提交的线索，不是站内私信。需 Marketing API 审批 + Lead Sync program 申请；Webhook 被动推送为主（不参与定时采集），REST 拉取仅在「自动采集间隔」与「手动拉取」时生效。',
  third_party: '通过第三方供应商的非官方消息 API 读取站内私信；需供应商账号与 API Key，稳定性与合规性由供应商承担。',
  playwright: '用浏览器自动化登录账号抓取站内消息；可能触发风控/封号，且与 LinkedIn 用户协议冲突，建议仅作过渡方案。',
};
/** 采集方式 → collection_source.access_mode（列表「接入方式」列随方式联动）。 */
const MODE_ACCESS_MODE: Record<Mode, 'imap' | 'webhook' | 'api' | 'playwright'> = {
  email_forward: 'imap',
  lead_sync: 'webhook',
  third_party: 'api',
  playwright: 'playwright',
};
const ACCESS_MODE_LABELS: Record<string, string> = {
  imap: 'imap（邮件拉取）',
  webhook: 'webhook（被动推送）',
  api: 'api（主动拉取）',
  playwright: 'playwright（浏览器自动化）',
};

const LEAD_TYPES = ['SPONSORED', 'EVENT', 'COMPANY', 'ORGANIZATION_PRODUCT'];
const LEAD_TYPE_LABELS: Record<string, string> = {
  SPONSORED: '广告线索（SPONSORED）',
  EVENT: '活动线索（EVENT）',
  COMPANY: '公司页线索（COMPANY）',
  ORGANIZATION_PRODUCT: '产品页线索（ORGANIZATION_PRODUCT）',
};
const SCOPE_SUGGESTIONS = [
  { value: 'r_ads', label: 'r_ads（读取广告账号）' },
  { value: 'rw_ads', label: 'rw_ads（读写广告账号）' },
  { value: 'r_marketing_leadgen_automation', label: 'r_marketing_leadgen_automation（读取线索自动化）' },
];
const PROVIDERS = ['unipile', 'connectsafely', 'other'];
const PROVIDER_LABELS: Record<string, string> = {
  unipile: 'Unipile',
  connectsafely: 'ConnectSafely',
  other: '其他供应商',
};

const DEFAULT_API_BASE = 'https://api.linkedin.com/rest';
const DEFAULT_API_VERSION = '202604';
const DEFAULT_RESTLI = '2.0.0';
const WEBHOOK_PATH = '/api/ingest/webhook/linkedin';

export interface LinkedinConfigModalProps {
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

const asStr = (v: unknown, d = ''): string => (v === undefined || v === null ? d : String(v));
const asNum = (v: unknown): number | undefined => {
  if (typeof v === 'number' && !Number.isNaN(v)) return v;
  if (v != null && v !== '' && !Number.isNaN(Number(v))) return Number(v);
  return undefined;
};
const asBool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const asStrArr = (v: unknown, d: string[] = []): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : d);
const asObjArr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? (v.filter((x) => !!x && typeof x === 'object') as Record<string, unknown>[]) : [];

function currentCallbackUrl(): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}${WEBHOOK_PATH}`;
}

export function LinkedinConfigModal({ open, source, onClose, onDone }: LinkedinConfigModalProps): ReactElement {
  // 基础
  const [label, setLabel] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [mode, setMode] = useState<Mode>('email_forward');
  // 通用采集参数
  const [pollEnabled, setPollEnabled] = useState(false);
  const [intervalMin, setIntervalMin] = useState<number | undefined>(undefined);
  const [pageSize, setPageSize] = useState<number | undefined>(undefined);
  const [sinceCursor, setSinceCursor] = useState('');
  const [timeoutSec, setTimeoutSec] = useState<number | undefined>(undefined);
  // lead_sync：OAuth 应用 + REST
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectUri, setRedirectUri] = useState('');
  const [scopes, setScopes] = useState<string[]>([]);
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_BASE);
  const [apiVersion, setApiVersion] = useState(DEFAULT_API_VERSION);
  const [restliVersion, setRestliVersion] = useState(DEFAULT_RESTLI);
  const [owners, setOwners] = useState<OwnerRow[]>([]);
  const [leadTypes, setLeadTypes] = useState<string[]>(['SPONSORED']);
  const [webhookEnabled, setWebhookEnabled] = useState(true);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [verifyChallenge, setVerifyChallenge] = useState(true);
  const [verifySignature, setVerifySignature] = useState(true);
  // email_forward：通知邮件
  const [mailboxes, setMailboxes] = useState<MailboxRow[]>([]);
  const [fromContains, setFromContains] = useState('linkedin.com');
  const [subjectKeywords, setSubjectKeywords] = useState<string[]>([]);
  const [bodyContains, setBodyContains] = useState('');
  const [markRead, setMarkRead] = useState(false);
  // third_party
  const [provider, setProvider] = useState('unipile');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [tpAccounts, setTpAccounts] = useState<TpAccountRow[]>([]);
  // playwright
  const [profileUrl, setProfileUrl] = useState('');
  const [userDataDir, setUserDataDir] = useState('');
  const [headless, setHeadless] = useState(true);
  const [maxMessages, setMaxMessages] = useState<number | undefined>(undefined);

  const [secretsSet, setSecretsSet] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keySeq = useRef(0);

  const sourceId = Number(source?.id ?? 0);

  // 每次打开按当前行数据初始化（config 内的敏感键已被后端剥除）。
  useEffect(() => {
    if (!open) return;
    const cfg = (source?.config ?? {}) as Record<string, unknown>;
    const flags = (source?.secretFlags ?? {}) as Record<string, boolean[]>;
    keySeq.current = 0;
    setLabel(asStr(source?.label));
    setEnabled(source?.enabled !== false);
    const m = asStr(cfg.mode);
    setMode((MODES.includes(m as Mode) ? (m as Mode) : 'email_forward') as Mode);

    setPollEnabled(asBool(cfg.pollEnabled, false));
    setIntervalMin(asNum(cfg.pullIntervalMin));
    setPageSize(asNum(cfg.pageSize));
    setSinceCursor(asStr(cfg.sinceCursor));
    setTimeoutSec(asNum(cfg.timeoutSec));

    setClientId(asStr(cfg.clientId));
    setClientSecret('');
    setRedirectUri(asStr(cfg.redirectUri));
    setScopes(asStrArr(cfg.scopes));
    setApiBaseUrl(asStr(cfg.apiBaseUrl, DEFAULT_API_BASE));
    setApiVersion(asStr(cfg.apiVersion, DEFAULT_API_VERSION));
    setRestliVersion(asStr(cfg.restliVersion, DEFAULT_RESTLI));
    setLeadTypes(asStrArr(cfg.leadTypes, ['SPONSORED']));
    setWebhookEnabled(asBool(cfg.webhookEnabled, true));
    setCallbackUrl(asStr(cfg.webhookCallbackUrl, currentCallbackUrl()));
    setVerifyChallenge(asBool(cfg.verifyChallenge, true));
    setVerifySignature(asBool(cfg.verifySignature, true));
    const ownerFlags = flags.owners ?? [];
    setOwners(
      asObjArr(cfg.owners).map((o, i) => ({
        key: newKey(keySeq),
        id: asStr(o.id),
        name: asStr(o.name),
        accessToken: '',
        refreshToken: '',
        hasSecret: ownerFlags[i] === true,
        tokenExpireAt: asStr(o.tokenExpireAt),
        enabled: o.enabled !== false,
      })),
    );

    setFromContains(asStr(cfg.fromContains, 'linkedin.com'));
    setSubjectKeywords(asStrArr(cfg.subjectKeywords));
    setBodyContains(asStr(cfg.bodyContains));
    setMarkRead(asBool(cfg.markRead, false));
    const mbFlags = flags.mailboxes ?? [];
    setMailboxes(
      asObjArr(cfg.mailboxes).map((mb, i) => ({
        key: newKey(keySeq),
        label: asStr(mb.label),
        account: asStr(mb.account),
        password: '',
        hasSecret: mbFlags[i] === true,
        imapHost: asStr(mb.imapHost),
        imapPort: asNum(mb.imapPort),
        enabled: mb.enabled !== false,
      })),
    );

    setProvider(asStr(cfg.provider, 'unipile'));
    setBaseUrl(asStr(cfg.baseUrl));
    setApiKey('');
    const tpFlags = flags.accounts ?? [];
    setTpAccounts(
      asObjArr(cfg.accounts).map((a, i) => ({
        key: newKey(keySeq),
        id: asStr(a.id),
        name: asStr(a.name),
        accessToken: '',
        hasSecret: tpFlags[i] === true,
        enabled: a.enabled !== false,
      })),
    );

    setProfileUrl(asStr(cfg.profileUrl));
    setUserDataDir(asStr(cfg.userDataDir));
    setHeadless(asBool(cfg.headless, true));
    setMaxMessages(asNum(cfg.maxMessages));

    setSecretsSet(Array.isArray(source?.secretsSet) ? (source?.secretsSet as string[]) : []);
    setBusy(false);
    setError(null);
  }, [open, source]);

  const patchOwner = (key: number, p: Partial<OwnerRow>): void => setOwners((prev) => prev.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const patchMailbox = (key: number, p: Partial<MailboxRow>): void => setMailboxes((prev) => prev.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const patchTp = (key: number, p: Partial<TpAccountRow>): void => setTpAccounts((prev) => prev.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const handleSave = async (): Promise<void> => {
    if (!label.trim()) {
      setError('请填写数据源名称');
      return;
    }
    if (mode === 'lead_sync') {
      if (!clientId.trim()) {
        setError('官方 Lead Sync 方式需填写 Client ID');
        return;
      }
      if (owners.length === 0) {
        setError('请至少添加一个线索主体（广告账号或公司主页 URN）');
        return;
      }
      if (owners.some((o) => !o.id.trim())) {
        setError('每个主体都需填写 URN（如 urn:li:sponsoredAccount:520866471）');
        return;
      }
      if (webhookEnabled && !callbackUrl.trim()) {
        setError('启用 Webhook 接收需填写回调地址（仅支持公网可访问的 HTTPS 地址）');
        return;
      }
      if (webhookEnabled && !callbackUrl.trim().startsWith('https://')) {
        setError('LinkedIn 仅支持 HTTPS 回调地址，请改为 https:// 开头');
        return;
      }
    }
    if (mode === 'email_forward') {
      if (mailboxes.length === 0) {
        setError('请至少登记一个接收 LinkedIn 通知邮件的邮箱（与「企业邮箱」数据源里的账号一致）');
        return;
      }
      if (mailboxes.some((mb) => !mb.account.trim())) {
        setError('每个邮箱都需填写邮箱账号');
        return;
      }
      if (!fromContains.trim()) {
        setError('请填写发件人过滤条件（如 linkedin.com），否则会把整个邮箱都归为 LinkedIn');
        return;
      }
    }
    if (mode === 'third_party') {
      if (!baseUrl.trim()) {
        setError('请填写第三方服务的基础地址');
        return;
      }
      if (!apiKey.trim() && !secretsSet.includes('apiKey')) {
        setError('请填写第三方服务的 API Key');
        return;
      }
      if (tpAccounts.length === 0) {
        setError('请至少添加一个要采集的 LinkedIn 账号');
        return;
      }
      if (tpAccounts.some((a) => !a.id.trim())) {
        setError('每个账号都需填写第三方侧的账号 ID');
        return;
      }
    }
    if (mode === 'playwright' && !profileUrl.trim()) {
      setError('请填写要采集的 LinkedIn 主页 / 公司页地址');
      return;
    }
    if (pollEnabled && (intervalMin == null || intervalMin <= 0)) {
      setError('启用自动采集需设置自动采集间隔时长（分）');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const config: Record<string, unknown> = {
        mode,
        pollEnabled,
        pullIntervalMin: intervalMin,
        pageSize,
        sinceCursor,
        timeoutSec,
      };
      if (mode === 'lead_sync') {
        Object.assign(config, {
          clientId,
          clientSecret, // 空串→后端保留原值（留空不改）
          redirectUri,
          scopes,
          apiBaseUrl,
          apiVersion,
          restliVersion,
          leadTypes,
          webhookEnabled,
          webhookCallbackUrl: callbackUrl,
          verifyChallenge,
          verifySignature,
          owners: owners.map((o) => ({
            id: o.id,
            name: o.name,
            accessToken: o.accessToken, // 空串→后端按 id 回填原值（留空不改）
            refreshToken: o.refreshToken,
            tokenExpireAt: o.tokenExpireAt,
            enabled: o.enabled,
          })),
        });
      } else if (mode === 'email_forward') {
        Object.assign(config, {
          fromContains,
          subjectKeywords,
          bodyContains,
          markRead,
          mailboxes: mailboxes.map((mb) => ({
            label: mb.label,
            account: mb.account,
            password: mb.password, // 空串→后端按 account 回填原值（留空不改）
            imapHost: mb.imapHost,
            imapPort: mb.imapPort,
            enabled: mb.enabled,
          })),
        });
      } else if (mode === 'third_party') {
        Object.assign(config, {
          provider,
          baseUrl,
          apiKey, // 空串→后端保留原值（留空不改）
          accounts: tpAccounts.map((a) => ({
            id: a.id,
            name: a.name,
            accessToken: a.accessToken, // 空串→后端按 id 回填原值（留空不改）
            enabled: a.enabled,
          })),
        });
      } else {
        Object.assign(config, { profileUrl, userDataDir, headless, maxMessages });
      }
      await apiPatch(`/ingest/sources/${sourceId}`, {
        label: label.trim(),
        enabled,
        accessMode: MODE_ACCESS_MODE[mode],
        config,
      });
      message.success(`已保存 LinkedIn 配置（${MODE_LABELS[mode].split('（')[0]}）`);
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
      title={`修改配置 · ${label || 'LinkedIn 站内沟通'}`}
      width={860}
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
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 12 }}
        message="LinkedIn 官方没有通用的站内私信 API"
        description="Messages API 仅对已审批合作伙伴开放，且要求成员具体动作与 opt-in、禁止自动/定时发送。因此本渠道按「采集方式」四选一配置；切换方式不会清除其他方式已保存的参数。"
      />

      {/* 基础 */}
      <Card size="small" title="基础" style={{ marginBottom: 12 }}>
        <div style={grid2}>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              数据源名称 *
            </Typography.Text>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="如 LinkedIn 站内沟通" />
          </div>
          <div>
            <Typography.Text type="secondary" style={labelStyle}>
              启用
            </Typography.Text>
            <div>
              <Switch checked={enabled} onChange={setEnabled} />
            </div>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <Typography.Text type="secondary" style={labelStyle}>
              采集方式 *
            </Typography.Text>
            <Select
              style={{ width: '100%' }}
              value={mode}
              onChange={(v) => setMode(v as Mode)}
              options={MODES.map((m) => ({ label: MODE_LABELS[m], value: m }))}
            />
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>{MODE_HINTS[mode]}</Typography.Text>
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                保存后列表「接入方式」列将联动为：{ACCESS_MODE_LABELS[MODE_ACCESS_MODE[mode]]}
              </Typography.Text>
            </div>
          </div>
        </div>
      </Card>

      {/* 方式一：消息通知邮件转发 */}
      {mode === 'email_forward' ? (
        <>
          <Card size="small" title="通知邮件识别条件（命中即改归 linkedin，由企业邮箱源入库前应用）" style={{ marginBottom: 12 }}>
            <div style={grid2}>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  发件人包含 *
                </Typography.Text>
                <Input value={fromContains} onChange={(e) => setFromContains(e.target.value)} placeholder="linkedin.com" />
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  只把发件人地址包含该串的邮件归为 LinkedIn，避免把整个邮箱都当 LinkedIn 私信。
                </Typography.Text>
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  主题关键字（可多填，回车添加）
                </Typography.Text>
                <Select
                  mode="tags"
                  style={{ width: '100%' }}
                  value={subjectKeywords}
                  onChange={(v) => setSubjectKeywords(v as string[])}
                  placeholder="如 sent you a message / new message"
                />
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  留空=不按主题过滤；建议按 LinkedIn 通知邮件的实际标题填写。
                </Typography.Text>
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  正文包含
                </Typography.Text>
                <Input value={bodyContains} onChange={(e) => setBodyContains(e.target.value)} placeholder="可留空，如 linkedin.com/messages" />
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  采集后标记为已读
                </Typography.Text>
                <div>
                  <Switch checked={markRead} onChange={setMarkRead} />
                  <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
                    实际生效以「企业邮箱」数据源的拉取后标记已读为准
                  </Typography.Text>
                </div>
              </div>
            </div>
          </Card>

          <Card size="small" title="接收 LinkedIn 通知邮件的邮箱（登记用，可多个；拉取由企业邮箱源统一执行）" style={{ marginBottom: 12 }}>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
              这里的邮箱账号需与「企业邮箱」数据源里已配置的账号一致，系统按它精确限定哪些邮箱收到的邮件参与归类；IMAP 服务器与密码无需在此维护（留空即可）。
            </Typography.Paragraph>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {mailboxes.map((mb, idx) => (
                <Card
                  key={mb.key}
                  size="small"
                  title={`邮箱 ${idx + 1}${mb.label ? `：${mb.label}` : ''}`}
                  extra={
                    <Button type="link" size="small" danger onClick={() => setMailboxes((prev) => prev.filter((r) => r.key !== mb.key))}>
                      删除
                    </Button>
                  }
                >
                  <div style={grid2}>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        备注名
                      </Typography.Text>
                      <Input size="small" value={mb.label} onChange={(e) => patchMailbox(mb.key, { label: e.target.value })} placeholder="如 销售 LinkedIn 账号" />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        邮箱账号 *
                      </Typography.Text>
                      <Input size="small" value={mb.account} onChange={(e) => patchMailbox(mb.key, { account: e.target.value })} placeholder="sales@icap.demo" />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        密码 / 授权码（无需在此维护）
                      </Typography.Text>
                      <Input.Password
                        size="small"
                        value={mb.password}
                        onChange={(e) => patchMailbox(mb.key, { password: e.target.value })}
                        placeholder={mb.hasSecret ? '••••••  已配置则留空不改' : '凭据统一在「企业邮箱」数据源配置'}
                      />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        IMAP 收信服务器（可留空）
                      </Typography.Text>
                      <Input size="small" value={mb.imapHost} onChange={(e) => patchMailbox(mb.key, { imapHost: e.target.value })} placeholder="实际连接以企业邮箱源为准" />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        IMAP 端口
                      </Typography.Text>
                      <InputNumber
                        size="small"
                        min={1}
                        max={65535}
                        style={{ width: '100%' }}
                        value={mb.imapPort}
                        onChange={(v) => patchMailbox(mb.key, { imapPort: v ?? undefined })}
                        placeholder="993"
                      />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        启用
                      </Typography.Text>
                      <div>
                        <Switch size="small" checked={mb.enabled} onChange={(v) => patchMailbox(mb.key, { enabled: v })} />
                      </div>
                    </div>
                  </div>
                </Card>
              ))}
              <Button
                type="dashed"
                block
                onClick={() =>
                  setMailboxes((prev) => [
                    ...prev,
                    { key: newKey(keySeq), label: '', account: '', password: '', hasSecret: false, imapHost: '', imapPort: 993, enabled: true },
                  ])
                }
              >
                + 登记通知邮箱
              </Button>
            </Space>
          </Card>
        </>
      ) : null}

      {/* 方式二：官方 Lead Sync */}
      {mode === 'lead_sync' ? (
        <>
          <Card size="small" title="LinkedIn 应用（OAuth 2.0）" style={{ marginBottom: 12 }}>
            <div style={grid2}>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  Client ID *
                </Typography.Text>
                <Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="LinkedIn 应用 Client ID" />
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  Client Secret
                </Typography.Text>
                <Input.Password
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  placeholder={secretsSet.includes('clientSecret') ? '••••••  已配置则留空不改' : '用于 Webhook 校验与签名验签'}
                />
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  回调地址（OAuth Redirect URI）
                </Typography.Text>
                <Input value={redirectUri} onChange={(e) => setRedirectUri(e.target.value)} placeholder="https://your-domain/api/linkedin/callback" />
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  权限范围（Scopes，可多填，回车添加）
                </Typography.Text>
                <Select
                  mode="tags"
                  style={{ width: '100%' }}
                  value={scopes}
                  onChange={(v) => setScopes(v as string[])}
                  options={SCOPE_SUGGESTIONS}
                  placeholder="如 r_ads, r_marketing_leadgen_automation"
                />
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  REST API 基础地址
                </Typography.Text>
                <Input value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder={DEFAULT_API_BASE} />
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  LinkedIn-Version（YYYYMM）
                </Typography.Text>
                <Input value={apiVersion} onChange={(e) => setApiVersion(e.target.value)} placeholder={DEFAULT_API_VERSION} />
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  以官方 Marketing API 版本为准；202511 版本将于 2026-11-16 下线。
                </Typography.Text>
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  X-Restli-Protocol-Version
                </Typography.Text>
                <Input value={restliVersion} onChange={(e) => setRestliVersion(e.target.value)} placeholder={DEFAULT_RESTLI} />
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  线索类型（leadType）
                </Typography.Text>
                <Select
                  mode="multiple"
                  style={{ width: '100%' }}
                  value={leadTypes}
                  onChange={(v) => setLeadTypes(v as string[])}
                  options={LEAD_TYPES.map((t) => ({ label: LEAD_TYPE_LABELS[t] ?? t, value: t }))}
                />
              </div>
            </div>
          </Card>

          <Card
            size="small"
            title="Webhook 实时接收（leadNotifications 被动推送 · 不参与定时采集）"
            style={{ marginBottom: 12 }}
            extra={<Switch checked={webhookEnabled} onChange={setWebhookEnabled} checkedChildren="已启用" unCheckedChildren="已停用" />}
          >
            <div style={grid2}>
              <div style={{ gridColumn: '1 / -1' }}>
                <Typography.Text type="secondary" style={labelStyle}>
                  回调地址（Webhook URL）*
                </Typography.Text>
                <Space.Compact style={{ width: '100%' }}>
                  <Input value={callbackUrl} onChange={(e) => setCallbackUrl(e.target.value)} placeholder="https://your-domain/api/ingest/webhook/linkedin" />
                  <Button onClick={() => void navigator.clipboard?.writeText(callbackUrl)}>复制</Button>
                  <Button onClick={() => setCallbackUrl(currentCallbackUrl())}>当前站点</Button>
                </Space.Compact>
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  仅支持 HTTPS 且须公网可访问；订阅须通过 POST /rest/leadNotifications 创建（开发者后台 Webhooks 页不可创建 Lead Sync 订阅），每 owner+leadType 最多 1500 个订阅；2026-03-16 起只推送到已验证的回调地址。
                </Typography.Text>
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  应答端点校验（challengeCode）
                </Typography.Text>
                <div>
                  <Switch checked={verifyChallenge} onChange={setVerifyChallenge} />
                  <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
                    LinkedIn 以 GET ?challengeCode=xxx 校验归属，须在 3 秒内返回 challengeResponse = Hex(HMACSHA256(challengeCode, Client Secret))
                  </Typography.Text>
                </div>
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  校验推送签名（X-LI-Signature）
                </Typography.Text>
                <div>
                  <Switch checked={verifySignature} onChange={setVerifySignature} />
                  <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
                    头值形如 hmacsha256=&lt;hex&gt;，用 Client Secret 对请求体签名比对，校验失败拒绝入库
                  </Typography.Text>
                </div>
              </div>
            </div>
          </Card>

          <Card size="small" title="线索主体列表（广告账号 / 公司主页，可多个）" style={{ marginBottom: 12 }}>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {owners.map((o, idx) => (
                <Card
                  key={o.key}
                  size="small"
                  title={`主体 ${idx + 1}${o.name ? `：${o.name}` : ''}`}
                  extra={
                    <Button type="link" size="small" danger onClick={() => setOwners((prev) => prev.filter((r) => r.key !== o.key))}>
                      删除
                    </Button>
                  }
                >
                  <div style={grid2}>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <Typography.Text type="secondary" style={labelStyle}>
                        主体 URN *
                      </Typography.Text>
                      <Input
                        size="small"
                        value={o.id}
                        onChange={(e) => patchOwner(o.key, { id: e.target.value })}
                        placeholder="urn:li:sponsoredAccount:520866471 或 urn:li:organization:5622087"
                      />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        备注名
                      </Typography.Text>
                      <Input size="small" value={o.name} onChange={(e) => patchOwner(o.key, { name: e.target.value })} placeholder="如 ICAP 广告账号" />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        令牌过期时间
                      </Typography.Text>
                      <Input size="small" value={o.tokenExpireAt} onChange={(e) => patchOwner(o.key, { tokenExpireAt: e.target.value })} placeholder="2027-01-15T00:00:00Z" />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        Access Token（成员级 OAuth 令牌）
                      </Typography.Text>
                      <Input.Password
                        size="small"
                        value={o.accessToken}
                        onChange={(e) => patchOwner(o.key, { accessToken: e.target.value })}
                        placeholder={o.hasSecret ? '••••••  已配置则留空不改' : '授权后获得的访问令牌'}
                      />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        Refresh Token
                      </Typography.Text>
                      <Input.Password
                        size="small"
                        value={o.refreshToken}
                        onChange={(e) => patchOwner(o.key, { refreshToken: e.target.value })}
                        placeholder={o.hasSecret ? '••••••  已配置则留空不改' : '用于到期前续期'}
                      />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        启用
                      </Typography.Text>
                      <div>
                        <Switch size="small" checked={o.enabled} onChange={(v) => patchOwner(o.key, { enabled: v })} />
                      </div>
                    </div>
                  </div>
                </Card>
              ))}
              <Button
                type="dashed"
                block
                onClick={() =>
                  setOwners((prev) => [
                    ...prev,
                    { key: newKey(keySeq), id: '', name: '', accessToken: '', refreshToken: '', hasSecret: false, tokenExpireAt: '', enabled: true },
                  ])
                }
              >
                + 添加主体
              </Button>
            </Space>
          </Card>
        </>
      ) : null}

      {/* 方式三：第三方消息 API */}
      {mode === 'third_party' ? (
        <>
          <Card size="small" title="第三方服务" style={{ marginBottom: 12 }}>
            <div style={grid2}>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  供应商
                </Typography.Text>
                <Select
                  style={{ width: '100%' }}
                  value={provider}
                  onChange={(v) => setProvider(String(v))}
                  options={PROVIDERS.map((p) => ({ label: PROVIDER_LABELS[p] ?? p, value: p }))}
                />
              </div>
              <div>
                <Typography.Text type="secondary" style={labelStyle}>
                  基础地址 *
                </Typography.Text>
                <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.unipile.com/api/v1" />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <Typography.Text type="secondary" style={labelStyle}>
                  API Key *
                </Typography.Text>
                <Input.Password
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={secretsSet.includes('apiKey') ? '••••••  已配置则留空不改' : '供应商账号级密钥'}
                />
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  第三方为非官方通道，稳定性、封号风险与合规责任由供应商承担；建议先小范围验证再全量启用。
                </Typography.Text>
              </div>
            </div>
          </Card>

          <Card size="small" title="要采集的 LinkedIn 账号（可多个）" style={{ marginBottom: 12 }}>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {tpAccounts.map((a, idx) => (
                <Card
                  key={a.key}
                  size="small"
                  title={`账号 ${idx + 1}${a.name ? `：${a.name}` : ''}`}
                  extra={
                    <Button type="link" size="small" danger onClick={() => setTpAccounts((prev) => prev.filter((r) => r.key !== a.key))}>
                      删除
                    </Button>
                  }
                >
                  <div style={grid2}>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        第三方账号 ID *
                      </Typography.Text>
                      <Input size="small" value={a.id} onChange={(e) => patchTp(a.key, { id: e.target.value })} placeholder="如 unipile account id" />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        备注名
                      </Typography.Text>
                      <Input size="small" value={a.name} onChange={(e) => patchTp(a.key, { name: e.target.value })} placeholder="如 ICAP 销售 A" />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        账号级令牌（可选）
                      </Typography.Text>
                      <Input.Password
                        size="small"
                        value={a.accessToken}
                        onChange={(e) => patchTp(a.key, { accessToken: e.target.value })}
                        placeholder={a.hasSecret ? '••••••  已配置则留空不改' : '多数供应商只需顶层 API Key，可留空'}
                      />
                    </div>
                    <div>
                      <Typography.Text type="secondary" style={labelStyle}>
                        启用
                      </Typography.Text>
                      <div>
                        <Switch size="small" checked={a.enabled} onChange={(v) => patchTp(a.key, { enabled: v })} />
                      </div>
                    </div>
                  </div>
                </Card>
              ))}
              <Button
                type="dashed"
                block
                onClick={() => setTpAccounts((prev) => [...prev, { key: newKey(keySeq), id: '', name: '', accessToken: '', hasSecret: false, enabled: true }])}
              >
                + 添加账号
              </Button>
            </Space>
          </Card>
        </>
      ) : null}

      {/* 方式四：浏览器自动化 */}
      {mode === 'playwright' ? (
        <Card size="small" title="浏览器自动化（现状）" style={{ marginBottom: 12 }}>
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 12 }}
            message="风险提示"
            description="自动化登录抓取可能触发 LinkedIn 风控/封号，且与 LinkedIn 用户协议冲突；建议仅作过渡，优先改用「消息通知邮件转发」。"
          />
          <div style={grid2}>
            <div style={{ gridColumn: '1 / -1' }}>
              <Typography.Text type="secondary" style={labelStyle}>
                主页 / 公司页地址 *
              </Typography.Text>
              <Input value={profileUrl} onChange={(e) => setProfileUrl(e.target.value)} placeholder="https://www.linkedin.com/company/icap-demo" />
            </div>
            <div>
              <Typography.Text type="secondary" style={labelStyle}>
                登录会话目录（userDataDir）
              </Typography.Text>
              <Input value={userDataDir} onChange={(e) => setUserDataDir(e.target.value)} placeholder="/data/linkedin-profile" />
            </div>
            <div>
              <Typography.Text type="secondary" style={labelStyle}>
                每次最多抓取条数
              </Typography.Text>
              <InputNumber min={1} style={{ width: '100%' }} value={maxMessages} onChange={(v) => setMaxMessages(v ?? undefined)} placeholder="如 50" />
            </div>
            <div>
              <Typography.Text type="secondary" style={labelStyle}>
                无头模式
              </Typography.Text>
              <div>
                <Switch checked={headless} onChange={setHeadless} />
              </div>
            </div>
          </div>
        </Card>
      ) : null}

      {/* 通用采集参数 */}
      <Card
        size="small"
        title="主动拉取参数（自动采集间隔与手动拉取时生效）"
        extra={<Switch checked={pollEnabled} onChange={setPollEnabled} checkedChildren="已启用" unCheckedChildren="已停用" />}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
          {mode === 'lead_sync'
            ? '拉取 leadFormResponses 补漏/回溯；与 Webhook 推送共用线索 ID 去重，不会产生重复询盘。'
            : mode === 'email_forward'
              ? '邮箱代收方式下本数据源不参与定时拉取（避免同一邮箱被两个源重复入库）；定时拉取由「企业邮箱」源执行，邮件 Message-ID 作外部键去重。'
              : mode === 'third_party'
                ? '按供应商接口定时拉取新消息；与外部消息 ID 去重。'
                : '定时执行自动化抓取；抓取频率过高会显著提高风控风险。'}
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

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} onClose={() => setError(null)} closable /> : null}
    </Modal>
  );
}

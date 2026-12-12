// 企业邮箱配置弹窗（M2/M8 email 渠道「修改配置」）：
// 邮箱一律按 IMAP + 密码/授权码 方式连接；可在弹窗内添加/删除多个邮箱账号，并统一设置自动采集间隔、每次拉取条数、收件文件夹、连接超时、拉取后是否标记已读。
// 提交走 PATCH /ingest/sources/:id，config.mailboxes 为数组；每项密码为敏感项：留空即保持库中原值不改（后端按 account 匹配回填）。
// 弹窗内另统一只读展示「邮箱代收渠道一览」（LinkedIn 等仅以通知邮件到达的渠道）：它们的可编辑入口在各自数据源行，本处只核对不归二处维护。
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Input, InputNumber, Modal, Space, Switch, Typography, message } from 'antd';
import { apiGet, apiPatch } from '../../api.js';
import { valueLabel } from './labels.js';

interface MailboxRow {
  key: number;
  label: string;
  account: string;
  password: string; // 敏感：留空=不改（沿用库中原值）
  hasSecret: boolean; // 仅用于占位提示，不提交
  imapHost: string;
  imapPort?: number;
  folder: string; // 收件文件夹，缺省 INBOX
  smtpHost: string;
  smtpPort?: number;
  enabled: boolean;
}

/** 邮箱代收渠道一览（只读派生）：数据来自各渠道数据源行，本弹窗不编辑。 */
interface ProxyRow {
  channel: string;
  label: string;
  /** 通知邮箱（登记型源 config.mailboxes[].account，多个以「、」拼接）。 */
  mailboxes: string;
  /** 采集方式：邮箱代收（由本源拉取）/ 自有通道。 */
  via: string;
  /** 识别条件摘要。 */
  conds: string;
  enabled: boolean;
  /** 是否邮箱代收登记型。 */
  forwarded: boolean;
}

export interface EmailConfigModalProps {
  open: boolean;
  /** 当前数据源行（含 id / label / config / secretFlags）。 */
  source: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

function newKey(seq: { current: number }): number {
  seq.current += 1;
  return seq.current;
}

export function EmailConfigModal({ open, source, onClose, onDone }: EmailConfigModalProps): ReactElement {
  const [rows, setRows] = useState<MailboxRow[]>([]);
  const [proxy, setProxy] = useState<ProxyRow[]>([]);
  const [proxyLoading, setProxyLoading] = useState(false);
  const [legacyRules, setLegacyRules] = useState(0);
  const [intervalMin, setIntervalMin] = useState<number | undefined>(undefined);
  const [pageSize, setPageSize] = useState<number | undefined>(undefined);
  const [timeoutSec, setTimeoutSec] = useState<number | undefined>(undefined);
  const [markRead, setMarkRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keySeq = useRef(0);

  const sourceId = Number(source?.id ?? 0);
  const sourceLabel = String(source?.label ?? '企业邮箱');

  // 每次打开按当前行数据初始化（config.mailboxes 已被后端剥除 password）。
  useEffect(() => {
    if (!open) return;
    const cfg = (source?.config ?? {}) as {
      mailboxes?: Record<string, unknown>[];
      channelRules?: Record<string, unknown>[];
      pullIntervalMin?: number;
      pageSize?: number;
      timeoutSec?: number;
      markRead?: boolean;
    };
    const flags = ((source?.secretFlags ?? {}) as Record<string, boolean[]>).mailboxes ?? [];
    const mbs = Array.isArray(cfg.mailboxes) ? cfg.mailboxes : [];
    keySeq.current = 0;
    setRows(
      mbs.map((m, i) => ({
        key: newKey(keySeq),
        label: String(m.label ?? ''),
        account: String(m.account ?? ''),
        password: '',
        hasSecret: flags[i] === true,
        imapHost: String(m.imapHost ?? ''),
        imapPort: m.imapPort != null ? Number(m.imapPort) : undefined,
        folder: String(m.folder ?? ''),
        smtpHost: String(m.smtpHost ?? ''),
        smtpPort: m.smtpPort != null ? Number(m.smtpPort) : undefined,
        enabled: m.enabled !== false,
      })),
    );
    setIntervalMin(typeof cfg.pullIntervalMin === 'number' ? cfg.pullIntervalMin : undefined);
    setPageSize(typeof cfg.pageSize === 'number' ? cfg.pageSize : undefined);
    setTimeoutSec(typeof cfg.timeoutSec === 'number' ? cfg.timeoutSec : undefined);
    setMarkRead(cfg.markRead === true);
    // 旧口径（企业邮箱源自身 config.channelRules）仅计数提示，保存时清空；识别条件统一迁到各渠道数据源行维护。
    setLegacyRules(Array.isArray(cfg.channelRules) ? cfg.channelRules.length : 0);
    void loadProxy();
    setBusy(false);
    setError(null);
  }, [open, source]);

  const patch = (key: number, patchObj: Partial<MailboxRow>): void =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patchObj } : r)));

  const addRow = (): void =>
    setRows((prev) => [
      ...prev,
      {
        key: newKey(keySeq),
        label: '',
        account: '',
        password: '',
        hasSecret: false,
        imapHost: '',
        imapPort: 993,
        folder: 'INBOX',
        smtpHost: '',
        smtpPort: 465,
        enabled: true,
      },
    ]);

  const removeRow = (key: number): void => setRows((prev) => prev.filter((r) => r.key !== key));

  /** 读取各渠道数据源，派生「邮箱代收渠道一览」（只读）。 */
  const loadProxy = async (): Promise<void> => {
    setProxyLoading(true);
    try {
      const list = await apiGet<Record<string, unknown>[]>('/ingest/sources');
      const out: ProxyRow[] = [];
      for (const s of list) {
        const ch = String(s.channel_type ?? '');
        if (!ch || ch === 'email') continue;
        const cfg = (s.config ?? {}) as Record<string, unknown>;
        const forwarded = cfg.mode === 'email_forward';
        const mbs = Array.isArray(cfg.mailboxes) ? (cfg.mailboxes as Record<string, unknown>[]) : [];
        const accounts = mbs
          .filter((mb) => mb && mb.enabled !== false)
          .map((mb) => String(mb.account ?? ''))
          .filter((a) => a !== '');
        const kws = Array.isArray(cfg.subjectKeywords) ? cfg.subjectKeywords.map((k) => String(k)).filter((k) => k !== '') : [];
        const cond: string[] = [];
        if (typeof cfg.fromContains === 'string' && cfg.fromContains.trim() !== '') cond.push(`发件人含 ${cfg.fromContains.trim()}`);
        if (kws.length > 0) cond.push(`主题含任一：${kws.join(' / ')}`);
        if (typeof cfg.bodyContains === 'string' && cfg.bodyContains.trim() !== '') cond.push(`正文含 ${cfg.bodyContains.trim()}`);
        out.push({
          channel: ch,
          label: String(s.label ?? ''),
          mailboxes: accounts.join('、'),
          via: forwarded ? '邮箱代收（由本邮箱源拉取）' : `自有通道（${String(s.access_mode ?? '—')}）`,
          conds: cond.join('；'),
          enabled: s.enabled !== false,
          forwarded,
        });
      }
      setProxy(out);
    } catch {
      // 一览仅展示用，拉取失败不阻断邮箱配置
      setProxy([]);
    } finally {
      setProxyLoading(false);
    }
  };

  const handleSave = async (): Promise<void> => {
    if (rows.length === 0) {
      setError('请至少添加一个邮箱账号');
      return;
    }
    if (rows.some((r) => !r.account.trim())) {
      setError('每个邮箱都需填写邮箱账号');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const mailboxes = rows.map((r) => ({
        label: r.label,
        account: r.account,
        password: r.password, // 空串→后端按 account 回填原值（留空不改）
        imapHost: r.imapHost,
        imapPort: r.imapPort,
        folder: r.folder,
        smtpHost: r.smtpHost,
        smtpPort: r.smtpPort,
        enabled: r.enabled,
      }));
      await apiPatch(`/ingest/sources/${sourceId}`, {
        config: {
          mailboxes,
          pullIntervalMin: intervalMin,
          pageSize,
          timeoutSec,
          markRead,
          // 旧双口径字段一律清空：识别条件改到各渠道数据源行维护，避免同一事实两处可编。
          channelRules: [],
          channelMailboxes: [],
        },
      });
      message.success(`已保存企业邮箱配置（${mailboxes.length} 个邮箱）`);
      onDone?.();
      onClose();
    } catch (e) {
      setError((e as Error).message ?? '保存失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={`修改配置 · ${sourceLabel}`}
      width={760}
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
        邮箱统一按 IMAP + 密码/授权码 方式连接；可添加多个邮箱账号一并采集。密码为敏感项，保存后不回显，留空即沿用原值。
        定时拉取只取未读邮件；不勾选「拉取后标记已读」时邮件保持未读，每轮会重新拉取（靠 Message-ID 幂等去重，不会重复入库）。
      </Typography.Paragraph>

      {/* 全局采集参数 */}
      <Card size="small" title="采集参数（本数据源统一）" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              自动采集间隔时长（分）
            </Typography.Text>
            <InputNumber
              min={1}
              style={{ width: '100%' }}
              value={intervalMin}
              onChange={(v) => setIntervalMin(v ?? undefined)}
              placeholder="如 15"
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              每次拉取条数
            </Typography.Text>
            <InputNumber min={1} style={{ width: '100%' }} value={pageSize} onChange={(v) => setPageSize(v ?? undefined)} placeholder="如 100" />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              连接超时（秒）
            </Typography.Text>
            <InputNumber min={1} style={{ width: '100%' }} value={timeoutSec} onChange={(v) => setTimeoutSec(v ?? undefined)} placeholder="如 30" />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              拉取后标记已读
            </Typography.Text>
            <div>
              <Switch size="small" checked={markRead} onChange={(v) => setMarkRead(v)} checkedChildren="标记" unCheckedChildren="不标记" />
            </div>
          </div>
        </div>
      </Card>

      {/* 邮箱列表 */}
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {rows.map((r, idx) => (
          <Card
            key={r.key}
            size="small"
            title={`邮箱 ${idx + 1}${r.label ? `：${r.label}` : ''}`}
            extra={
              <Button type="link" size="small" danger onClick={() => removeRow(r.key)}>
                删除
              </Button>
            }
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  备注名
                </Typography.Text>
                <Input size="small" value={r.label} onChange={(e) => patch(r.key, { label: e.target.value })} placeholder="如 销售/售后" />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  邮箱账号 *
                </Typography.Text>
                <Input size="small" value={r.account} onChange={(e) => patch(r.key, { account: e.target.value })} placeholder="sales@icap.demo" />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  密码 / 授权码
                </Typography.Text>
                <Input.Password
                  size="small"
                  value={r.password}
                  onChange={(e) => patch(r.key, { password: e.target.value })}
                  placeholder={r.hasSecret ? '••••••  已配置则留空不改' : 'IMAP 登录密码或第三方授权码'}
                />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  IMAP 收信服务器 *
                </Typography.Text>
                <Input size="small" value={r.imapHost} onChange={(e) => patch(r.key, { imapHost: e.target.value })} placeholder="imap.exmail.qq.com" />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  IMAP 端口
                </Typography.Text>
                <InputNumber size="small" min={1} max={65535} style={{ width: '100%' }} value={r.imapPort} onChange={(v) => patch(r.key, { imapPort: v ?? undefined })} placeholder="993" />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  收件文件夹（缺省 INBOX）
                </Typography.Text>
                <Input size="small" value={r.folder} onChange={(e) => patch(r.key, { folder: e.target.value })} placeholder="INBOX" />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  SMTP 发信服务器（回信用）
                </Typography.Text>
                <Input size="small" value={r.smtpHost} onChange={(e) => patch(r.key, { smtpHost: e.target.value })} placeholder="smtp.exmail.qq.com" />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  SMTP 端口
                </Typography.Text>
                <InputNumber size="small" min={1} max={65535} style={{ width: '100%' }} value={r.smtpPort} onChange={(v) => patch(r.key, { smtpPort: v ?? undefined })} placeholder="465" />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  启用
                </Typography.Text>
                <div>
                  <Switch size="small" checked={r.enabled} onChange={(v) => patch(r.key, { enabled: v })} />
                </div>
              </div>
            </div>
          </Card>
        ))}
        <Button type="dashed" block onClick={addRow}>
          + 添加邮箱
        </Button>
      </Space>

      {/* 邮箱代收渠道一览（统一只读） */}
      <Card
        size="small"
        title="邮箱代收渠道一览（统一只读 · 要改请到对应渠道数据源行）"
        style={{ marginTop: 12 }}
        extra={
          <Button size="small" loading={proxyLoading} onClick={() => void loadProxy()}>
            刷新
          </Button>
        }
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
          LinkedIn 这类仅以通知邮件到达的渠道在数据源列表里单列一行，但只登记「通知邮箱 + 识别条件」，不自己连邮箱；
          实际由本邮箱源统一 IMAP 拉取，入库前命中条件的邮件自动改归对应渠道（同一封邮件只归一个渠道，不会重复入库）。
        </Typography.Paragraph>
        <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr 200px 1fr 72px', gap: 8, fontSize: 12, color: '#8c8c8c' }}>
          <span>渠道</span>
          <span>通知邮箱</span>
          <span>采集方式</span>
          <span>识别条件</span>
          <span>状态</span>
        </div>
        {proxy.length === 0 ? (
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
            暂无其他渠道数据源。
          </Typography.Paragraph>
        ) : (
          proxy.map((p) => {
            const name = valueLabel('channel_type', p.channel);
            return (
              <div
                key={p.channel}
                style={{ display: 'grid', gridTemplateColumns: '160px 1fr 200px 1fr 72px', gap: 8, alignItems: 'center', borderTop: '1px solid #f0f0f0', padding: '8px 0' }}
              >
                <Typography.Text style={{ fontSize: 12 }}>{p.label && p.label !== name ? `${name}（${p.label}）` : name}</Typography.Text>
                <Typography.Text style={{ fontSize: 12 }}>{p.mailboxes || '—'}</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{p.via}</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{p.conds || '—'}</Typography.Text>
                <Typography.Text type={p.enabled ? 'success' : 'secondary'} style={{ fontSize: 12 }}>
                  {p.enabled ? '已启用' : '已停用'}
                </Typography.Text>
              </div>
            );
          })
        )}
        {proxy.some((p) => p.forwarded && p.conds === '') ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginTop: 12 }}
            message="有邮箱代收渠道尚未填写识别条件，其邮件仍会归为 email（请到该渠道行的「修改配置」中补全）。"
          />
        ) : null}
        {legacyRules > 0 ? (
          <Alert
            type="info"
            showIcon
            style={{ marginTop: 12 }}
            message={`检测到旧口径的 ${legacyRules} 条邮箱源识别规则，保存本弹框后将清空，改由对应渠道数据源维护。`}
          />
        ) : null}
      </Card>

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} onClose={() => setError(null)} closable /> : null}
    </Modal>
  );
}

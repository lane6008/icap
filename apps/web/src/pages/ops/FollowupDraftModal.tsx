// 跟单 AI 草稿弹窗（M3「跟单」页专用；由「转化漏斗」行内点「跟进」跳过来自动打开）。
// 打开即调 GET /followup/draft-preview：后端按该询盘「待执行环节」定草稿种类（S5-1 首响 / S5-2 二次跟进 / S5-3 三次跟进）
// 并生成主题与正文，人工可在弹窗内改写；三段话术各不同（首响确认需求、二次催回复、三次收口）。
// 弹窗内四件事：① 可修改的 AI 草稿 ② 通道与实际发件账号（一渠道常配多身份，须选定） ③ 触达门回显（随草稿生成一并算好，不再给手动重测入口） ④ 发送。
// 发送 = POST /followup/compose（生成草稿 → 人工审定通过 → 授权发送，一次动作、逐步留痕）；
// 正文若含价格/交期/认证表述 → 判为承诺类，销售专员不得自审定，只能「仅存为待审草稿」交主管审定后发送。
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Descriptions, Input, Modal, Popconfirm, Select, Space, Tag, Tooltip, Typography, message } from 'antd';
import { apiGet, apiPost } from '../../api.js';
import { CHANNELS } from '../../nav/specs/shared.js';
import { valueLabel } from './labels.js';

/** 草稿种类中文（与 ops/labels.ts 的 kind 映射同集，弹窗内独立取用）。 */
export const KIND_CN: Record<string, string> = { first_response: '首响', followup_2: '二次跟进', followup_3: '三次跟进', receipt: '回执' };
/** 承诺类草稿的人工审定权限角色（与 domain canApproveDraft 的 SUPERVISOR_PLUS 同集）。 */
const SUPERVISOR_PLUS = ['sales_supervisor', 'sales_manager', 'gm', 'owner'];

/** 一个可选发件账号（与 @icap/domain collection/accounts.ts 的 ChannelAccount 同形，前端不引 domain 故本地声明）。 */
interface ChannelAccount {
  value: string;
  label: string;
  detail: string;
}

/** 下拉展示文案：备注名（标识）· 补充信息；无备注名时不重复拼标识。 */
function accountText(a: ChannelAccount): string {
  const head = a.label === a.value ? a.value : `${a.label}（${a.value}）`;
  return a.detail ? `${head} · ${a.detail}` : head;
}

interface Preview {
  inquiry_id: number;
  raw_id?: number | null;
  subject?: string | null;
  channel?: string;
  /** 各渠道可选发件账号（后端一次回全，切通道时本地切换；已剥除敏感凭据）。 */
  channel_accounts?: Record<string, ChannelAccount[]>;
  /** 当前渠道的默认发件账号（清单首个）。 */
  sender_account?: string | null;
  level?: string | null;
  lang?: string;
  current_status?: string;
  pending_stage?: string;
  /** 后端按待执行环节推导的草稿档（首响 / 二次 / 三次）。 */
  pending_kind?: string;
  kind: string;
  draft_subject: string;
  draft_body: string;
  tier: string;
  gate?: { canOutreach: boolean; freeze?: boolean; reason?: string };
  /** 各通道联系方式验证门（未验证只提示不拦截；全部失效才 block=true 禁发）。 */
  contact_verify_channels?: Record<string, { status: string | null; status_label?: string | null; block: boolean; hint: string | null }>;
}

interface FollowupDraftModalProps {
  open: boolean;
  inquiryId: number | null;
  /** 本人角色（决定承诺类可否自审定发送）。 */
  userRoles?: string[];
  readOnly?: boolean;
  /** 后端能力点口径（draft:create / draft:send）：无权角色只给只读草稿，不给出会 403 的按钮。 */
  canCreate?: boolean;
  canSend?: boolean;
  onClose: () => void;
  /** 发送 / 存草稿成功后回调（刷新待跟进与待审草稿列表）。 */
  onDone?: (result?: { draftId?: number; sent?: boolean; messageId?: string }) => void;
}

export function FollowupDraftModal({
  open,
  inquiryId,
  userRoles = [],
  readOnly = false,
  canCreate = true,
  canSend = true,
  onClose,
  onDone,
}: FollowupDraftModalProps): ReactElement {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 弹窗内人工改档（null = 未改，用后端按待执行环节推导的档）；改档即按该档重新生成话术。
  const [kindOverride, setKindOverride] = useState<string | null>(null);
  const [channel, setChannel] = useState('email');
  // 实际发件账号（邮箱地址 / 渠道侧账号 ID）；null = 跟随后端默认（该渠道清单首个）。
  const [senderAccount, setSenderAccount] = useState<string | null>(null);
  const [lang, setLang] = useState('en');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [gate, setGate] = useState<{ canOutreach: boolean; freeze?: boolean; reason?: string } | null>(null);
  const [sending, setSending] = useState<'draft' | 'send' | null>(null);

  /** 拉 AI 草稿（含后端已算好的触达门结果）；「重新生成」与改档亦走此处（丢弃当前改写）。 */
  const load = async (kindParam?: string | null): Promise<void> => {
    if (inquiryId == null) return;
    setLoading(true);
    setError(null);
    try {
      const qs = kindParam ? `&kind=${encodeURIComponent(kindParam)}` : '';
      const res = await apiGet<Preview>(`/followup/draft-preview?inquiryId=${String(inquiryId)}${qs}`);
      setPreview(res);
      setChannel(res.channel ?? 'email');
      setSenderAccount(res.sender_account ?? null);
      setLang(res.lang ?? 'en');
      setSubject(res.draft_subject);
      setBody(res.draft_body);
      setGate(res.gate ?? null);
    } catch (e) {
      setPreview(null);
      setError((e as Error).message || 'AI 草稿生成失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || inquiryId == null) return;
    setKindOverride(null);
    void load(null);
    // 只在弹窗打开 / 切换询盘时取一次草稿（改档与重新生成由按钮显式触发，不依赖 load 身份）
  }, [open, inquiryId]);

  const kind = kindOverride ?? preview?.kind ?? 'first_response';
  /** 当前通道可选的发件账号（无账号概念的通道为空 → 不显示二级下拉）。 */
  const channelAccounts = preview?.channel_accounts?.[channel] ?? [];
  /** 换通道即重置为该通道清单首个（沿用上一通道的账号会与服务端校验打架）。 */
  const changeChannel = (next: string): void => {
    setChannel(next);
    setSenderAccount(preview?.channel_accounts?.[next]?.[0]?.value ?? null);
  };

  /** 改档：立即按新档重生成正文（否则只改标签、话术不变会让人误判）。 */
  const changeKind = (next: string): void => {
    setKindOverride(next);
    void load(next);
  };

  const tier = preview?.tier ?? 'info';
  const isCommit = tier === 'commit';
  const canSelfApproveCommit = userRoles.some((r) => SUPERVISOR_PLUS.includes(r));
  const sendBlocked = isCommit && !canSelfApproveCommit;
  const cv = preview?.contact_verify_channels?.[channel];
  const cvBlock = cv?.block === true;
  const sendTip = !canSend
    ? '你的角色无发件权限（需销售专员 / 销售主管）：可存为待审草稿，由有权限角色发出'
    : cvBlock
      ? (cv?.hint ?? '该通道联系方式已核验失效，请先更新联系方式或在「联系方式核验」中人工改判')
      : sendBlocked
        ? '正文含价格/交期/认证表述，判为承诺类：销售专员不得自审定，请交主管审定后发送'
        : undefined;

  const payload = { inquiryId, kind, channel, senderAccount, lang, subject, body };

  /** 仅存为待审草稿：不发送，落待审队列（承诺类由主管审定后再发）。 */
  const saveDraft = async (): Promise<void> => {
    if (inquiryId == null) return;
    setSending('draft');
    try {
      const res = await apiPost<{ id: number; tier: string; status: string }>('/followup/drafts', payload);
      message.success(`草稿已生成（编号 ${res.id}，${res.tier === 'commit' ? '承诺类' : '信息类'}），可在「待审定草稿」审定后发送`);
      onDone?.({ draftId: res.id });
      onClose();
    } catch (e) {
      message.error((e as Error).message || '生成草稿失败');
    } finally {
      setSending(null);
    }
  };

  /** 发送：生成 → 人工审定通过 → 授权发送（触达门 / 发件权限 / 通道合规仍逐项硬拦）。 */
  const send = async (): Promise<void> => {
    if (inquiryId == null) return;
    setSending('send');
    try {
      const res = await apiPost<{
        draftId: number;
        sent: boolean;
        messageId?: string;
        firstResponseMet?: 'met' | 'breached';
        workHours?: number;
      }>('/followup/compose', payload);
      const fr =
        res.firstResponseMet === 'met'
          ? `；首响达标（${res.workHours?.toFixed?.(1) ?? res.workHours} 工作小时）`
          : res.firstResponseMet === 'breached'
            ? `；首响已超时（${res.workHours?.toFixed?.(1) ?? res.workHours} 工作小时）`
            : '';
      message.success(`已发送（草稿编号 ${res.draftId}，消息编号 ${res.messageId ?? '—'}）${fr}`);
      onDone?.({ draftId: res.draftId, sent: true, messageId: res.messageId });
      onClose();
    } catch (e) {
      message.error((e as Error).message || '发送失败');
      void load(kindOverride);
    } finally {
      setSending(null);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={inquiryId != null ? `AI 草稿 · ${KIND_CN[kind] ?? kind}（询盘 #${inquiryId}）` : 'AI 草稿'}
      width={880}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '68vh', overflowY: 'auto' } }}
      footer={
        <Space size={8} wrap>
          <Button onClick={onClose}>取消</Button>
          <Button
            disabled={readOnly || loading || Boolean(error) || !canCreate}
            loading={sending === 'draft'}
            onClick={() => void saveDraft()}
          >
            仅存为待审草稿
          </Button>
          <Tooltip title={sendTip}>
            <Popconfirm
              title="确认发送？"
              description="发送将真实触达客户且不可撤回。"
              okText="确认发送"
              cancelText="再想想"
              disabled={readOnly || loading || Boolean(error) || sendBlocked || cvBlock || !canSend}
              onConfirm={() => void send()}
            >
              <Button
                type="primary"
                danger
                disabled={readOnly || loading || Boolean(error) || sendBlocked || cvBlock || !canSend}
                loading={sending === 'send'}
              >
                发送
              </Button>
            </Popconfirm>
          </Tooltip>
        </Space>
      }
    >
      {loading ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>正在生成 AI 草稿…</Typography.Text> : null}
      {error && !loading ? (
        <Alert type="error" showIcon message="无法生成草稿" description={error} style={{ marginBottom: 12 }} />
      ) : null}
      {!loading && !error && preview ? (
        <>
          <Descriptions size="small" column={4} styles={{ label: { fontSize: 12 } }}>
            <Descriptions.Item label="当前状态">{preview.current_status ?? '—'}</Descriptions.Item>
            <Descriptions.Item label="待执行环节">{KIND_CN[preview.pending_kind ?? preview.kind] ?? preview.pending_kind ?? preview.kind}</Descriptions.Item>
            <Descriptions.Item label="渠道">{preview.channel ? valueLabel('channel_type', preview.channel) : '—'}</Descriptions.Item>
            <Descriptions.Item label="等级">{preview.level ?? '—'}</Descriptions.Item>
            <Descriptions.Item label="询盘主题" span={4}>
              {preview.subject ?? '（无原始主题）'}
            </Descriptions.Item>
          </Descriptions>

          <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: '10px 0 0' }}>
            草稿由 AI 按「待执行环节」生成，可直接改写；改写后再点发送即以最终文本对外触达。需要换一档话术可改「草稿类型」。
          </Typography.Paragraph>
          {channelAccounts.length > 1 ? (
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: '4px 0 0' }}>
              该通道在数据源里配了 {channelAccounts.length} 个可用账号，需选定用哪个身份发出（默认取清单首个）；选中的账号会随草稿留痕，事后可追溯这条触达是从哪个账号发出的。
            </Typography.Paragraph>
          ) : null}

          <Space size={8} wrap style={{ marginTop: 12 }}>
            <Typography.Text style={{ fontSize: 13 }}>草稿类型</Typography.Text>
            <Select
              size="small"
              style={{ width: 140 }}
              value={kind}
              onChange={changeKind}
              options={[
                { value: 'first_response', label: '首响' },
                { value: 'followup_2', label: '二次跟进' },
                { value: 'followup_3', label: '三次跟进' },
              ]}
            />
            <Typography.Text style={{ fontSize: 13 }}>通道</Typography.Text>
            <Select
              size="small"
              style={{ width: 150 }}
              value={channel}
              onChange={changeChannel}
              options={CHANNELS.map((c) => ({ value: c, label: valueLabel('channel_type', c) }))}
            />
            {channelAccounts.length > 0 ? (
              <>
                <Typography.Text style={{ fontSize: 13 }}>发件账号</Typography.Text>
                <Select
                  size="small"
                  style={{ minWidth: 240, maxWidth: 380 }}
                  value={senderAccount ?? channelAccounts[0]?.value}
                  onChange={setSenderAccount}
                  options={channelAccounts.map((a) => ({ value: a.value, label: accountText(a) }))}
                />
              </>
            ) : null}
            <Typography.Text style={{ fontSize: 13 }}>语种</Typography.Text>
            <Input size="small" style={{ width: 90 }} value={lang} onChange={(e) => setLang(e.target.value)} placeholder="如：英文" />
            <Button size="small" loading={loading} onClick={() => void load(kind)}>
              重新生成
            </Button>
          </Space>

          <div style={{ marginTop: 12 }}>
            <Typography.Text style={{ fontSize: 13 }}>主题</Typography.Text>
            <Input style={{ marginTop: 4 }} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div style={{ marginTop: 12 }}>
            <Typography.Text style={{ fontSize: 13 }}>正文</Typography.Text>
            <Input.TextArea
              rows={14}
              style={{ marginTop: 4, fontFamily: 'Consolas, Menlo, monospace', fontSize: 12 }}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>

          {isCommit ? (
            <Typography.Paragraph type="warning" style={{ fontSize: 12, marginTop: 8 }}>
              当前正文含价格 / 交期 / 认证表述，判为承诺类：仅可引用已验证知识，且须销售主管及以上人工审定{canSelfApproveCommit ? '（你具备该权限）' : '（你当前为销售专员，不能自审定发送）'}。
            </Typography.Paragraph>
          ) : null}
          {!canSend ? (
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
              你当前的角色无发件权限：可先「仅存为待审草稿」或直接复制正文，由销售专员 / 销售主管发出（后端按能力点硬拦，与前端提示同口径）。
            </Typography.Paragraph>
          ) : null}

          <div style={{ marginTop: 12, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
            <Space size={8} wrap>
              <Typography.Text strong style={{ fontSize: 13 }}>
                触达门
              </Typography.Text>
              {gate ? (
                <Tag color={gate.canOutreach ? 'success' : 'error'}>{gate.canOutreach ? '允许主动触达' : '不可主动触达'}</Tag>
              ) : (
                <Tag>未取到判定</Tag>
              )}
            </Space>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
              判定原因：{gate?.reason ?? '本次未返回背调结论（不影响发送，发送时服务端会重算触达门）'}
              {gate?.freeze ? '（红线冻结，需人工改判解除）' : ''}
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
              判定随草稿生成自动给出（取该询盘最新一份背调报告现算，不落库）；刚改判过请关掉重开弹窗刷新。触达门只判「能不能主动发」，
              发送还会逐项校验草稿审定状态、发件归属权限与通道合规（许可 / SPF·DKIM·DMARC / 频率），任一不过即拦截并留痕。
            </Typography.Paragraph>
            {channel === 'email' || channel === 'whatsapp' || cv ? (
              <div style={{ marginTop: 10 }}>
                <Space size={8} wrap>
                  <Typography.Text strong style={{ fontSize: 13 }}>
                    联系方式验证
                  </Typography.Text>
                  {cv?.status_label ? (
                    <Tag color={cv.status === 'invalid' ? 'error' : cv.status === 'valid' ? 'success' : cv.status === 'reachable' ? 'processing' : 'default'}>
                      {cv.status_label}
                    </Tag>
                  ) : (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {cv?.hint ? '未登记验证记录' : '本通道不纳入联系方式验证门（站内信等）'}
                    </Typography.Text>
                  )}
                </Space>
                {cv?.hint ? (
                  <Typography.Paragraph type={cvBlock ? 'warning' : 'secondary'} style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
                    {cv.hint}
                    {cvBlock ? '（可在本页「联系方式核验」登记新证据或人工改判后重试）' : ''}
                  </Typography.Paragraph>
                ) : (
                  <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
                    该联系方式已有验证结论；客户真实回复会自动回流为「有效」，模拟发送不会改写验证状态。
                  </Typography.Paragraph>
                )}
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </Modal>
  );
}

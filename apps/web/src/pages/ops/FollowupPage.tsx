// M3 跟单工作台（menu.ts 的 M3/followup 叶子 render='followup' 走本页，不用通用 PageSpec 渲染）。
// 上下四区：
//  a) 本条线索：从「转化漏斗」行内点「跟进」跳过来（URL 带 ?focus=<询盘编号>）→ 自动弹出 AI 草稿弹窗
//     （AI 按该询盘所处 S5 环节生成草稿 → 人工可改 → 触达门回显 → 发送）；也可手动输编号查询。
//  b) 待跟进询盘列表（页面下部主列表）：本人有权查看、下一步落在 S5 三档（首响 / 二次 / 三次跟进）的询盘。
//  c) 待审定草稿：保留原有的主管审定 / 授权发送入口。
//  d) 其他操作：自动回执 / 通道许可；越归属发件授权已收至 M6-09「审批会签规则」台账（原事件委托页已并入），本页只留跳转入口。
// 纪律：触达门不再提供手动校验入口（与列表行、草稿弹窗回显重复），只在弹窗自动回显 + 发送时服务端硬拦；
//   页面一律中文，不直出字段码与英文枚举。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, Input, Space, Table, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { apiGet } from '../../api.js';
import { CHANNELS, CONSENT_STATES } from '../../nav/specs/shared.js';
import type { ActionDef } from './types.js';
import { valueLabel } from './labels.js';
import { DetailModal } from './DetailModal.js';
import { ActionModal } from './ActionModal.js';
import { FollowupDraftModal, KIND_CN } from './FollowupDraftModal.js';
import { ContactVerifyModal } from './ContactVerifyModal.js';

interface FollowupRow {
  inquiry_id: number;
  customer_id?: number | null;
  raw_id?: number | null;
  subject?: string | null;
  channel?: string | null;
  level?: string | null;
  owner_name?: string | null;
  current_status?: string | null;
  pending_stage?: string | null;
  kind?: string | null;
  can_outreach?: boolean;
  outreach_note?: string | null;
  stage_timeout?: string | null;
  stage_timeout_level?: string | null;
  latest_draft_id?: number | null;
  latest_draft_status?: string | null;
}

interface DraftRow {
  id: number;
  inquiry_id: number;
  channel?: string;
  /** 本次实际发件账号（邮箱地址 / 渠道侧账号 ID）；无账号概念的通道为空。 */
  sender_account?: string | null;
  kind?: string;
  tier?: string;
  created_at?: string;
}

const KIND_COLOR: Record<string, string> = { first_response: 'blue', followup_2: 'cyan', followup_3: 'purple' };
const TIMEOUT_COLOR: Record<string, string> = { warn: 'warning', breach: 'error' };

/**
 * 能力点 → 有权角色（与 icap_role_permission_default 逐项对齐）。
 * 后端 PermissionGuard 无角色旁路，故按钮必须按同一表项收口，避免「看得到却吃 403」。
 */
const CAP_ROLES: Record<string, string[]> = {
  'draft:create': ['sales_rep', 'sales_supervisor', 'system_admin'],
  'draft:approve': ['sales_rep', 'sales_supervisor', 'system_admin'],
  'draft:send': ['sales_rep', 'sales_supervisor', 'system_admin'],
  'consent:manage': ['sales_rep', 'sales_supervisor', 'marketing_manager', 'system_admin'],
};

/** 审定 / 发送 / 其他操作：沿用 ops 弹窗框架（同一套字段渲染与写接口提交口径）。 */
const ACT_REVIEW_DRAFT: ActionDef = {
  key: 'review',
  label: '审定',
  when: '承诺类须主管及以上；驳回 / 作废须理由',
  path: '/followup/drafts/:id/review',
  rowIdKey: 'id',
  fields: [
    {
      name: 'to',
      label: '审定结论',
      type: 'select',
      options: ['approved', 'rejected', 'voided'],
      optionLabels: { approved: '通过（可发送）', rejected: '驳回', voided: '作废' },
      required: true,
    },
    { name: 'reason', label: '理由（驳回 / 作废必填）', type: 'textarea' },
  ],
  submitText: '提交审定',
};

const ACT_SEND_DRAFT: ActionDef = {
  key: 'send',
  label: '发送',
  when: '执行前 100% 门控：背调放行 + 归属授权 + 通道合规',
  path: '/followup/drafts/:id/send',
  rowIdKey: 'id',
  danger: true,
  confirm: '发送将真实触达客户且不可撤回。确认发送？',
  submitText: '确认发送',
  fields: [],
};

const ACT_RECEIPT: ActionDef = {
  key: 'receipt',
  label: '发送自动回执',
  when: '即时发送、不经人工审定，且不计入首响',
  path: '/followup/receipts',
  rowDefaults: { inquiryId: 'inquiryId', channel: 'channel' },
  fields: [
    { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
    { name: 'channel', label: '通道', type: 'select', options: CHANNELS, hint: '默认取该询盘的来源通道；留空同样按来源通道发送。' },
    {
      name: 'senderAccount',
      label: '发件账号',
      type: 'select',
      placeholder: '请先选通道',
      // 一个通道可配多个身份（多邮箱 / 多 WhatsApp 号 / 多主页）：候选只列已选通道的已启用账号
      optionsFrom: {
        path: '/followup/channel-accounts',
        valueKey: 'account',
        dependsOn: ['channel'],
        filter: (r, v) => Boolean(v.channel) && r.channel === v.channel,
        label: (r) => {
          const label = String(r.label ?? r.account ?? '');
          const detail = String(r.detail ?? '');
          return detail ? `${label}（${detail}）` : label;
        },
      },
      hint: '留空即按该通道已启用账号清单的第一个发出；回执同样把实际身份落库留痕。',
    },
    { name: 'body', label: '回执正文', type: 'textarea' },
  ],
  submitText: '发送回执',
};

const ACT_CONSENT: ActionDef = {
  key: 'consent',
  label: '登记通道许可',
  when: '无许可或已撤回的通道不得发送',
  path: '/followup/consent',
  fields: [
    { name: 'customerId', label: '客户编号', type: 'number' },
    { name: 'contactId', label: '联系人编号', type: 'number' },
    { name: 'channel', label: '通道', type: 'select', options: CHANNELS, required: true },
    { name: 'state', label: '许可状态', type: 'select', options: CONSENT_STATES, required: true },
    { name: 'source', label: '来源' },
    { name: 'evidence', label: '证据' },
  ],
  submitText: '登记',
};

export function FollowupPage({
  readOnly = false,
  userRoles = [],
}: {
  readOnly?: boolean;
  userRoles?: string[];
}): ReactElement {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const focus = sp.get('focus') ?? '';
  const focusId = Number(focus);
  const hasFocus = Number.isInteger(focusId) && focusId > 0;

  const [targetId, setTargetId] = useState<number | null>(hasFocus ? focusId : null);
  const [draftNo, setDraftNo] = useState('');
  // 深链跳过来 = 直接弹 AI 草稿弹窗（effect 只依 focus 触发，每条深链自动弹一次，手动关闭后不反复骚扰）
  const [modalId, setModalId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ title: string; path: string } | null>(null);
  const [modalAction, setModalAction] = useState<{ action: ActionDef; row?: Record<string, unknown> | null } | null>(null);
  const [verifyTarget, setVerifyTarget] = useState<{ customerId: number; label?: string | null } | null>(null);

  const listQ = useQuery({
    queryKey: ['followup-pending-inquiries'],
    queryFn: () => apiGet<FollowupRow[]>('/followup/pending-inquiries'),
    retry: false,
  });
  const draftsQ = useQuery({
    queryKey: ['followup-drafts-pending'],
    queryFn: () => apiGet<DraftRow[]>('/followup/drafts/pending'),
    retry: false,
  });

  const rows = useMemo(() => (Array.isArray(listQ.data) ? listQ.data : []), [listQ.data]);
  const drafts = useMemo(() => (Array.isArray(draftsQ.data) ? draftsQ.data : []), [draftsQ.data]);
  const targetRow = useMemo(() => rows.find((r) => r.inquiry_id === targetId) ?? null, [rows, targetId]);
  /** 能力点判定（只读模式一律不可操作）。 */
  const can = (cap: string): boolean => !readOnly && userRoles.some((r) => (CAP_ROLES[cap] ?? []).includes(r));

  useEffect(() => {
    if (!hasFocus) return;
    setTargetId(focusId);
    // 依赖只取深链本身（不依赖列表数据）：刷新不会反复弹窗，每条 focus 自动弹一次。
    if (!readOnly) setModalId(focusId);
  }, [focusId, hasFocus]);

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['followup-pending-inquiries'] });
    void queryClient.invalidateQueries({ queryKey: ['followup-drafts-pending'] });
    void queryClient.invalidateQueries({ queryKey: ['ops'] });
  };

  const openDraft = (id: number | null): void => {
    if (id == null) {
      const n = Number(draftNo);
      if (!Number.isInteger(n) || n <= 0) {
        return;
      }
      setTargetId(n);
      setModalId(n);
      return;
    }
    setTargetId(id);
    setModalId(id);
  };

  const queryByNo = (): void => {
    const n = Number(draftNo);
    if (Number.isInteger(n) && n > 0) setTargetId(n);
    else {
      message.warning('请输入正确的询盘编号');
    }
  };

  const columns: ColumnsType<FollowupRow> = [
    { title: '询盘编号', dataIndex: 'inquiry_id', width: 90 },
    { title: '主题', dataIndex: 'subject', width: 240, render: (v: string | null) => v ?? '—' },
    { title: '渠道', dataIndex: 'channel', width: 110, render: (v: string | null) => (v ? valueLabel('channel_type', v) : '—') },
    { title: '等级', dataIndex: 'level', width: 70, render: (v: string | null) => v ?? '—' },
    { title: '归属人', dataIndex: 'owner_name', width: 90, render: (v: string | null) => v ?? '未分配' },
    { title: '当前状态', dataIndex: 'current_status', width: 130, render: (v: string | null) => v ?? '—' },
    {
      title: '待执行环节',
      dataIndex: 'kind',
      width: 110,
      render: (v: string | null) => <Tag color={KIND_COLOR[String(v)] ?? 'default'}>{KIND_CN[String(v)] ?? v ?? '—'}</Tag>,
    },
    {
      title: '可否主动触达',
      dataIndex: 'can_outreach',
      width: 150,
      render: (v: boolean | undefined, r) => (
        <Space size={4}>
          <Tag color={v ? 'success' : 'default'}>{v ? '允许' : '暂不可'}</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {r.outreach_note ?? '—'}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '超时预警',
      dataIndex: 'stage_timeout',
      width: 170,
      render: (v: string | null, r) =>
        v ? (
          <Tag color={TIMEOUT_COLOR[String(r.stage_timeout_level)] ?? 'warning'}>{v}</Tag>
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            正常
          </Typography.Text>
        ),
    },
    {
      title: '操作',
      key: 'ops',
      render: (_v: unknown, r) => (
        <Space size={4} wrap>
          <Button type="link" size="small" disabled={readOnly} onClick={() => openDraft(r.inquiry_id)}>
            {r.latest_draft_id ? '再次发起草稿' : 'AI 草稿跟进'}
          </Button>
          <Button
            type="link"
            size="small"
            disabled={r.raw_id == null}
            onClick={() =>
              r.raw_id != null
                ? setDetail({ title: '询盘详情', path: `/ingest/raw/${String(r.raw_id)}` })
                : undefined
            }
          >
            询盘详情
          </Button>
          <Button type="link" size="small" disabled={!r.customer_id} onClick={() => (r.customer_id ? setVerifyTarget({ customerId: r.customer_id, label: r.subject }) : undefined)}>
            联系方式核验
          </Button>
          {r.latest_draft_id ? (
            <Button
              type="link"
              size="small"
              onClick={() => setDetail({ title: `草稿 #${r.latest_draft_id}`, path: `/followup/drafts/${String(r.latest_draft_id)}` })}
            >
              最近草稿
            </Button>
          ) : null}
        </Space>
      ),
    },
  ];

  const draftColumns: ColumnsType<DraftRow> = [
    { title: '草稿编号', dataIndex: 'id', width: 90 },
    { title: '询盘编号', dataIndex: 'inquiry_id', width: 90 },
    { title: '通道', dataIndex: 'channel', width: 110, render: (v: string) => (v ? valueLabel('channel_type', v) : '—') },
    { title: '发件账号', dataIndex: 'sender_account', width: 200, render: (v: string | null) => v || '—' },
    { title: '类型', dataIndex: 'kind', width: 110, render: (v: string) => KIND_CN[v] ?? valueLabel('kind', v) },
    {
      title: '承诺级别',
      dataIndex: 'tier',
      width: 100,
      render: (v: string) => <Tag color={v === 'commit' ? 'error' : 'default'}>{v === 'commit' ? '承诺类' : '信息类'}</Tag>,
    },
    { title: '生成时间', dataIndex: 'created_at', width: 160, render: (v: string) => (v ? new Date(v).toLocaleString('zh-CN') : '—') },
    {
      title: '操作',
      key: 'ops',
      render: (_v: unknown, r) => (
        <Space size={4} wrap>
          <Button type="link" size="small" onClick={() => setDetail({ title: `草稿 #${r.id}`, path: `/followup/drafts/${r.id}` })}>
            查看草稿
          </Button>
          <Button type="link" size="small" disabled={!can('draft:approve')} onClick={() => setModalAction({ action: ACT_REVIEW_DRAFT, row: r as unknown as Record<string, unknown> })}>
            审定
          </Button>
          <Button type="link" size="small" danger disabled={!can('draft:send')} onClick={() => setModalAction({ action: ACT_SEND_DRAFT, row: r as unknown as Record<string, unknown> })}>
            发送
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* ── a 区：本条线索 ── */}
      <Card
        size="small"
        title="本条线索"
        style={{ marginBottom: 16 }}
        extra={
          <Space size={8} wrap>
            <Input size="small" style={{ width: 150 }} placeholder="询盘编号，如 2061" value={draftNo} onChange={(e) => setDraftNo(e.target.value)} onPressEnter={queryByNo} />
            <Button size="small" onClick={queryByNo}>
              查询
            </Button>
            <Button size="small" type="primary" disabled={readOnly || targetId == null} onClick={() => openDraft(targetId)}>
              AI 草稿跟进
            </Button>
          </Space>
        }
      >
        {targetId == null ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            从「转化漏斗」行内点「跟进」跳过来会自动弹出 AI 草稿弹窗；也可在右上输入询盘编号查询，或在下区「待跟进询盘列表」点「AI 草稿跟进」。
          </Typography.Text>
        ) : (
          <Space size={8} wrap>
            <Typography.Text strong style={{ fontSize: 13 }}>
              询盘 #{targetId}
            </Typography.Text>
            {targetRow ? (
              <>
                <Tag>{targetRow.current_status ?? '—'}</Tag>
                <Tag color={KIND_COLOR[String(targetRow.kind)] ?? 'default'}>待执行：{KIND_CN[String(targetRow.kind)] ?? '—'}</Tag>
                <Tag color={targetRow.can_outreach ? 'success' : 'default'}>{targetRow.can_outreach ? '允许主动触达' : '暂不可主动触达'}</Tag>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {targetRow.outreach_note ?? ''}
                </Typography.Text>
              </>
            ) : (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                该询盘不在待跟进清单（可能已完成三次跟进、尚未背调，或超出你的查看范围）；点开草稿弹窗会给出具体原因。
              </Typography.Text>
            )}
            <Button size="small" onClick={() => openDraft(targetId)} disabled={readOnly}>
              打开 AI 草稿弹窗
            </Button>
          </Space>
        )}
      </Card>

      {/* ── b 区：待跟进询盘列表（页面下部主列表）── */}
      <Card size="small" title="待跟进询盘列表" style={{ marginBottom: 16 }}>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 10 }}>
          只列你有权查看、下一步落在 S5 三档跟进环节的询盘（S4 已背调 → 待首响；已首响 → 待二次跟进；已二次跟进 → 待三次跟进）；
          点「AI 草稿跟进」即弹出草稿弹窗（AI 生成 → 可改 → 发送；能否主动触达随弹窗自动回显，不可触达的行已标出原因）。
        </Typography.Paragraph>
        <Table<FollowupRow>
          size="small"
          rowKey={(r) => `inq-${r.inquiry_id}`}
          loading={listQ.isLoading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 'max-content' }}
          pagination={{ pageSize: 20, showSizeChanger: true }}
          locale={{ emptyText: listQ.isError ? '暂无待跟进询盘，或后端接口未就绪' : '暂无待跟进的询盘线索' }}
        />
      </Card>

      {/* ── c 区：待审定草稿（主管审定 / 授权发送）── */}
      <Card size="small" title="待审定草稿" style={{ marginBottom: 16 }}>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 10 }}>
          在弹窗内点「仅存为待审草稿」的草稿落这里；承诺类须销售主管及以上审定后方可发送。「发件账号」列即本条预定使用的身份（一个通道可配多账号），审定前可先核对身份对不对。
        </Typography.Paragraph>
        <Table<DraftRow>
          size="small"
          rowKey={(r) => `draft-${r.id}`}
          loading={draftsQ.isLoading}
          dataSource={drafts}
          columns={draftColumns}
          scroll={{ x: 'max-content' }}
          pagination={{ pageSize: 10 }}
          locale={{ emptyText: draftsQ.isError ? '暂无待审定草稿' : '暂无待审定草稿' }}
        />
      </Card>

      {/* ── d 区：其他操作（回执与许可）+ 发件授权跳转入口 ── */}
      <Card size="small" title="其他操作">
        <Space size={8} wrap>
          <Button size="small" disabled={!can('draft:create')} onClick={() => setModalAction({ action: ACT_RECEIPT, row: targetId != null ? { inquiryId: targetId, channel: targetRow?.channel } : null })}>
            发送自动回执
          </Button>
          <Button size="small" disabled={!can('consent:manage')} onClick={() => setModalAction({ action: ACT_CONSENT })}>
            登记通道许可
          </Button>
          <Button size="small" onClick={() => navigate('/app/M6/approval-delegation')}>
            登记越归属发件授权
          </Button>
        </Space>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 10, marginBottom: 0 }}>
          回执即时发送、不经人工审定且不计首响；一个通道可配多个发件账号，弹窗内按已选通道选定身份（留空按清单首个）。通道许可与越归属发件授权是发送前的两项前置授权（缺许可 / 越归属均被硬拦并留痕）；
          后者已收至「规则设置 → 审批会签规则」台账：加一条锚定「越归属发件例外审批」的委托事项，停用即恢复拦截。按钮置灰即代表你的角色无该项能力点。
        </Typography.Paragraph>
      </Card>

      {/* AI 草稿弹窗：草稿可改 + 触达门回显 + 发送 */}
      <FollowupDraftModal
        open={modalId != null}
        inquiryId={modalId}
        userRoles={userRoles}
        readOnly={readOnly}
        canCreate={can('draft:create')}
        canSend={can('draft:send')}
        onClose={() => setModalId(null)}
        onDone={refresh}
      />

      {/* 询盘详情 / 草稿详情：只读弹窗 */}
      {detail ? <DetailModal title={detail.title} path={detail.path} open onClose={() => setDetail(null)} /> : null}

      {/* 联系方式验证状态与人工核验（M3-04-11） */}
      <ContactVerifyModal
        open={verifyTarget != null}
        customerId={verifyTarget?.customerId ?? null}
        customerLabel={verifyTarget?.label ?? null}
        canEdit={!readOnly && userRoles.some((r) => ['gm', 'owner', 'sales_manager', 'sales_rep', 'sales_supervisor', 'system_admin'].includes(r))}
        onClose={() => setVerifyTarget(null)}
        onDone={refresh}
      />

      {/* 审定 / 发送 / 回执 / 许可 / 例外：沿用 ops 弹窗框架 */}
      {modalAction ? (
        <ActionModal
          action={modalAction.action}
          row={modalAction.row ?? null}
          open
          onClose={() => setModalAction(null)}
          onDone={refresh}
        />
      ) : null}
    </div>
  );
}

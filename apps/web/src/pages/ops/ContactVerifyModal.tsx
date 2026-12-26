// 联系方式验证状态弹窗（M3-04 跟单页行操作与 M5-03 客户主数据行操作共用；弹窗标题与正文不带功能点编号）。
// 口径：四态（未验证 / 渠道可达 / 有效 / 失效）+ 验证方式 + 验证时间 + 来源 + 依据留痕；
//   更新来源两条：真实触达反馈自动回流（客户回复 / 送达回执 / 退信）与下方人工核验登记（依据必填）。
//   纪律：「未验证」绝不拦截首响与发送，只给浅色文字提示；只有全部已登记该通道联系方式为「失效」才在发送前硬拦。
//   通道许可（已许可 / 已撤回）属 consent 体系，绝不折算为联系方式已验证。
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, Select, Space, Table, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { apiGet, apiPatch } from '../../api.js';
import { valueLabel } from './labels.js';

interface ContactVerifyRow {
  contact_id: number;
  contact_name: string | null;
  field_key: string;
  field_label: string;
  value: string;
  status: string;
  status_label: string;
  method: string;
  method_label: string;
  verified_at: string | null;
  source: string | null;
  note: string | null;
  updated_by: number | null;
  time: string;
}

const STATUS_COLOR: Record<string, string> = { unverified: 'orange', reachable: 'blue', valid: 'green', invalid: 'red' };

const STATUS_OPTIONS = [
  { value: 'unverified', label: '未验证' },
  { value: 'reachable', label: '渠道可达' },
  { value: 'valid', label: '有效' },
  { value: 'invalid', label: '失效' },
];

const KNOWN_CHANNELS = new Set(['email', 'whatsapp', 'phone', 'alibaba', 'mic', 'linkedin', 'website', 'exhibition']);

function sourceText(source: string | null): string {
  if (!source) return '—';
  return KNOWN_CHANNELS.has(source) ? valueLabel('channel_type', source) : source;
}

export function ContactVerifyModal({
  open,
  customerId,
  customerLabel,
  canEdit,
  onClose,
  onDone,
}: {
  open: boolean;
  customerId: number | null;
  customerLabel?: string | null;
  canEdit: boolean;
  onClose: () => void;
  onDone?: () => void;
}): ReactElement {
  const [targetKey, setTargetKey] = useState<string>('');
  const [status, setStatus] = useState<string>('valid');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['contact-verifications', customerId],
    queryFn: () => apiGet<ContactVerifyRow[]>(`/customer/${String(customerId)}/contact-verifications`),
    enabled: open && customerId != null,
    retry: false,
  });
  const rows = Array.isArray(q.data) ? q.data : [];

  useEffect(() => {
    if (!open) {
      setTargetKey('');
      setStatus('valid');
      setNote('');
      setErr(null);
    }
  }, [open]);

  const keyOf = (r: ContactVerifyRow): string => `${r.contact_id}:${r.field_key}`;
  const selected = rows.find((r) => keyOf(r) === targetKey) ?? null;

  const pickRow = (r: ContactVerifyRow): void => {
    setTargetKey(keyOf(r));
    // 预选下拉里当前非失效状态，减少误改；失效判定需人工显式选「失效」。
    if (r.status !== 'invalid') setStatus('valid');
  };

  const submit = async (): Promise<void> => {
    if (customerId == null) return;
    if (!selected) {
      message.warning('请先选择要登记验证状态的联系方式');
      return;
    }
    if (!note.trim()) {
      message.warning('请填写核验依据说明');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      await apiPatch(`/customer/${String(customerId)}/contacts/${String(selected.contact_id)}/verify-state`, {
        fieldKey: selected.field_key,
        status,
        note: note.trim(),
      });
      message.success('验证状态已更新并留痕');
      setNote('');
      await q.refetch();
      onDone?.();
    } catch (e) {
      setErr((e as Error).message || '保存验证状态失败');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<ContactVerifyRow> = [
    { title: '联系人', dataIndex: 'contact_name', width: 110, render: (v: string | null, r) => v || `联系人 ${r.contact_id}` },
    { title: '类型', dataIndex: 'field_label', width: 80 },
    { title: '联系方式', dataIndex: 'value', width: 180 },
    {
      title: '验证状态',
      dataIndex: 'status',
      width: 100,
      render: (v: string, r) => <Tag color={STATUS_COLOR[v] ?? 'default'}>{r.status_label}</Tag>,
    },
    { title: '验证方式', dataIndex: 'method_label', width: 130 },
    {
      title: '验证时间',
      dataIndex: 'verified_at',
      width: 155,
      render: (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '—'),
    },
    { title: '来源', dataIndex: 'source', width: 100, render: (v: string | null) => sourceText(v) },
    { title: '核验依据 / 备注', dataIndex: 'note', render: (v: string | null) => v || '—' },
    ...(canEdit
      ? [
          {
            title: '操作',
            key: 'op',
            width: 90,
            render: (_v: unknown, r: ContactVerifyRow) => (
              <Button type="link" size="small" onClick={() => pickRow(r)}>
                登记核验
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={`联系方式验证${customerLabel ? ` · ${customerLabel}` : ''}`}
      width={1080}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto' } }}
      footer={<Button onClick={onClose}>关闭</Button>}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>
        状态口径：「未验证」= 采集入库或尚未核实的初始状态（S1/S2 只记录联系方式，不构成验证）；「渠道可达」= 已有送达回执或通道连通证据；「有效」= 客户真实回复或人工核实可用；「失效」= 硬退信、空号停用或人工核实不可用。
      </Typography.Paragraph>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
        更新路径：客户真实来信回复等互动自动回流，或在下方人工核验登记（核验依据必填，全程留审计）。发送纪律：「未验证」不拦截首响与发送，仅在草稿弹窗给提示；只有本通道已登记的联系方式全部「失效」时，发送前才会硬拦截。
        通道许可状态（已许可 / 已撤回）与验证状态相互独立，许可不等于已验证。下方点「登记核验」或选中某一行即可预填表单。
      </Typography.Paragraph>

      {q.isError ? (
        <Alert type="error" showIcon message="验证状态加载失败" description={(q.error as Error)?.message ?? '请稍后重试'} style={{ marginBottom: 12 }} />
      ) : null}

      <Table<ContactVerifyRow>
        size="small"
        rowKey={keyOf}
        loading={q.isLoading}
        dataSource={rows}
        columns={columns}
        scroll={{ x: 'max-content' }}
        pagination={false}
        rowClassName={(r) => (keyOf(r) === targetKey ? 'ant-table-row-selected' : '')}
        onRow={(r) => (canEdit ? { onClick: () => pickRow(r), style: { cursor: 'pointer' } } : {})}
        locale={{ emptyText: '该客户尚未登记任何联系方式（可在「360° 数据」或来源渠道补充联系人邮箱 / 电话 / WhatsApp）' }}
      />

      {canEdit ? (
        <div style={{ marginTop: 16, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            人工核验登记
          </Typography.Text>
          <div style={{ marginTop: 8 }}>
            <Space size={8} wrap style={{ width: '100%' }}>
              <Select
                style={{ minWidth: 320, flex: 1 }}
                placeholder="选择联系方式（可点上方表格行快速选择）"
                value={selected ? keyOf(selected) : undefined}
                onChange={(k: string) => {
                  setTargetKey(k);
                  const r = rows.find((it) => keyOf(it) === k);
                  if (r && r.status !== 'invalid') setStatus('valid');
                }}
                options={rows.map((r) => ({
                  value: keyOf(r),
                  label: `${r.contact_name || `联系人 ${r.contact_id}`} · ${r.field_label}：${r.value}（当前：${r.status_label}）`,
                }))}
              />
              <Select style={{ width: 140 }} value={status} onChange={setStatus} options={STATUS_OPTIONS} />
            </Space>
          </div>
          <Input.TextArea
            rows={3}
            style={{ marginTop: 8 }}
            maxLength={500}
            showCount
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="核验依据说明（必填，500 字内），例如：客户来信确认可正常回复 / 硬退信 550 邮箱不存在 / 电话空号停机 / 展会当面与客户确认有效"
          />
          {err ? <Alert type="error" showIcon message={err} style={{ marginTop: 8 }} /> : null}
          <div style={{ marginTop: 10 }}>
            <Button type="primary" loading={saving} disabled={!selected || !note.trim()} onClick={() => void submit()}>
              保存核验结果
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

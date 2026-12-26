// M6-09 行内「委托/取消」统一弹窗（锁定当前行被委托事项）：
// - 该行无生效中委托时：沿用原委托登记弹窗表单（先选部门再选委托人/受托人、有效期至、委托原因、备注），提交 POST /approval。
// - 该行有生效中委托时：同一委托表单预填所选委托记录，支持切换多条生效委托逐条修改（PATCH /approval/:delegId）、
//   取消已有委托（PATCH enabled=false，记录保留为已撤销），也可点击「新增一条委托」继续追加。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Typography, message } from 'antd';
import { apiGet, apiPatch, apiPost } from '../../api.js';
import { errText } from './cells.js';

const { Text } = Typography;
type Rec = Record<string, unknown>;
type UserOpt = { value: string; name: string; label: string; deptId: number; department: string };

export interface DelegationManageModalProps {
  /** 当前点击的审批 / 会签事项行（非委托行）；null 表示关闭。 */
  item: Rec | null;
  onClose: () => void;
  onDone: () => void;
}

export function DelegationManageModal({ item, onClose, onDone }: DelegationManageModalProps): ReactElement {
  const open = item != null;
  const itemId = item ? Number(item.id) : null;
  const isSendOverride = item?.enforcer_key === 'send.override';

  const [form] = Form.useForm();
  const [mode, setMode] = useState<'add' | 'edit'>('add');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const initedRef = useRef(false);

  const { data: detail, refetch: refetchDetail } = useQuery({
    queryKey: ['approval-item-delegations', itemId],
    queryFn: () => apiGet<Rec>(`/approval/${itemId}`),
    enabled: open && itemId != null,
  });
  const { data: usersRaw, isLoading: usersLoading } = useQuery({
    queryKey: ['ops-options', '/system/signers/user-options'],
    queryFn: () => apiGet<UserOpt[]>('/system/signers/user-options'),
    enabled: open,
  });
  const users = useMemo(() => (Array.isArray(usersRaw) ? usersRaw : []), [usersRaw]);

  const activeDelegations = useMemo(() => {
    const raw = detail?.delegations;
    return Array.isArray(raw) ? (raw as Rec[]).filter((d) => d.state === 'active') : [];
  }, [detail]);

  const deptOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(String(u.deptId), u.department || '未分配部门');
    return [...map.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [users]);

  const personOptions = (deptVal: unknown, currentId?: unknown, fallbackName?: unknown): { value: string; label: string }[] => {
    if (deptVal === undefined || deptVal === null || deptVal === '') return [];
    const opts = users
      .filter((u) => String(u.deptId) === String(deptVal))
      .map((u) => ({ value: String(u.value), label: u.name || String(u.label) }));
    const cur = currentId != null && currentId !== '' ? String(currentId) : '';
    if (cur && !opts.some((o) => o.value === cur)) {
      opts.unshift({ value: cur, label: String(fallbackName ?? cur).trim() || cur });
    }
    return opts;
  };

  const deptOfUser = (uid: unknown): string | undefined => {
    const hit = users.find((u) => String(u.value) === String(uid));
    return hit ? String(hit.deptId) : undefined;
  };

  const fillFromDeleg = (d: Rec): void => {
    const delegatorId = d.delegator_id != null ? String(d.delegator_id) : undefined;
    const delegateeId = d.delegatee_id != null ? String(d.delegatee_id) : undefined;
    form.setFieldsValue({
      delegatorDeptId: deptOfUser(delegatorId),
      delegatorId,
      delegateeDeptId: deptOfUser(delegateeId),
      delegateeId,
      until: d.until_date ? String(d.until_date) : d.until_text && d.until_text !== '长期' ? String(d.until_text) : '',
      reason: d.reason ?? '',
      note: d.note ?? '',
      refId: undefined,
    });
  };

  const fillBlank = (): void => {
    form.setFieldsValue({
      delegatorDeptId: undefined,
      delegatorId: undefined,
      delegateeDeptId: undefined,
      delegateeId: undefined,
      until: '',
      reason: '',
      note: '',
      refId: undefined,
    });
  };

  useEffect(() => {
    setMode('add');
    setSelectedId(null);
    initedRef.current = false;
  }, [item]);

  // 首次数据就绪后按「有无生效委托」初始化表单；后续刷新只在当前选中委托已被取消时自动切到下一条或新增态
  useEffect(() => {
    if (!open || !item || !detail || users.length === 0) return;
    if (!initedRef.current) {
      initedRef.current = true;
      const first = activeDelegations[0];
      if (first) {
        setMode('edit');
        setSelectedId(Number(first.id));
        fillFromDeleg(first);
      } else {
        setMode('add');
        fillBlank();
      }
      return;
    }
    if (mode === 'edit' && !activeDelegations.some((d) => Number(d.id) === Number(selectedId))) {
      const next = activeDelegations[0];
      if (next) {
        setSelectedId(Number(next.id));
        fillFromDeleg(next);
      } else {
        setMode('add');
        fillBlank();
      }
    }
  }, [open, item, detail, users, activeDelegations, mode, selectedId]);

  const curDeleg = useMemo(
    () => activeDelegations.find((d) => Number(d.id) === Number(selectedId)) ?? null,
    [activeDelegations, selectedId],
  );

  const delegatorDeptWatch = Form.useWatch('delegatorDeptId', form);
  const delegateeDeptWatch = Form.useWatch('delegateeDeptId', form);
  const delegatorIdWatch = Form.useWatch('delegatorId', form);
  const delegateeIdWatch = Form.useWatch('delegateeId', form);

  const handleSave = async (): Promise<void> => {
    if (!item) return;
    const values = await form.validateFields();
    const delegatorId = Number(values.delegatorId);
    const delegateeId = Number(values.delegateeId);
    if (delegatorId === delegateeId) {
      message.error('受托人不得为委托人本人');
      return;
    }
    const untilText = String(values.until ?? '').trim();
    const noteText = String(values.note ?? '').trim();
    setBusy(true);
    try {
      if (mode === 'edit' && selectedId != null) {
        await apiPatch(`/approval/${selectedId}`, {
          delegatorId,
          delegateeId,
          reason: String(values.reason).trim(),
          until: untilText || null,
          note: noteText,
        });
        message.success('委托已修改');
      } else {
        const body: Record<string, unknown> = {
          kind: 'delegation',
          targetItemId: Number(item.id),
          delegatorId,
          delegateeId,
          reason: String(values.reason).trim(),
          until: untilText || undefined,
          note: noteText || undefined,
        };
        if (isSendOverride) {
          body.refType = 'customer';
          body.refId = Number(values.refId);
        }
        await apiPost('/approval', body);
        message.success('委托已登记并生效');
      }
      onDone();
      onClose();
    } catch (e) {
      message.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (): Promise<void> => {
    if (selectedId == null) return;
    setBusy(true);
    try {
      await apiPatch(`/approval/${selectedId}`, { enabled: false });
      message.success('已取消该条委托');
      onDone();
      await refetchDetail();
    } catch (e) {
      message.error(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const startAdd = (): void => {
    setMode('add');
    fillBlank();
  };

  const backToEdit = (): void => {
    const first = curDeleg ?? activeDelegations[0];
    if (!first) return;
    setSelectedId(Number(first.id));
    setMode('edit');
    fillFromDeleg(first);
  };

  const ready = detail != null && !usersLoading;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={620}
      centered
      title={item ? `委托/取消 · ${String(item.name ?? '')}` : '委托/取消'}
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto' } }}
      footer={
        <Space>
          <Button onClick={onClose}>关闭</Button>
          {mode === 'edit' ? (
            <Popconfirm
              title="确认取消该条委托？"
              description="取消后该受托人不再代行本事项，记录保留为「已撤销」。"
              okText="确认取消"
              cancelText="再想想"
              onConfirm={() => void handleRevoke()}
            >
              <Button danger loading={busy}>
                取消已有委托
              </Button>
            </Popconfirm>
          ) : null}
          <Button type="primary" loading={busy} onClick={() => void handleSave()}>
            {mode === 'edit' ? '保存修改' : '登记并生效'}
          </Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical" size="small" preserve={false} disabled={!ready}>
        <Form.Item label="被委托事项">
          <Input value={item ? String(item.name ?? '') : ''} disabled />
        </Form.Item>

        {mode === 'edit' && activeDelegations.length > 0 ? (
          <Form.Item
            label={`当前生效委托（共 ${activeDelegations.length} 条）`}
            extra={
              <Space style={{ marginTop: 4 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>可修改下方表单后保存，或取消当前选中的这条委托。</Text>
                <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={startAdd}>新增一条委托</Button>
              </Space>
            }
          >
            <Select
              value={selectedId}
              options={activeDelegations.map((d) => ({
                value: Number(d.id),
                label: `${String(d.delegator_name ?? '').trim()} → ${String(d.delegatee_name ?? '').trim()}（有效期：${String(d.until_text ?? '长期')}）`,
              }))}
              onChange={(id: number) => {
                const target = activeDelegations.find((d) => Number(d.id) === id);
                setSelectedId(id);
                if (target) fillFromDeleg(target);
              }}
            />
          </Form.Item>
        ) : null}

        {mode === 'add' && activeDelegations.length > 0 ? (
          <div style={{ marginBottom: 12 }}>
            <Text type="secondary" style={{ fontSize: 12, marginRight: 8 }}>
              该事项已有 {activeDelegations.length} 条生效中委托，当前为新增一条委托
            </Text>
            <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={backToEdit}>
              返回修改 / 取消已有委托
            </Button>
          </div>
        ) : null}

        {ready ? (
          <>
            <Form.Item
              name="delegatorDeptId"
              label="委托人部门"
              rules={[{ required: true, message: '请先选择委托人部门' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="请先选择部门"
                options={deptOptions}
                onChange={(v?: string) => form.setFieldsValue({ delegatorDeptId: v, delegatorId: undefined })}
              />
            </Form.Item>
            <Form.Item
              name="delegatorId"
              label="委托人"
              rules={[{ required: true, message: '请选择委托人' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="先选部门，再选委托人（交出审批权的人）"
                options={personOptions(delegatorDeptWatch, delegatorIdWatch, curDeleg?.delegator_name)}
              />
            </Form.Item>
            <Form.Item
              name="delegateeDeptId"
              label="受托人部门"
              rules={[{ required: true, message: '请先选择受托人部门' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="请先选择部门"
                options={deptOptions}
                onChange={(v?: string) => form.setFieldsValue({ delegateeDeptId: v, delegateeId: undefined })}
              />
            </Form.Item>
            <Form.Item
              name="delegateeId"
              label="受托人"
              extra={<Text type="secondary" style={{ fontSize: 12 }}>不得为委托人本人，且需为启用账号</Text>}
              rules={[{ required: true, message: '请选择受托人' }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="先选部门，再选受托人（代为审批的人）"
                options={personOptions(delegateeDeptWatch, delegateeIdWatch, curDeleg?.delegatee_name)}
              />
            </Form.Item>

            {isSendOverride && mode === 'add' ? (
              <Form.Item
                name="refId"
                label="生效客户编号"
                extra={<Text type="secondary" style={{ fontSize: 12 }}>越归属发件委托必须锚定具体客户编号，授权仅对该客户生效</Text>}
                rules={[{ required: true, message: '请输入生效客户编号' }]}
              >
                <InputNumber min={1} precision={0} style={{ width: '100%' }} placeholder="请输入客户编号" />
              </Form.Item>
            ) : null}
            {isSendOverride && mode === 'edit' ? (
              <Form.Item label="生效范围">
                <Input value={String(curDeleg?.scope_text ?? '—')} disabled />
              </Form.Item>
            ) : null}

            <Form.Item
              name="until"
              label="有效期至"
              extra={<Text type="secondary" style={{ fontSize: 12 }}>留空＝长期有效（慎用）；格式 YYYY-MM-DD</Text>}
              rules={[
                {
                  validator: async (_r, value) => {
                    const s = String(value ?? '').trim();
                    if (!s) return;
                    const d = new Date(s);
                    if (Number.isNaN(d.getTime())) throw new Error('有效期不是合法日期，请按 YYYY-MM-DD 填写');
                    if (mode === 'add') {
                      const now = new Date();
                      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
                      if (d.getTime() < today.getTime()) throw new Error('有效期早于今天：过期委托无法生效，请填当天或之后');
                    }
                  },
                },
              ]}
            >
              <Input allowClear placeholder="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item
              name="reason"
              label="委托原因"
              extra={<Text type="secondary" style={{ fontSize: 12 }}>休假交接 / 协作代跟等，全程留痕</Text>}
              rules={[{ required: true, whitespace: true, message: '请填写委托原因' }]}
            >
              <Input.TextArea rows={2} maxLength={200} placeholder="请填写委托原因（不可为空）" />
            </Form.Item>
            <Form.Item name="note" label="备注">
              <Input.TextArea rows={2} maxLength={200} />
            </Form.Item>
          </>
        ) : (
          <Text type="secondary">加载中…</Text>
        )}
      </Form>
    </Modal>
  );
}

// M6-09「添加会签」弹窗（component='countersign-auth'）。
// 口径（用户 2026-12-22 定）：给系统中的会签事项添加会签人，候选人员来自 M5-04「会签人管理」已启用人员池，
//   不再区分系统内 / 系统外；保存后写入该会签事项的会签人授权，并同步显示在 M5-04 列表中。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { Form, Modal, Select, Typography, message } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { apiGet, apiPatch } from '../../api.js';
import { errText } from './cells.js';

const { Text } = Typography;

interface ApprovalRow {
  id: number;
  kind: string;
  name: string;
  signer_person_ids?: number[];
}

interface CandidateRow {
  value: string;
  label: string;
  name?: string;
  department?: string;
  deptId?: number | null;
}

export interface CountersignAuthModalProps {
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}

export function CountersignAuthModal({ open, onClose, onDone }: CountersignAuthModalProps): ReactElement {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const itemIdWatch = Form.useWatch('itemId', form);
  const deptIdWatch = Form.useWatch('signerDeptId', form) as string | undefined;
  const selectedIdsWatch = Form.useWatch('signerPersonIds', form) as string[] | undefined;

  const { data: approvalData, isLoading: itemsLoading } = useQuery({
    queryKey: ['approval-items-countersign'],
    queryFn: () => apiGet<ApprovalRow[]>('/approval', { kind: 'countersign', limit: 300 }),
    enabled: open,
  });
  const { data: candData, isLoading: candLoading } = useQuery({
    queryKey: ['signer-candidates'],
    queryFn: () => apiGet<CandidateRow[]>('/system/signers/candidates'),
    enabled: open,
  });

  const countersignRows = useMemo(() => (Array.isArray(approvalData) ? approvalData.filter((r) => r.kind === 'countersign') : []), [approvalData]);
  const candidates = useMemo(() => (Array.isArray(candData) ? candData : []), [candData]);
  const deptOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of candidates) map.set(String(c.deptId ?? 0), c.department || '未分配部门');
    return [...map.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [candidates]);
  const personSelectOptions = useMemo(() => {
    const full = new Map(candidates.map((c) => [String(c.value), { value: String(c.value), label: String(c.name ?? c.label) }]));
    const out = new Map<string, { value: string; label: string }>();
    for (const id of selectedIdsWatch ?? []) {
      if (full.has(String(id))) out.set(String(id), full.get(String(id))!);
    }
    if (deptIdWatch != null && deptIdWatch !== '') {
      for (const c of candidates) {
        if (String(c.deptId ?? 0) !== String(deptIdWatch)) continue;
        const v = String(c.value);
        if (!out.has(v)) out.set(v, { value: v, label: String(c.name ?? c.label) });
      }
    }
    return [...out.values()];
  }, [candidates, selectedIdsWatch, deptIdWatch]);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
  }, [open, form]);

  const selectedRow = useMemo(() => countersignRows.find((r) => r.id === Number(itemIdWatch)), [countersignRows, itemIdWatch]);

  const submit = async (): Promise<void> => {
    let values: Record<string, unknown>;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const ids = (Array.isArray(values.signerPersonIds) ? values.signerPersonIds : []).map(Number);
    setLoading(true);
    try {
      await apiPatch(`/approval/${Number(values.itemId)}`, { signerPersonIds: ids });
      message.success('会签人设置已保存，并同步到会签人管理列表');
      onDone?.();
      onClose();
    } catch (e) {
      message.error(errText(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText="保存并生效"
      cancelText="取消"
      confirmLoading={loading}
      destroyOnHidden
      centered
      width={560}
      title="添加会签"
      styles={{ body: { maxHeight: '70vh', overflowY: 'auto', paddingRight: 8 } }}
    >
      <Text type="secondary" style={{ display: 'block', fontSize: 12, lineHeight: 1.6, marginBottom: 12 }}>
        先选择系统中的会签事项（已授权人员会自动带出），再按「部门 → 人员」选择会签人（可切换部门继续添加）；候选全部来自「其他管理人员」已启用人员。
      </Text>
      <Form form={form} layout="vertical" size="small" preserve={false}>
        <Form.Item name="itemId" label="会签事项" rules={[{ required: true, message: '请选择会签事项' }]} style={{ marginBottom: 12 }}>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="选择要设置会签人的事项"
            loading={itemsLoading}
            options={countersignRows.map((r) => ({ value: r.id, label: r.name }))}
            onChange={(v: number) => {
              const found = countersignRows.find((r) => r.id === Number(v));
              form.setFieldValue('signerPersonIds', (found?.signer_person_ids ?? []).map(String));
            }}
          />
        </Form.Item>

        <Form.Item name="signerDeptId" label="部门" rules={[{ required: true, message: '请先选择部门' }]} style={{ marginBottom: 12 }}>
          <Select showSearch optionFilterProp="label" allowClear placeholder="请先选择部门，再选人员" options={deptOptions} />
        </Form.Item>

        <Form.Item
          name="signerPersonIds"
          label="会签人"
          rules={[{ required: true, message: '请选择至少一名会签人' }]}
          extra={
            <Text type="secondary" style={{ fontSize: 12 }}>
              候选来自「其他管理人员」已启用人员；先选部门再选人员，可切换部门累加，已选人员自动保留。
            </Text>
          }
          style={{ marginBottom: 4 }}
        >
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            placeholder={deptIdWatch ? '选择该部门下的会签人（可多选）' : '请先选择上方部门，再选择人员'}
            loading={candLoading}
            options={personSelectOptions}
          />
        </Form.Item>
        {candidates.length === 0 && !candLoading ? (
          <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 12 }}>
            当前候选池为空：请先在「其他管理人员」中登记并启用人员。
          </Text>
        ) : null}
        {itemIdWatch && selectedRow === undefined ? (
          <Text type="secondary" style={{ fontSize: 12 }}>正在读取事项信息…</Text>
        ) : null}
      </Form>
    </Modal>
  );
}

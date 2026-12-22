// M6-10「添加会签」弹窗（component='countersign-auth'）。
// 口径（用户 2026-12-22 定）：给系统中的会签事项添加会签人，候选人员来自 M9-11「会签人登记」已启用人员池，
//   不再区分系统内 / 系统外；保存后写入该会签事项的会签人授权，并同步显示在 M9-11 列表中。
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
      message.success('会签人设置已保存，并同步到会签人登记列表');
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
        先选择系统中的会签事项（已授权人员会自动带出，可在其基础上增删），再从下方选择会签人；候选人员全部来自「系统设置 → 会签人登记」中已启用的人员。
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

        <Form.Item
          name="signerPersonIds"
          label="会签人"
          rules={[{ required: true, message: '请选择至少一名会签人' }]}
          extra={
            <Text type="secondary" style={{ fontSize: 12 }}>
              候选来自「系统设置 → 会签人登记」已启用人员；保存后在该事项详情与列表中显示中文姓名，并同步回会签人登记列表。
            </Text>
          }
          style={{ marginBottom: 4 }}
        >
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            placeholder={candidates.length === 0 && !candLoading ? '暂无候选，请先在「会签人登记」登记会签人' : '选择会签人（可多选）'}
            loading={candLoading}
            options={candidates.map((c) => ({ value: String(c.value), label: String(c.label) }))}
          />
        </Form.Item>
        {candidates.length === 0 && !candLoading ? (
          <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 12 }}>
            当前候选池为空：请先在「系统设置 → 会签人登记」中登记并启用会签人。
          </Text>
        ) : null}
        {itemIdWatch && selectedRow === undefined ? (
          <Text type="secondary" style={{ fontSize: 12 }}>正在读取事项信息…</Text>
        ) : null}
      </Form>
    </Modal>
  );
}

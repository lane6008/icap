// 闸门阈值「修改」弹窗（M6-08）：只呈现可填参数表单（新阈值 + 修改原因），提交后进入审批，不立即生效。
// 纪律：弹窗内不写只读摘要与说明段落；hint 只保留一句填写约束；选项与初值一律中文，不露英文码。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Form, Input, InputNumber, Modal, Select, message } from 'antd';
import { apiPost } from '../../api.js';
import { errText } from './cells.js';

export interface RiskGateItemModalProps {
  open: boolean;
  /** 列表行：id=项目键，value_type 决定控件形态，value 为当前值，hint 为填写约束。 */
  row: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

type Values = { value: number | string | string[]; reason: string };

export function RiskGateItemModal({ open, row, onClose, onDone }: RiskGateItemModalProps): ReactElement {
  const [form] = Form.useForm<Values>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valueType = String(row?.value_type ?? '');
  // 档位候选：{ value=存储码, label=中文名 }；页面只显示中文名，提交仍为码。
  const options = useMemo(() => {
    if (!Array.isArray(row?.options)) return [];
    return (row.options as unknown[])
      .map((o) => {
        const item = (o ?? {}) as { value?: unknown; label?: unknown };
        const value = String(item.value ?? '');
        return { value, label: String(item.label ?? value) };
      })
      .filter((o) => o.value !== '');
  }, [row]);
  const valueByLabel = useMemo(() => new Map(options.map((o) => [o.label, o.value])), [options]);
  const hint = typeof row?.hint === 'string' ? row.hint : undefined;
  const itemLabel = typeof row?.item === 'string' ? row.item : '';

  useEffect(() => {
    if (!open) return;
    setError(null);
    const current = row?.value;
    let initial: number | string | string[] = '';
    if (Array.isArray(current)) {
      const list = (current as unknown[]).map(String);
      // 关键词项初值直接用中文名；档位项把中文名映射回候选值。
      initial = valueType === 'keywords' ? list.join('\n') : list.map((label) => valueByLabel.get(label) ?? label);
    } else if (typeof current === 'number' || typeof current === 'string') {
      initial = current;
    }
    form.resetFields();
    form.setFieldsValue({ value: initial, reason: '' });
  }, [open, row, valueType, valueByLabel, form]);

  const submit = async (values: Values): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      await apiPost('/guardrail/risk-gate/change', { item: String(row?.id ?? ''), value: values.value, reason: values.reason });
      message.success('已提交审批');
      onDone?.();
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  };

  const control =
    valueType === 'levels' ? (
      <Select mode="multiple" placeholder="请选择" options={options} />
    ) : valueType === 'keywords' ? (
      <Input.TextArea rows={4} placeholder="每行或逗号分隔一项中文名称" />
    ) : (
      <InputNumber
        style={{ width: '100%' }}
        min={valueType === 'count' ? 1 : 0}
        max={valueType === 'percent' ? 1 : undefined}
        step={valueType === 'percent' ? 0.01 : 1}
        precision={valueType === 'percent' ? 4 : 0}
      />
    );

  return (
    <Modal
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="提交审批"
      cancelText="取消"
      confirmLoading={loading}
      destroyOnHidden
      centered
      width={520}
      title={itemLabel ? `修改 · ${itemLabel}` : '修改'}
    >
      <Form form={form} layout="vertical" size="small" onFinish={(v) => void submit(v)} preserve={false}>
        <Form.Item name="value" label="新阈值" extra={hint} rules={[{ required: true, message: '请填写新阈值' }]} style={{ marginBottom: 12 }}>
          {control}
        </Form.Item>
        <Form.Item name="reason" label="修改原因" rules={[{ required: true, message: '请填写修改原因' }]} style={{ marginBottom: 0 }}>
          <Input.TextArea rows={3} placeholder="审批人据此判断是否放行" />
        </Form.Item>
      </Form>
      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 8 }} /> : null}
    </Modal>
  );
}

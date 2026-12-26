// M6-09「唯一执行规则定义」的结构化修改弹窗（迁移 0072 配套）。
// 口径（用户 2026-12-22 定）：触发条件（when）与执行动作（then）均按执行点动态渲染为类型化枚举控件，
//   不再是自由文本；合规强制行的动作锁定为只读。改这里＝改执行行为（保存后执行链实时读取）。
// 纪律：只呈现可填参数，不放只读摘要块；口径说明用浅色文字（非蓝框 Alert）；枚举一律显示中文、提交归一回码。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { Form, Input, InputNumber, Modal, Select, Switch, Typography, message } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { apiGet, apiPatch } from '../../api.js';
import { errText } from './cells.js';

const { Text } = Typography;

interface WhenFieldView {
  key: string;
  label: string;
  type: 'number' | 'percent' | 'boolean' | 'enum' | 'stringlist';
  options?: string[] | null;
  labels?: Record<string, string> | null;
  min?: number | null;
  max?: number | null;
  fixed?: boolean;
  value?: unknown;
}

interface EnforcerSpecView {
  key: string;
  label: string;
  kind: string;
  mandatory?: boolean;
  locked_then?: boolean;
  note?: string;
  when?: WhenFieldView[];
  then_options?: { value: string; label: string }[];
  then?: string;
}

export interface ApprovalEnforcerModalProps {
  open: boolean;
  row: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

/** when 字段 → 表单值（缺省安全）。 */
function toFieldValue(f: WhenFieldView): unknown {
  if (f.type === 'boolean') return f.value === true;
  if (f.type === 'stringlist') return Array.isArray(f.value) ? (f.value as unknown[]).map(String) : [];
  if (f.type === 'number' || f.type === 'percent') return typeof f.value === 'number' ? f.value : null;
  return f.value == null ? undefined : String(f.value);
}

export function ApprovalEnforcerModal({ open, row, onClose, onDone }: ApprovalEnforcerModalProps): ReactElement {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);

  const spec = useMemo(() => (row?.enforcer_spec as EnforcerSpecView | null) ?? null, [row]);
  const whenFields = spec?.when ?? [];
  const isCountersign = row?.kind === 'countersign';

  const { data: candData, isLoading: candLoading } = useQuery({
    queryKey: ['signer-candidates'],
    queryFn: () => apiGet<{ value: string; label: string; department?: string; deptId?: number | null; name?: string }[]>('/system/signers/candidates'),
    enabled: open && isCountersign,
  });
  const candidateRows = useMemo(() => (Array.isArray(candData) ? candData : []), [candData]);
  const [signerDeptId, setSignerDeptId] = useState<string | undefined>(undefined);
  const signerIdsWatch = Form.useWatch('signerPersonIds', form) as string[] | undefined;
  const deptOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of candidateRows) map.set(String(c.deptId ?? 0), c.department || '未分配部门');
    return [...map.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [candidateRows]);
  const signerOptions = useMemo(() => {
    const fullById = new Map(candidateRows.map((c) => [String(c.value), { value: String(c.value), label: String(c.name ?? c.label) }]));
    const out = new Map<string, { value: string; label: string }>();
    for (const id of signerIdsWatch ?? []) {
      if (fullById.has(String(id))) out.set(String(id), fullById.get(String(id))!);
    }
    if (signerDeptId != null && signerDeptId !== '') {
      for (const c of candidateRows) {
        if (String(c.deptId ?? 0) !== String(signerDeptId)) continue;
        const v = String(c.value);
        if (!out.has(v)) out.set(v, { value: v, label: String(c.name ?? c.label) });
      }
    }
    return [...out.values()];
  }, [candidateRows, signerIdsWatch, signerDeptId]);

  useEffect(() => {
    if (!open || !spec) return;
    const init: Record<string, unknown> = {
      name: row?.name ?? '',
      then: spec.then ?? '',
      enabled: row?.enabled === true,
      note: row?.note ?? '',
      signerPersonIds: Array.isArray(row?.signer_person_ids) ? (row.signer_person_ids as unknown[]).map(String) : [],
    };
    for (const f of whenFields) init[`w_${f.key}`] = toFieldValue(f);
    form.resetFields();
    form.setFieldsValue(init);
    setSignerDeptId(undefined);
  }, [open, spec, whenFields, row, form]);

  const submit = async (): Promise<void> => {
    if (!spec) return;
    let values: Record<string, unknown>;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const when: Record<string, unknown> = {};
    for (const f of whenFields) {
      const v = values[`w_${f.key}`];
      if (f.type === 'boolean') when[f.key] = v === true;
      else if (f.type === 'stringlist') when[f.key] = Array.isArray(v) && v.length > 0 ? v : null;
      else if (f.type === 'number' || f.type === 'percent') when[f.key] = v == null || v === '' ? null : Number(v);
      else when[f.key] = v == null || v === '' ? null : v;
    }
    const rulesJson = JSON.stringify({ when, then: values.then });
    setLoading(true);
    try {
      await apiPatch(`/approval/${Number(row?.id)}`, {
        name: String(values.name ?? '').trim(),
        enabled: values.enabled === true,
        note: String(values.note ?? '').trim() || null,
        rulesJson,
        ...(isCountersign
          ? { signerPersonIds: (Array.isArray(values.signerPersonIds) ? values.signerPersonIds : []).map(Number) }
          : {}),
      });
      message.success('已保存，执行链即时生效');
      onDone?.();
      onClose();
    } catch (e) {
      message.error(errText(e));
    } finally {
      setLoading(false);
    }
  };

  const renderWhen = (f: WhenFieldSpecSafe): ReactElement => {
    const label = f.label;
    const opts = (f.options ?? []).map((o) => ({ value: o, label: f.labels?.[o] ?? o }));
    let control: ReactElement;
    if (f.type === 'boolean') {
      control = <Switch checkedChildren="是" unCheckedChildren="否" disabled={f.fixed} />;
    } else if (f.type === 'enum') {
      control = <Select placeholder="请选择" options={opts} disabled={f.fixed} />;
    } else if (f.type === 'stringlist') {
      control = <Select mode="multiple" allowClear placeholder="可多选" options={opts} />;
    } else {
      control = (
        <InputNumber
          style={{ width: '100%' }}
          min={f.min ?? undefined}
          max={f.max ?? undefined}
          step={f.type === 'percent' ? 0.01 : 1}
          precision={f.type === 'percent' ? 4 : 0}
        />
      );
    }
    return (
      <Form.Item
        key={f.key}
        name={`w_${f.key}`}
        label={f.fixed ? `${label}（固定）` : label}
        valuePropName={f.type === 'boolean' ? 'checked' : 'value'}
        rules={f.type === 'enum' && !f.fixed ? [{ required: true, message: `请选择${label}` }] : undefined}
        style={{ marginBottom: 12 }}
      >
        {control}
      </Form.Item>
    );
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
      title={spec ? `修改执行规则 · ${spec.label}` : '修改执行规则'}
      styles={{ body: { maxHeight: '70vh', overflowY: 'auto', paddingRight: 8 } }}
    >
      {spec ? (
        <Form form={form} layout="vertical" size="small" preserve={false}>
          {spec.note ? (
            <Text type="secondary" style={{ display: 'block', fontSize: 12, lineHeight: 1.6, marginBottom: 12 }}>
              {spec.note}
            </Text>
          ) : null}
          <Form.Item name="name" label="事项名称" rules={[{ required: true, message: '事项名称不能为空' }]} style={{ marginBottom: 12 }}>
            <Input placeholder="同一类型内不可重名" />
          </Form.Item>

          {whenFields.length > 0 ? (
            <>
              <Text strong style={{ fontSize: 13 }}>
                触发条件
              </Text>
              <div style={{ marginTop: 8 }}>
                {whenFields.map((f) => renderWhen(f as WhenFieldSpecSafe))}
              </div>
            </>
          ) : (
            <Text type="secondary" style={{ display: 'block', fontSize: 12, margin: '4px 0 12px' }}>
              该执行点无触发参数（事件一旦进入该环节即按下方动作处理）。
            </Text>
          )}

          <Text strong style={{ fontSize: 13 }}>
            执行动作
          </Text>
          <Form.Item
            name="then"
            style={{ marginTop: 8, marginBottom: 12 }}
            extra={spec.locked_then ? <Text type="secondary" style={{ fontSize: 12 }}>合规锁定项，动作不可更改</Text> : undefined}
          >
            <Select placeholder="请选择执行动作" options={spec.then_options ?? []} disabled={spec.locked_then === true} />
          </Form.Item>

          {isCountersign ? (
            <>
              <Form.Item label="会签人部门" style={{ marginBottom: 12 }}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  allowClear
                  value={signerDeptId}
                  options={deptOptions}
                  placeholder="请先选择部门，再选人员"
                  onChange={(v?: string) => setSignerDeptId(v)}
                />
              </Form.Item>
              <Form.Item
                name="signerPersonIds"
                label="会签人"
                style={{ marginBottom: 12 }}
                extra={<Text type="secondary" style={{ fontSize: 12 }}>候选来自「其他管理人员」已启用人员；先选部门再选人员，可切换部门继续添加，已选人员自动保留</Text>}
              >
                <Select
                  mode="multiple"
                  showSearch
                  optionFilterProp="label"
                  allowClear
                  placeholder={
                    signerDeptId == null || signerDeptId === ''
                      ? '请先选择上方部门，再选择会签人'
                      : candidateRows.length === 0 && !candLoading
                        ? '暂无候选，请先在「其他管理人员」添加人员'
                        : '选择该部门下的会签人（可多选）'
                  }
                  options={signerOptions}
                  loading={candLoading}
                />
              </Form.Item>
            </>
          ) : null}

          <Form.Item name="enabled" label="启用（关闭＝停用该环节，保留台账可查）" valuePropName="checked" style={{ marginBottom: 12 }}>
            <Switch disabled={spec.mandatory === true} checkedChildren="启用" unCheckedChildren="停用" />
          </Form.Item>
          {spec.mandatory === true ? (
            <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 12 }}>
              合规强制项不可停用。
            </Text>
          ) : null}

          <Form.Item name="note" label="备注（人类说明，不参与执行）" style={{ marginBottom: 0 }}>
            <Input.TextArea rows={2} placeholder="可选：留痕说明，不影响执行判定" />
          </Form.Item>
        </Form>
      ) : (
        <Text type="secondary">该事项未绑定执行点，无法编辑结构化执行定义。</Text>
      )}
    </Modal>
  );
}

// renderWhen 形参别名（WhenFieldView 的 options/labels/min/max 在服务端已归一为可空）
type WhenFieldSpecSafe = WhenFieldView;

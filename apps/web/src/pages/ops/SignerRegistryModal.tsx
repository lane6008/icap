// M9-11「会签人登记」新增 / 修改弹窗（component='signer-registry'）。
// 口径（用户 2026-12-22 定）：人员从 person 表选择；表单依次选「部门 → 姓名 → 飞书账号 → 系统中会签事项」，
//   选姓名自动带出所属部门与关联飞书账号；不再出现「系统内 / 系统外」类别字段。
// 纪律：说明文字用浅色 Typography（非蓝框 Alert），弹窗居中、主体内部滚动。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { AutoComplete, Form, Input, Modal, Select, Switch, Typography, message } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost } from '../../api.js';
import { errText } from './cells.js';

const { Text } = Typography;

interface PersonOption {
  value: string;
  label: string;
  personId: number;
  deptId: number | null;
  department: string;
  name: string;
  feishuAccount: string;
}

interface ItemOption {
  value: string;
  label: string;
}

export interface SignerRegistryModalProps {
  open: boolean;
  row: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

export function SignerRegistryModal({ open, row, onClose, onDone }: SignerRegistryModalProps): ReactElement {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const isEdit = row?.source === 'registry' && row?.id != null;
  const personIdWatch = Form.useWatch('personId', form);
  const deptIdWatch = Form.useWatch('deptId', form);

  const { data: personsData, isLoading: personsLoading } = useQuery({
    queryKey: ['signer-person-options'],
    queryFn: () => apiGet<PersonOption[]>('/system/signers/person-options'),
    enabled: open,
  });
  const { data: itemsData, isLoading: itemsLoading } = useQuery({
    queryKey: ['signer-item-options'],
    queryFn: () => apiGet<ItemOption[]>('/system/signers/item-options'),
    enabled: open,
  });

  const persons = useMemo(() => (Array.isArray(personsData) ? personsData : []), [personsData]);
  const items = useMemo(() => (Array.isArray(itemsData) ? itemsData : []), [itemsData]);

  const deptOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of persons) if (p.deptId != null) map.set(p.deptId, p.department || `部门 #${p.deptId}`);
    return [...map.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [persons]);

  const personOptions = useMemo(
    () =>
      persons
        .filter((p) => deptIdWatch == null || p.deptId === deptIdWatch)
        .map((p) => ({ value: p.personId, label: p.department ? `${p.name}（${p.department}）` : p.name })),
    [persons, deptIdWatch],
  );

  const feishuAutoOptions = useMemo(() => {
    const found = persons.find((p) => p.personId === Number(personIdWatch));
    return found?.feishuAccount ? [{ value: found.feishuAccount, label: `${found.feishuAccount}（关联账号带出）` }] : [];
  }, [persons, personIdWatch]);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    if (isEdit && row) {
      form.setFieldsValue({
        deptId: undefined,
        personId: row.person_id != null ? Number(row.person_id) : undefined,
        itemId: row.item_id != null ? Number(row.item_id) : undefined,
        feishuAccount: row.feishu_account && row.feishu_account !== '—' ? String(row.feishu_account) : undefined,
        enabled: row.enabled !== false,
        note: row.note ?? '',
      });
      // 部门预填在 persons 候选加载完成后由下方 effect 补齐
    } else {
      form.setFieldsValue({ enabled: true });
    }
  }, [open, isEdit, row, form]);

  // 编辑态：persons 候选到位后按 person_id 补齐部门选择
  useEffect(() => {
    if (!open || !isEdit || !row || persons.length === 0) return;
    const found = persons.find((p) => p.personId === Number(row.person_id));
    if (found && form.getFieldValue('deptId') == null) form.setFieldValue('deptId', found.deptId ?? undefined);
  }, [open, isEdit, row, persons, form]);

  const submit = async (): Promise<void> => {
    let values: Record<string, unknown>;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setLoading(true);
    try {
      const body = {
        personId: Number(values.personId),
        feishuAccount: String(values.feishuAccount ?? '').trim(),
        enabled: values.enabled !== false,
        note: String(values.note ?? '').trim() || null,
      };
      if (isEdit && row) {
        await apiPatch(`/system/signers/${Number(row.id)}`, { ...body, itemId: Number(values.itemId) });
        message.success('会签人登记已更新');
      } else {
        const itemIds = (Array.isArray(values.itemIds) ? values.itemIds : []).map(Number);
        await apiPost('/system/signers', { ...body, itemIds });
        message.success('会签人已登记，并已进入审批与委托台账的会签人可选范围');
      }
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
      okText={isEdit ? '保存' : '新增登记'}
      cancelText="取消"
      confirmLoading={loading}
      destroyOnHidden
      centered
      width={560}
      title={isEdit ? '修改会签人登记' : '会签人登记'}
      styles={{ body: { maxHeight: '70vh', overflowY: 'auto', paddingRight: 8 } }}
    >
      <Text type="secondary" style={{ display: 'block', fontSize: 12, lineHeight: 1.6, marginBottom: 12 }}>
        人员从系统中的人员档案选择，覆盖财务主管、法务、产品经理等会签岗位；此处登记启用后，「添加会签」即可从这些人员中选择。
      </Text>
      <Form form={form} layout="vertical" size="small" preserve={false}>
        <Form.Item name="deptId" label="部门" rules={[{ required: true, message: '请选择部门' }]} style={{ marginBottom: 12 }}>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="请选择部门（选择后按部门筛选姓名）"
            options={deptOptions}
            loading={personsLoading}
            onChange={(v: number) => {
              const curPid = form.getFieldValue('personId') as number | undefined;
              const found = persons.find((p) => p.personId === Number(curPid));
              if (curPid != null && (!found || found.deptId !== v)) {
                form.setFieldsValue({ personId: undefined, feishuAccount: undefined });
              }
            }}
          />
        </Form.Item>

        <Form.Item name="personId" label="姓名" rules={[{ required: true, message: '请选择姓名' }]} style={{ marginBottom: 12 }}>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="请从人员档案选择会签人姓名"
            options={personOptions}
            loading={personsLoading}
            onChange={(v: number) => {
              const found = persons.find((p) => p.personId === Number(v));
              if (found) {
                form.setFieldsValue({
                  deptId: found.deptId ?? undefined,
                  feishuAccount: found.feishuAccount || form.getFieldValue('feishuAccount'),
                });
              }
            }}
          />
        </Form.Item>

        <Form.Item
          name="feishuAccount"
          label="飞书账号"
          rules={[{ required: true, message: '请选择或填写飞书账号' }]}
          extra={<Text type="secondary" style={{ fontSize: 12 }}>选择姓名后自动带出关联的飞书用户标识，也可手动填写或修改飞书号</Text>}
          style={{ marginBottom: 12 }}
        >
          <AutoComplete options={feishuAutoOptions} placeholder="飞书用户标识或飞书号" />
        </Form.Item>

        {isEdit ? (
          <Form.Item name="itemId" label="会签事项" rules={[{ required: true, message: '请选择会签事项' }]} style={{ marginBottom: 12 }}>
            <Select showSearch optionFilterProp="label" placeholder="选择系统中的会签事项" options={items.map((i) => ({ value: Number(i.value), label: i.label }))} loading={itemsLoading} />
          </Form.Item>
        ) : (
          <Form.Item
            name="itemIds"
            label="会签事项"
            rules={[{ required: true, message: '请选择至少一个会签事项' }]}
            extra={<Text type="secondary" style={{ fontSize: 12 }}>可选择一个或多个系统中的会签事项；同一人在同一事项下不可重复登记</Text>}
            style={{ marginBottom: 12 }}
          >
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              placeholder="从系统中的会签事项中选择（可多选）"
              options={items.map((i) => ({ value: Number(i.value), label: i.label }))}
              loading={itemsLoading}
            />
          </Form.Item>
        )}

        <Form.Item name="enabled" label="启用（启用后才进入会签可选人员并参与会签派单）" valuePropName="checked" style={{ marginBottom: 12 }}>
          <Switch checkedChildren="启用" unCheckedChildren="停用" />
        </Form.Item>

        <Form.Item name="note" label="说明" style={{ marginBottom: 0 }}>
          <Input.TextArea rows={2} placeholder="可选：备注该会签人的职责范围" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

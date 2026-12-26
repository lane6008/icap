// M5-04「其他管理人员」添加 / 修改弹窗（component='signer-registry'，原「会签人登记」页整体迁入）。
// 口径（用户 2026-12-25 定）：M5-04「其他管理人员」为纯管理层人员池；全项目统一「先选部门 → 再选人员」，
//   人员查询自 person 表有效人员并按所选部门过滤（部门后台按 person 自动带出，无需提交 deptId），不再分职能岗位、不绑会签事项；
//   飞书账号选填（选人员自动带出关联标识，可改可留空）。
// 登记启用即自动开通/关联 signer 系统账号，新增成功后一次性展示登录名与临时密码（仅本次展示）。
// 纪律：说明文字用浅色 Typography（非蓝框 Alert），弹窗居中、主体内部滚动。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { Form, Input, Modal, Select, Switch, Typography, message } from 'antd';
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
  inPool?: boolean;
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
  const [result, setResult] = useState<{ username: string | null; tempPassword: string | null } | null>(null);
  const isEdit = row?.source === 'registry' && row?.id != null;

  const { data: personsData, isLoading: personsLoading } = useQuery({
    queryKey: ['signer-person-options'],
    queryFn: () => apiGet<PersonOption[]>('/system/signers/person-options'),
    enabled: open,
  });
  const persons = useMemo(() => (Array.isArray(personsData) ? personsData : []), [personsData]);

  const deptIdWatch = Form.useWatch('deptId', form) as string | undefined;

  // 部门下拉：从 person 有效人员的 deptId / department 去重汇总
  const deptOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of persons) {
      if (p.deptId != null) map.set(String(p.deptId), p.department || '未分配部门');
    }
    return [...map.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [persons]);

  // 人员下拉：必须先选部门，再列该部门下的可选人员（添加态排除已在池人员，编辑态保留本行人员）
  const personOptions = useMemo(() => {
    if (deptIdWatch == null || deptIdWatch === '') return [];
    const opts = persons
      .filter((p) => p.deptId != null && String(p.deptId) === String(deptIdWatch) && (!p.inPool || (isEdit && p.personId === Number(row?.person_id))))
      .map((p) => ({ value: p.personId, label: p.name }));
    if (isEdit && row?.person_id != null && !opts.some((o) => o.value === Number(row.person_id))) {
      const found = persons.find((p) => p.personId === Number(row.person_id));
      if (found && found.deptId != null && String(found.deptId) === String(deptIdWatch)) {
        opts.push({ value: Number(row.person_id), label: String(row.signer_name ?? found.name) });
      }
    }
    return opts;
  }, [persons, deptIdWatch, isEdit, row]);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    setResult(null);
    if (isEdit && row) {
      form.setFieldsValue({
        deptId: undefined,
        personId: row.person_id != null ? Number(row.person_id) : undefined,
        feishuAccount: row.feishu_account && row.feishu_account !== '—' ? String(row.feishu_account) : undefined,
        enabled: row.enabled !== false,
        note: row.note ?? '',
      });
    } else {
      form.setFieldsValue({ deptId: undefined, enabled: true });
    }
  }, [open, isEdit, row, form]);

  // 编辑态：人员列表加载后按当前人员反查所属部门自动回填（用户仍可改部门再换人）
  useEffect(() => {
    if (!open || !isEdit || row?.person_id == null || persons.length === 0) return;
    const cur = form.getFieldValue('deptId');
    if (cur != null && cur !== '') return;
    const found = persons.find((p) => p.personId === Number(row.person_id));
    if (found?.deptId != null) form.setFieldValue('deptId', String(found.deptId));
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
        await apiPatch(`/system/signers/${Number(row.id)}`, body);
        message.success('管理人员信息已更新');
      } else {
        const resp = await apiPost<{ items?: Array<Record<string, unknown>> }>('/system/signers', body);
        const first = Array.isArray(resp?.items) ? resp.items[0] : undefined;
        const tp = first?.temp_password != null ? String(first.temp_password) : null;
        const un = first?.signer_username != null ? String(first.signer_username) : null;
        setResult({ username: un, tempPassword: tp });
        message.success('已加入其他管理人员池，可在审批事项人员指定中选择');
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
      onOk={() => (result ? onClose() : void submit())}
      okText={result ? '完成' : isEdit ? '保存' : '新增登记'}
      cancelText="取消"
      confirmLoading={loading}
      destroyOnHidden
      centered
      width={560}
      title={isEdit ? '修改管理人员' : '添加管理层人员'}
      styles={{ body: { maxHeight: '70vh', overflowY: 'auto', paddingRight: 8 } }}
    >
      <Form form={form} layout="vertical" size="small" preserve={false}>
        <Form.Item name="deptId" label="部门" rules={[{ required: true, message: '请先选择部门' }]} style={{ marginBottom: 12 }}>
          <Select
            showSearch
            optionFilterProp="label"
            allowClear
            placeholder="请先选择部门，再选择人员"
            options={deptOptions}
            loading={personsLoading}
            onChange={(v?: string) => {
              const curPid = form.getFieldValue('personId');
              const curP = persons.find((p) => p.personId === Number(curPid));
              if (!curP || v == null || String(curP.deptId) !== String(v)) {
                form.setFieldsValue({ personId: undefined, feishuAccount: undefined });
              }
            }}
          />
        </Form.Item>

        <Form.Item name="personId" label="人员" rules={[{ required: true, message: '请先选择部门，再选择人员' }]} style={{ marginBottom: 12 }}>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder={
              deptIdWatch == null || deptIdWatch === ''
                ? '请先选择上方部门'
                : personOptions.length === 0 && !personsLoading
                  ? '该部门可添加的人员均已加入人员池'
                  : '选择该部门下的人员（可按姓名搜索）'
            }
            options={personOptions}
            loading={personsLoading}
            onChange={(v: number) => {
              const found = persons.find((p) => p.personId === Number(v));
              form.setFieldsValue({ feishuAccount: found?.feishuAccount || undefined });
            }}
          />
        </Form.Item>

        <Form.Item
          name="feishuAccount"
          label="飞书账号（选填）"
          extra={<Text type="secondary" style={{ fontSize: 12 }}>选择人员后自动带出关联的飞书标识（如有），可修改或留空；留空时提醒按账号绑定飞书或人员邮箱投递</Text>}
          style={{ marginBottom: 12 }}
        >
          <Input placeholder="选填：飞书用户标识或飞书号" allowClear />
        </Form.Item>

        <Form.Item name="enabled" label="启用（启用后进入人员指定候选池）" valuePropName="checked" style={{ marginBottom: 12 }}>
          <Switch checkedChildren="启用" unCheckedChildren="停用" />
        </Form.Item>

        <Form.Item name="note" label="说明" style={{ marginBottom: 0 }}>
          <Input.TextArea rows={2} placeholder="可选：备注该人员的分工或职责范围" />
        </Form.Item>
      </Form>
      {result ? (
        <div style={{ marginTop: 16, padding: '10px 12px', background: '#f6ffed', border: '1px solid #b7eb8f', borderRadius: 6 }}>
          <Text strong style={{ color: '#389e0d' }}>
            管理人员系统账号已开通（一次性展示，请转告本人）
          </Text>
          <div style={{ marginTop: 8, fontSize: 13, lineHeight: 1.8 }}>
            {result.username ? <div>登录名：<Text code copyable>{result.username}</Text></div> : null}
            {result.tempPassword ? <div>临时密码：<Text code copyable>{result.tempPassword}</Text></div> : <div>该人员已有关联账号，沿用原登录名，已重置为需首登改密。</div>}
            <Text type="secondary" style={{ fontSize: 12 }}>该账号已赋「会签人」角色，首次登录将强制改密，登录后落「今日工作台 → 会签人工作台」处理待办。</Text>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

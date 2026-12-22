// 页面内表单卡片：把一个 ActionDef 直接渲染在页面上——不出触发按钮、不弹窗，页面即表单。
// 用于「本人自助」类只有一个表单的页面（如 M10 修改登录名 / 密码修改）：填完直接提交。
// 字段渲染、payload 拼装与写接口调用口径与 ActionModal 完全同源（复用其导出函数），仅外壳不同。
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Form, Typography, message } from 'antd';
import { apiDelete, apiGet, apiPatch, apiPost } from '../../api.js';
import { queryClient } from '../../queryClient.js';
import { buildOptions, buildPayload, filterFields, renderField, resolvePath, withQuery, type SelectOption } from './ActionModal.js';
import { errText } from './cells.js';
import type { ActionDef, OptionsFromDef } from './types.js';

export interface ActionFormCardProps {
  action: ActionDef;
  /** 提交成功后的回调（刷新本页列表等）。 */
  onDone?: () => void;
  /** 当前登录者角色（供 field.roles / field.adminOnly 做字段级收窄，与弹窗同口径）。 */
  userRoles?: string[];
  /** 是否走全开旁路（system_admin/gm/owner）。 */
  isFullAccess?: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function ActionFormCard({ action, onDone, userRoles = [], isFullAccess = false }: ActionFormCardProps): ReactElement {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const fields = filterFields(action.fields ?? [], userRoles, isFullAccess);

  // 联动候选与确认字段（sameAs）需要当前表单值：任一字段变化即重算（与 ActionModal 同口径）
  const formValues = Form.useWatch([], form) as Record<string, unknown> | undefined;

  // 声明了 optionsFrom 的下拉字段：进页面即各读一次只读列表接口作为候选（与弹窗同口径）
  const dynFields = fields.filter((f) => f.optionsFrom);
  const dynResults = useQueries({
    queries: dynFields.map((f) => ({
      queryKey: ['ops-options', f.optionsFrom?.path],
      queryFn: () => apiGet(f.optionsFrom?.path ?? ''),
      enabled: Boolean(f.optionsFrom?.path),
      retry: false,
    })),
  });
  const dynOptions: Record<string, { options: SelectOption[]; loading: boolean }> = {};
  dynFields.forEach((f, i) => {
    const res = dynResults[i];
    dynOptions[f.name] = {
      options: buildOptions(f.optionsFrom as OptionsFromDef, res?.data, formValues),
      loading: res?.isLoading ?? false,
    };
  });

  // 声明了 defaultsFrom 的表单：进页面读一次当前配置，把同名键预填进表单（保存后重拉回显，不整表清空）
  const defaultsQuery = useQuery({
    queryKey: ['ops-defaults', action.defaultsFrom],
    queryFn: () => apiGet(action.defaultsFrom ?? ''),
    enabled: Boolean(action.defaultsFrom),
    retry: false,
  });
  const appliedRef = useRef<unknown>(null);
  useEffect(() => {
    const data = defaultsQuery.data;
    if (!action.defaultsFrom || !isRecord(data) || appliedRef.current === data) return;
    appliedRef.current = data;
    const patch: Record<string, unknown> = {};
    for (const f of fields) if (f.name in data && data[f.name] !== undefined) patch[f.name] = data[f.name];
    if (Object.keys(patch).length > 0) form.setFieldsValue(patch);
  }, [defaultsQuery.data, action.defaultsFrom, form]);

  const submit = async (values: Record<string, unknown>): Promise<void> => {
    setLoading(true);
    setError(null);
    setDone(null);
    try {
      const { body, query } = buildPayload({ ...action, fields }, values);
      const path = withQuery(resolvePath(action, values, null, action.rowIdKey ?? 'id'), query);
      const method = action.method ?? 'POST';
      const data =
        method === 'DELETE' ? await apiDelete(path) : method === 'PATCH' ? await apiPatch(path, body) : await apiPost(path, body);
      const text =
        isRecord(data) && typeof data.message === 'string'
          ? data.message
          : (action.successText ?? `${action.label}已执行`);
      setDone(text);
      message.success(text);
      // 本人资料类操作（改登录名 / 改密）会改变会话信息：失效 ['me']，让顶栏账号与登录态即时刷新。
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      // 提交成功后：有回显来源的设置类表单重拉当前值；无回显来源的（口令类）整表清空，不留在页面上
      if (action.defaultsFrom) void queryClient.invalidateQueries({ queryKey: ['ops-defaults', action.defaultsFrom] });
      else form.resetFields();
      onDone?.();
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card size="small" title={action.label} style={{ marginBottom: 16, maxWidth: 520 }}>
      {action.when ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -4 }}>
          {action.when}
        </Typography.Paragraph>
      ) : null}
      {action.confirm ? <Alert type="warning" showIcon message={action.confirm} style={{ marginBottom: 12 }} /> : null}

      <Form form={form} layout="vertical" onFinish={(v: Record<string, unknown>) => void submit(v)}>
        {fields.map((f) => renderField(f, dynOptions[f.name], formValues, (name) => form.getFieldValue(name) as unknown))}
        <Button type="primary" danger={action.danger} loading={loading} htmlType="submit">
          {action.submitText ?? '提交'}
        </Button>
      </Form>

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} /> : null}
      {done ? <Alert type="success" showIcon message={done} style={{ marginTop: 12 }} /> : null}
    </Card>
  );
}

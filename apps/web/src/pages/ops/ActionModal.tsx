// 操作弹窗：把一个 ActionDef 渲染为「说明 + （只读详情）+ 确认 + 表单 → 真实写接口 → 结果回显」。
// 所有写操作都走弹窗，避免误触；不可逆/对外动作由 action.confirm 强制二次确认。
// action.detailPath：像「改判」这类必须先读原文再下结论的操作，在同一弹窗内直接展示询盘单详情，免得来回切换。
// field.optionsFrom：下拉候选改读只读列表接口（如「测试摆渡」先选境外数据源），弹窗打开时才拉。
// field.optionsFor / maxSelected：候选随本单其它字段联动（如「兼任角色」只列主食用的下属角色）+ 多选上限，前端就地校。
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Alert, Form, Input, InputNumber, Modal, Select, Space, Switch, Typography, message } from 'antd';
import { apiDelete, apiGet, apiPatch, apiPost } from '../../api.js';
import { DataView } from '../DataView.js';
import { errText, renderValue } from './cells.js';
import { InquiryBrief } from './InquiryBrief.js';
import { fieldLabel, valueLabel } from './labels.js';
import type { ActionDef, FieldDef, OptionsFromDef } from './types.js';

export interface ActionModalProps {
  action: ActionDef;
  /** 行操作时传入当前行，用于填充路径占位符与 rowDefaults。 */
  row?: Record<string, unknown> | null;
  /** 行主键字段（行操作取路径 :id 用）。 */
  rowIdKey?: string;
  /** 深链预填值（工作台「去处理」跳转时带入）；数字字段自动转数值。 */
  initialValues?: Record<string, string>;
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}

const TOKEN_RE = /:([A-Za-z0-9_]+)/g;

function pathTokens(path: string): string[] {
  return [...path.matchAll(TOKEN_RE)].map((m) => m[1]!);
}

/** 路径占位符取值顺序：表单字段 → 行同名字段 → 行主键。 */
function resolvePath(
  action: ActionDef,
  values: Record<string, unknown>,
  row: Record<string, unknown> | null | undefined,
  rowIdKey: string,
): string {
  return action.path.replace(TOKEN_RE, (_m, token: string) => {
    const fromForm = values[token];
    const fromRow = row ? (row[token] ?? row[rowIdKey]) : undefined;
    const v = fromForm ?? fromRow;
    return encodeURIComponent(String(v ?? ''));
  });
}

/** 只读详情路径：占位符只从当前行取（表单还没填）。 */
function resolveDetailPath(path: string, row: Record<string, unknown>, rowIdKey: string): string {
  return path.replace(TOKEN_RE, (_m, token: string) => encodeURIComponent(String(row[token] ?? row[rowIdKey] ?? '')));
}

/** 按点路径从行对象取值（如 'config.appKey'），用于 rowDefaults 预填嵌套的 config 字段。 */
function getByPath(obj: Record<string, unknown> | null | undefined, path: string): unknown {
  if (!obj) return undefined;
  return path.split('.').reduce<unknown>((acc, seg) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[seg];
    return undefined;
  }, obj);
}

function parseJson(raw: unknown, label: string): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${label} 不是合法 JSON`);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

type SelectOption = { label: string; value: string };

/** 校验规则（局部声明：避开 antd/rc-field-form 深层类型，与本文件其余写法一致）。 */
type FormRule = { required?: boolean; message?: string; validator?: (rule: unknown, value: unknown) => Promise<void> };

/** 把列表接口返回的行按 optionsFrom 口径转为下拉候选。 */
function buildOptions(def: OptionsFromDef, data: unknown): SelectOption[] {
  const rows = Array.isArray(data) ? data.filter(isRecord) : [];
  return rows
    .filter((r) => !def.filter || def.filter(r))
    .map((r) => {
      const value = String(r[def.valueKey ?? 'id'] ?? '');
      return { value, label: def.label ? def.label(r) : String(r[def.labelKey ?? 'label'] ?? value) };
    })
    .filter((o) => o.value !== '');
}

/** 把 queryFields 拼到路径上（apiPost/apiPatch 本身不带 query，故在此统一拼接）。 */
function withQuery(path: string, query: Record<string, string | number>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === '' || v === undefined || v === null) continue;
    usp.set(k, String(v));
  }
  const qs = usp.toString();
  return qs ? `${path}?${qs}` : path;
}

function buildPayload(
  action: ActionDef,
  values: Record<string, unknown>,
): { body: unknown; query: Record<string, string | number> } {
  const fields = action.fields ?? [];
  const tokens = pathTokens(action.path);
  const query: Record<string, string | number> = {};
  const body: Record<string, unknown> = {};

  if (action.bodyField) {
    const f = fields.find((x) => x.name === action.bodyField);
    return { body: parseJson(values[action.bodyField], f?.label ?? action.bodyField), query };
  }

  for (const f of fields) {
    if (tokens.includes(f.name)) continue; // 已用于路径
    let v = values[f.name];
    if (f.type === 'json') v = parseJson(v, f.label);
    const empty = v === undefined || v === null || v === '';
    if (empty) {
      if (f.emptyAsNull) {
        if (action.queryFields?.includes(f.name)) query[f.name] = '';
        else body[f.name] = null;
      }
      continue;
    }
    if (action.queryFields?.includes(f.name)) {
      query[f.name] = typeof v === 'number' ? v : String(v);
    } else if (action.configFields?.includes(f.name)) {
      const cfg = ((body.config ??= {}) as Record<string, unknown>);
      cfg[f.name] = v;
    } else {
      body[f.name] = v;
    }
  }
  return { body, query };
}

function renderField(f: FieldDef, dynamic?: { options: SelectOption[]; loading: boolean }, values?: Record<string, unknown>): ReactElement {
  // JSON 合法性在提交时由 parseJson 统一校验并回显错误，避免引入 antd 深层类型依赖。
  const rules: FormRule[] = f.required ? [{ required: true, message: `请填写${f.label}` }] : [];
  // 候选联动：按当前表单值算出可选项（主角色未选时为空集），并在前端就地拦住越界选择
  const linked = f.optionsFor ? f.optionsFor(values ?? {}) : undefined;
  if (f.type === 'multiselect' && (linked !== undefined || f.maxSelected !== undefined)) {
    rules.push({
      validator: async (_rule: unknown, v: unknown) => {
        const arr = Array.isArray(v) ? v.map(String) : [];
        if (arr.length === 0) return;
        if (f.maxSelected !== undefined && arr.length > f.maxSelected) throw new Error(`${f.label}最多选 ${f.maxSelected} 个`);
        if (linked !== undefined && arr.some((x) => !linked.includes(x))) throw new Error(`${f.label}只能选主角色管辖范围内的下属角色，请先定主角色再重选`);
      },
    });
  }
  let control: ReactElement;
  if (f.type === 'number') control = <InputNumber style={{ width: '100%' }} placeholder={f.placeholder} />;
  else if (f.type === 'select' || f.type === 'multiselect') {
    // 候选优先取接口动态值（optionsFrom），回落联动候选（optionsFor）与 specs 里写死的 options；
    // 静态选项文本用中文：显式 optionLabels > 按字段名的枚举映射（ops/labels.ts）> 原值
    const options = dynamic?.options?.length
      ? dynamic.options
      : (linked ?? f.options ?? []).map((o) => ({ label: f.optionLabels?.[o] ?? valueLabel(f.name, o), value: o }));
    control = (
      <Select
        mode={f.type === 'multiselect' ? 'multiple' : undefined}
        placeholder={f.placeholder ?? '请选择'}
        allowClear={!f.required}
        loading={dynamic?.loading}
        notFoundContent={dynamic ? (dynamic.loading ? '加载中…' : '暂无符合条件的可选对象') : undefined}
        options={options}
      />
    );
  } else if (f.type === 'switch') control = <Switch />;
  else if (f.type === 'textarea') control = <Input.TextArea rows={3} placeholder={f.placeholder} />;
  else if (f.type === 'json') control = <Input.TextArea rows={5} placeholder={f.placeholder ?? '{ }'} style={{ fontFamily: 'monospace', fontSize: 12 }} />;
  else control = <Input placeholder={f.placeholder} />;

  return (
    <Form.Item
      key={f.name}
      name={f.name}
      label={f.label}
      valuePropName={f.type === 'switch' ? 'checked' : undefined}
      rules={rules.length ? rules : undefined}
      extra={f.hint}
      style={{ marginBottom: 12 }}
    >
      {control}
    </Form.Item>
  );
}

export function ActionModal({ action, row, rowIdKey = 'id', initialValues, open, onClose, onDone }: ActionModalProps) {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<unknown>(undefined);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setResult(undefined);
    const fields = action.fields ?? [];
    const initial: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.defaultValue !== undefined) initial[f.name] = f.defaultValue;
    }
    // 深链预填：只填本页存在的字段，数字字段转数值
    for (const [name, raw] of Object.entries(initialValues ?? {})) {
      const f = fields.find((x) => x.name === name);
      if (!f || raw === '') continue;
      initial[name] = f.type === 'number' ? Number(raw) : raw;
    }
    for (const [field, rowKey] of Object.entries(action.rowDefaults ?? {})) {
      const v = getByPath(row, rowKey);
      if (v !== undefined && v !== null) initial[field] = v;
    }
    form.resetFields();
    form.setFieldsValue(initial);
  }, [open, action, row, initialValues, form]);

  const submit = async (values: Record<string, unknown>): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const { body, query } = buildPayload(action, values);
      const path = withQuery(resolvePath(action, values, row, action.rowIdKey ?? rowIdKey), query);
      const method = action.method ?? 'POST';
      const data =
        method === 'DELETE'
          ? await apiDelete(path)
          : method === 'PATCH'
            ? await apiPatch(path, body)
            : await apiPost(path, body);
      setResult(data ?? null);
      message.success(`${action.label}已执行`);
      onDone?.();
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  };

  const fields = action.fields ?? [];

  // 弹窗内只读详情（当前只有台账行会带 rawId）：行主键与详情接口同一 id 口径
  const detailPath =
    action.detailPath && row ? resolveDetailPath(action.detailPath, row, action.rowIdKey ?? rowIdKey) : '';
  // 台账原始件走专用可读版式，其它详情路径回落通用 DataView
  const isRawBrief = detailPath.startsWith('/ingest/raw/');
  const detail = useQuery({
    queryKey: ['ops-detail', detailPath],
    queryFn: () => apiGet(detailPath),
    enabled: open && detailPath !== '',
    retry: false,
  });

  // 声明了 optionsFrom 的下拉字段：弹窗打开时各读一次只读列表接口作为候选
  const dynFields = fields.filter((f) => f.optionsFrom);
  const dynResults = useQueries({
    queries: dynFields.map((f) => ({
      queryKey: ['ops-options', f.optionsFrom?.path],
      queryFn: () => apiGet(f.optionsFrom?.path ?? ''),
      enabled: open && Boolean(f.optionsFrom?.path),
      retry: false,
    })),
  });
  const dynOptions: Record<string, { options: SelectOption[]; loading: boolean }> = {};
  dynFields.forEach((f, i) => {
    const res = dynResults[i];
    dynOptions[f.name] = {
      options: buildOptions(f.optionsFrom as OptionsFromDef, res?.data),
      loading: res?.isLoading ?? false,
    };
  });

  // 联动候选需要当前表单值：任一字段变化即重算（只影响下拉候选与校验，不改变提交形状）
  const formValues = Form.useWatch([], form) as Record<string, unknown> | undefined;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={action.submitText ?? '提交'}
      cancelText="取消"
      confirmLoading={loading}
      destroyOnHidden
      centered
      width={detailPath ? 900 : fields.length > 3 ? 680 : 560}
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      title={action.label}
      okButtonProps={{ danger: action.danger }}
    >
      {action.when ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -4 }}>
          {action.when}
        </Typography.Paragraph>
      ) : null}
      {row && action.rowLabel?.length ? (
        <Space size={12} wrap style={{ marginBottom: 10, fontSize: 12 }}>
          {action.rowLabel.map((c) => (
            <span key={c.key}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {!c.label || c.label === c.key ? fieldLabel(c.key) : c.label}：
              </Typography.Text>
              {renderValue(row[c.key], c.status, c.labels, c.key)}
            </span>
          ))}
        </Space>
      ) : null}
      {detailPath ? (
        <div style={{ marginBottom: 12 }}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            {action.detailTitle ?? '对象详情'}
          </Typography.Text>
          <div style={{ marginTop: 6 }}>
            {detail.isLoading ? (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                加载中…
              </Typography.Text>
            ) : detail.isError ? (
              <Alert type="warning" showIcon message={errText(detail.error)} />
            ) : isRawBrief ? (
              <InquiryBrief data={detail.data} />
            ) : (
              <DataView data={detail.data} />
            )}
          </div>
        </div>
      ) : null}
      {action.confirm ? <Alert type="warning" showIcon message={action.confirm} style={{ marginBottom: 12 }} /> : null}
      {fields.length === 0 && !action.confirm ? (
        <Typography.Paragraph type="secondary">该操作无需填写参数，确认后立即执行。</Typography.Paragraph>
      ) : null}

      <Form form={form} layout="vertical" size="small" onFinish={(v) => void submit(v)} preserve={false}>
        {fields.map((f) => renderField(f, dynOptions[f.name], formValues))}
      </Form>

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 8 }} /> : null}
      {result !== undefined ? (
        <div style={{ marginTop: 12 }}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            {action.resultTitle ?? '执行结果'}
          </Typography.Text>
          <DataView data={result} />
        </div>
      ) : null}
    </Modal>
  );
}

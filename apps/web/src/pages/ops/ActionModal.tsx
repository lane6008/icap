// 操作弹窗：把一个 ActionDef 渲染为「说明 + （只读详情）+ 确认 + 表单 → 真实写接口 → 结果回显」。
// 所有写操作都走弹窗，避免误触；不可逆/对外动作由 action.confirm 强制二次确认。
// action.detailPath：像「改判」这类必须先读原文再下结论的操作，在同一弹窗内直接展示询盘单详情，免得来回切换。
// field.optionsFrom：下拉候选改读只读列表接口（如「测试摆渡」先选境外数据源），弹窗打开时才拉；
//   filter 可读当前表单值、dependsOn 声明依赖字段（如「通道 → 发件账号」，切通道后自动清掉不属于新通道的已选账号）。
// field.optionsFor / maxSelected：候选随本单其它字段联动（如「兼任角色」只列主食用的下属角色）+ 多选上限，前端就地校。
// field.roles / field.adminOnly：字段级可见性（filterFields）——命中不了的字段既不渲染也不提交，避免预填值回传吃 403。
// action.defaultsFrom：弹窗打开时读一个只读 GET，同名键预填进表单；路径支持 `:xxx` 行占位符（行操作按行取初值）。
import { cloneElement, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ComponentProps, ReactElement } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Alert, Button, Form, Input, InputNumber, Modal, Select, Space, Switch, Typography, Upload, message } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import type { InputRef } from 'antd';
import { apiDelete, apiGet, apiPatch, apiPost } from '../../api.js';
import { queryClient } from '../../queryClient.js';
import { DataView } from '../DataView.js';
import { errText, renderValue } from './cells.js';
import { InquiryBrief } from './InquiryBrief.js';
import { JsonFieldEditor } from './JsonFieldEditor.js';
import { fieldLabel, valueLabel } from './labels.js';
import { WonGatePanel } from './WonGatePanel.js';
import type { ActionDef, FieldDef, OptionsFromDef } from './types.js';

export interface ActionModalProps {
  action: ActionDef;
  /** 行操作时传入当前行，用于填充路径占位符与 rowDefaults。 */
  row?: Record<string, unknown> | null;
  /** 行主键字段（行操作取路径 :id 用）。 */
  rowIdKey?: string;
  /** 深链预填值（工作台「去处理」跳转时带入）；数字字段自动转数值。 */
  initialValues?: Record<string, string>;
  /** 当前登录者角色（供 field.roles / field.adminOnly 做字段级收窄）。 */
  userRoles?: string[];
  /** 是否走全开旁路（system_admin/gm/owner）；由 OpsPage 按同一口径传入。 */
  isFullAccess?: boolean;
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}

const FULL_ACCESS_ROLES = ['system_admin', 'gm', 'owner'];

/**
 * 字段级可见性：adminOnly 一律只认 system_admin；roles 白名单缺省=可见即可填（全开角色旁路）。
 * 渲染与提交共用本结果（buildPayload 只遍历传入的 fields），避免隐藏字段被预填值悄悄回传而吃 403。
 */
export function filterFields(fields: FieldDef[], userRoles: string[] = [], isFullAccess = false): FieldDef[] {
  return fields.filter((f) => {
    if (f.adminOnly) return userRoles.includes('system_admin');
    if (f.roles) return isFullAccess || userRoles.some((r) => f.roles?.includes(r));
    return true;
  });
}

const TOKEN_RE = /:([A-Za-z0-9_]+)/g;

function pathTokens(path: string): string[] {
  return [...path.matchAll(TOKEN_RE)].map((m) => m[1]!);
}

/** 路径占位符取值顺序：表单字段 → 行同名字段 → 行主键。 */
export function resolvePath(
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

/**
 * 初值来源路径（defaultsFrom）：同样支持 `:xxx` 行占位符，供行操作按行取初值（如报价要素预填按行取询盘编号）。
 * 行缺任一占位符所需字段时返回空串 = 不查（避免拿 `?inquiryId=` 空值打到后端报错）。
 */
function resolveDefaultsPath(path: string, row: Record<string, unknown> | null | undefined, rowIdKey: string): string {
  const tokens = pathTokens(path);
  if (tokens.length === 0) return path;
  if (!row) return '';
  // 全部占位符都能从行里取到才查；任一缺失则不查
  if (tokens.some((t) => !(row[t] ?? (t === 'id' ? row[rowIdKey] : undefined)))) return '';
  return resolveDetailPath(path, row, rowIdKey);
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
    throw new Error(`${label}格式不正确，请按表单要求重新填写`);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

// 说明：renderField / buildPayload / resolvePath / withQuery / buildOptions 同时被页面内表单
// （ActionFormCard，不弹窗）复用，两处口径同源，故对外导出。
export type SelectOption = { label: string; value: string };

/** 校验规则（局部声明：避开 antd/rc-field-form 深层类型，与本文件其余写法一致）。 */
type FormRule = { required?: boolean; message?: string; validator?: (rule: unknown, value: unknown) => Promise<void> };

/** 把列表接口返回的行按 optionsFrom 口径转为下拉候选；filter 的第二参数为当前表单值（候选按其它字段联动时用）。 */
export function buildOptions(def: OptionsFromDef, data: unknown, values?: Record<string, unknown>): SelectOption[] {
  const rows = Array.isArray(data) ? data.filter(isRecord) : [];
  const vals = values ?? {};
  const seen = new Set<string>();
  const out: SelectOption[] = [];
  for (const r of rows) {
    // 部门级联：声明了 deptField 的人员字段必须先选部门（未选不出候选），再按候选行 deptKey 精确过滤
    if (def.deptField) {
      const dv = vals[def.deptField];
      if (dv === undefined || dv === null || dv === '') continue;
      if (String(r[def.deptKey ?? 'deptId'] ?? '') !== String(dv)) continue;
    }
    if (def.filter && !def.filter(r, vals)) continue;
    const value = String(r[def.valueKey ?? 'id'] ?? '');
    if (value === '') continue;
    if (def.dedupe) {
      if (seen.has(value)) continue;
      seen.add(value);
    }
    out.push({ value, label: def.label ? def.label(r) : String(r[def.labelKey ?? 'label'] ?? value) });
  }
  return out;
}

/** 联动依赖字段集合：显式 dependsOn 与部门级联 deptField 合并去重。 */
function optionDeps(f: FieldDef): string[] {
  const d = [...(f.optionsFrom?.dependsOn ?? []), ...(f.optionsFrom?.deptField ? [f.optionsFrom.deptField] : [])];
  return [...new Set(d)];
}

/**
 * optionsFrom 动态候选 + 部门级联联动（ActionModal 与页面内表单 ActionFormCard 同源共用）：
 * 1. 按 optionsFrom.path 拉取只读列表并 buildOptions（含 deptField 过滤与 dedupe）；
 * 2. 依赖字段（含部门字段）变化时，清掉已不在新候选内的旧值（多选按元素过滤保留）；
 * 3. 编辑/预填场景：人员已有值而对应部门字段尚未填时，从同一候选接口行反查部门自动回填。
 */
export function useOptionsFrom(
  fields: FieldDef[],
  form: { setFieldsValue: (v: Record<string, unknown>) => void },
  enabled: boolean,
  formValues: Record<string, unknown> | undefined,
): Record<string, { options: SelectOption[]; loading: boolean }> {
  const dynFields = fields.filter((f) => f.optionsFrom);
  const dynResults = useQueries({
    queries: dynFields.map((f) => ({
      queryKey: ['ops-options', f.optionsFrom?.path],
      queryFn: () => apiGet(f.optionsFrom?.path ?? ''),
      enabled: enabled && Boolean(f.optionsFrom?.path),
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

  const depSig = dynFields
    .map((f) => optionDeps(f).map((d) => `${d}=${String(formValues?.[d] ?? '')}`).join('&'))
    .join('|');
  useEffect(() => {
    if (!depSig) return;
    const patch: Record<string, unknown> = {};
    dynFields.forEach((f, i) => {
      if (optionDeps(f).length === 0 || dynResults[i]?.isLoading) return;
      const cur = formValues?.[f.name];
      if (cur === undefined || cur === null || cur === '') return;
      const valid = new Set(dynOptions[f.name]?.options.map((o) => o.value) ?? []);
      if (Array.isArray(cur)) {
        const kept = cur.map(String).filter((x) => valid.has(x));
        if (kept.length !== cur.length) patch[f.name] = kept.length ? kept : undefined;
      } else if (!valid.has(String(cur))) {
        patch[f.name] = undefined;
      }
    });
    if (Object.keys(patch).length > 0) form.setFieldsValue(patch);
    // 仅在依赖字段变化时清洗一次（加载完成由 depSig 不变则不重复触发）
  }, [depSig]);

  const deptSyncFields = dynFields
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => Boolean(f.optionsFrom?.deptField));
  const deptSyncSig = deptSyncFields
    .map(({ f, i }) => {
      const df = f.optionsFrom!.deptField!;
      return `${f.name}=${String(formValues?.[f.name] ?? '')}#${String(formValues?.[df] ?? '')}#${dynResults[i]?.dataUpdatedAt ?? 0}`;
    })
    .join('|');
  useEffect(() => {
    if (!deptSyncSig) return;
    const patch: Record<string, unknown> = {};
    for (const { f, i } of deptSyncFields) {
      const def = f.optionsFrom as OptionsFromDef;
      const df = def.deptField!;
      const pv = formValues?.[f.name];
      const dv = formValues?.[df];
      if (pv === undefined || pv === null || pv === '' || (dv !== undefined && dv !== null && dv !== '')) continue;
      const raw = dynResults[i]?.data;
      const rows = Array.isArray(raw) ? raw.filter(isRecord) : [];
      const hit = rows.find((r) => String(r[def.valueKey ?? 'id'] ?? '') === String(pv));
      const deptVal = hit ? hit[def.deptKey ?? 'deptId'] : undefined;
      if (deptVal !== undefined && deptVal !== null && String(deptVal) !== '') patch[df] = String(deptVal);
    }
    if (Object.keys(patch).length > 0) form.setFieldsValue(patch);
  }, [deptSyncSig]);

  return dynOptions;
}

/** 把 queryFields 拼到路径上（apiPost/apiPatch 本身不带 query，故在此统一拼接）。 */
export function withQuery(path: string, query: Record<string, string | number>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === '' || v === undefined || v === null) continue;
    usp.set(k, String(v));
  }
  const qs = usp.toString();
  return qs ? `${path}?${qs}` : path;
}

export function buildPayload(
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
    if (f.sameAs || f.noSubmit) continue; // 确认字段 / 部门级联筛选字段只做前端校验与过滤，不提交
    let v = values[f.name];
    if (f.type === 'json') v = parseJson(v, f.label);
    const empty =
      v === undefined ||
      v === null ||
      v === '' ||
      (f.skipEmptyArray && Array.isArray(v) && v.length === 0) ||
      (f.type === 'json' && f.jsonMode === 'kv' && typeof v === 'object' && Object.keys(v as object).length === 0);
    if (empty) {
      if (f.emptyAsNull) {
        if (action.queryFields?.includes(f.name)) query[f.name] = '';
        else body[f.name] = null;
      }
      continue;
    }
    if (f.valueAsNumber) {
      v = Array.isArray(v) ? v.map(Number) : Number(v);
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

/**
 * 身份验证类口令输入（field.noAutofill）：不接受浏览器 / 密码管理器自动带入的密码，必须本人手动键入。
 * 浏览器会把「文本框 + 密码框」组合识别为登录表单，在页面加载或首次聚焦时自动填充，并且可能派发 input 事件；
 * 故这里只认「用户真实键入」为唯一来源：
 *  - 未出现 keydown / 粘贴 / 输入法开始之前，任何进入输入框的值一律丢弃（清输入框、不同步进表单，提交时按「未填」拦下）；
 *  - 初始只读（浏览器不向只读框填充），聚焦 / 按下即解除，解除后再分两次兜底清扫；
 *  - autoComplete=new-password + 非常规 name + 密码管理器忽略标记，进一步降低被识别为登录表单的概率。
 */
function ManualPasswordInput({ value, onChange, ...rest }: ComponentProps<typeof Input.Password>): ReactElement {
  const [locked, setLocked] = useState(true);
  const typedRef = useRef(false);
  const inputRef = useRef<InputRef>(null);
  const manualId = useId().replace(/:/g, '');

  const clearDom = useCallback((): void => {
    const el = inputRef.current?.input;
    if (el && el.value !== '') el.value = '';
  }, []);

  const sweep = useCallback((): void => {
    if (!typedRef.current) clearDom();
  }, [clearDom]);

  // 挂载后浏览器可能延迟自动填充：分几次清掉未经键入的值
  useEffect(() => {
    const timers = [0, 80, 400].map((ms) => window.setTimeout(sweep, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [sweep]);

  // 表单被重置（提交成功后 resetFields）时，把输入框与「已键入」标记一并复位
  useEffect(() => {
    if (!value) {
      typedRef.current = false;
      clearDom();
    }
  }, [value, clearDom]);

  const unlock = (): void => {
    setLocked(false);
    window.setTimeout(sweep, 0);
    window.setTimeout(sweep, 120);
  };

  return (
    <Input.Password
      {...rest}
      ref={inputRef}
      value={(value ?? '') as string}
      autoComplete="new-password"
      name={`icap-manual-verify-${manualId}`}
      readOnly={locked}
      onFocus={unlock}
      onMouseDown={unlock}
      onKeyDown={() => {
        typedRef.current = true;
      }}
      onPaste={() => {
        typedRef.current = true;
      }}
      onCompositionStart={() => {
        typedRef.current = true;
      }}
      onChange={(e) => {
        // 未经键入的值（浏览器自动填充）一律丢弃：清掉输入框且不同步进表单，需本人重新手动输入
        if (!typedRef.current) {
          clearDom();
          return;
        }
        onChange?.(e);
      }}
      data-1p-ignore="true"
      data-lpignore="true"
    />
  );
}

/** 表单里的文件值：base64 内容（不含 data: 前缀）+ 文件名与类型。 */
interface FileFieldValue {
  name: string;
  mime: string;
  data: string;
}

const DEFAULT_FILE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,application/pdf';

/**
 * 文件选择控件（field.type='file'）：本地读成 base64 填进表单，提交时整体放进请求体同名字段。
 * 不自动上传（beforeUpload 返回 false），大小超限直接拦在本地。
 */
function FileField({
  value,
  onChange,
  accept,
  maxSizeMB,
}: {
  value?: FileFieldValue | null;
  onChange?: (v: FileFieldValue | null) => void;
  accept?: string;
  maxSizeMB?: number;
}): ReactElement {
  const limitMB = maxSizeMB ?? 5;
  const limitBytes = limitMB * 1024 * 1024;
  return (
    <Upload
      maxCount={1}
      accept={accept ?? DEFAULT_FILE_ACCEPT}
      fileList={value ? [{ uid: value.name, name: value.name, status: 'done' as const }] : []}
      beforeUpload={(file) => {
        if (file.size > limitBytes) {
          message.error(`文件超过 ${limitMB}MB 上限，请压缩后重试`);
          return Upload.LIST_IGNORE;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? '');
          const comma = result.indexOf(',');
          onChange?.({ name: file.name, mime: file.type || 'application/octet-stream', data: comma >= 0 ? result.slice(comma + 1) : result });
        };
        reader.readAsDataURL(file);
        return false;
      }}
      onRemove={() => {
        onChange?.(null);
        return true;
      }}
    >
      <Button icon={<UploadOutlined />}>选择文件</Button>
    </Upload>
  );
}

export function renderField(
  f: FieldDef,
  dynamic?: { options: SelectOption[]; loading: boolean },
  values?: Record<string, unknown>,
  getFieldValue?: (name: string) => unknown,
): ReactElement {
  // 必填与非空校验：对象/数组字段不用 antd 原生 required（空对象 {} 不被拦），统一走自定义校验
  const isObjJson = f.type === 'json' && (f.jsonMode ?? 'fields') !== 'tags' && (f.jsonMode ?? 'fields') !== 'rows';
  const rules: FormRule[] = f.required && f.type !== 'json' ? [{ required: true, message: `请填写${f.label}` }] : [];
  // 多选必填：空数组不算「已填」，前端就地拦，后端同样会 400
  if (f.type === 'multiselect' && f.required) {
    rules.push({
      validator: async (_rule: unknown, v: unknown) => {
        if (!Array.isArray(v) || v.length === 0) throw new Error(`请选择${f.label}`);
      },
    });
  }
  if (f.type === 'json') {
    rules.push({
      validator: async (_rule: unknown, raw: unknown) => {
        const mode = f.jsonMode ?? 'fields';
        let v: unknown = raw;
        if (typeof v === 'string') {
          if (!v.trim()) v = undefined;
          else {
            try { v = JSON.parse(v); } catch { throw new Error(`${f.label}内容格式不正确，请重新填写`); }
          }
        }
        if (v === undefined || v === null || v === '') {
          if (f.required) throw new Error(mode === 'rows' ? `请添加并填写${f.label}` : `请填写${f.label}`);
          return;
        }
        if (mode === 'fields' && (typeof v !== 'object' || Array.isArray(v))) throw new Error(`${f.label}请按各项要求填写`);
        if (mode === 'rows' && !Array.isArray(v)) throw new Error(`${f.label}请逐行填写`);
        if (f.required && Array.isArray(v) && v.length === 0) throw new Error(`请至少添加一行${f.label}`);
        if (f.required && isObjJson && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => x === undefined || x === null || x === '')) {
          throw new Error(`请填写${f.label}`);
        }
        if (mode === 'fields' && f.required && f.jsonFields?.length) {
          const rec = v as Record<string, unknown>;
          const miss = f.jsonFields.filter((sf) => (sf.required !== false) && (rec[sf.key] === undefined || rec[sf.key] === null || rec[sf.key] === '')).map((sf) => sf.label);
          if (miss.length) throw new Error(`${f.label}尚缺：${miss.join('、')}`);
        }
        if (mode === 'rows' && Array.isArray(v) && f.jsonFields?.some((sf) => sf.required)) {
          for (let i = 0; i < v.length; i++) {
            const rowObj = (v[i] ?? {}) as Record<string, unknown>;
            const miss = (f.jsonFields ?? []).filter((sf) => sf.required && (rowObj[sf.key] === undefined || rowObj[sf.key] === null || rowObj[sf.key] === '')).map((sf) => sf.label);
            if (miss.length) throw new Error(`第 ${i + 1} 行尚未填写：${miss.join('、')}`);
          }
        }
      },
    });
  }
  // 确认字段（如「确认新密码」）：必须与 sameAs 指向的字段完全一致，取实时表单值比对
  if (f.sameAs) {
    const other = f.sameAs;
    rules.push({
      validator: async (_rule: unknown, v: unknown) => {
        const target = getFieldValue ? getFieldValue(other) : values?.[other];
        if (String(v ?? '') !== String(target ?? '')) throw new Error(f.sameAsMessage ?? '两次输入不一致');
      },
    });
  }
  // 候选联动：按当前表单值算出可选项，并在前端就地拦住越界选择（单选与多选同口径）
  const linked = f.optionsFor ? f.optionsFor(values ?? {}) : undefined;
  if ((f.type === 'multiselect' && (linked !== undefined || f.maxSelected !== undefined)) || (f.type === 'select' && linked !== undefined)) {
    rules.push({
      validator: async (_rule: unknown, v: unknown) => {
        const arr = Array.isArray(v) ? v.map(String) : v === undefined || v === null || v === '' ? [] : [String(v)];
        if (arr.length === 0) return;
        if (f.maxSelected !== undefined && arr.length > f.maxSelected) throw new Error(`${f.label}最多选 ${f.maxSelected} 个`);
        if (linked !== undefined && arr.some((x) => !linked.includes(x))) {
          throw new Error(f.optionsForMessage ?? `${f.label}中有选项不在当前可选范围内，请重新选择`);
        }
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
        showSearch
        optionFilterProp="label"
        placeholder={f.placeholder ?? '请选择'}
        allowClear={!f.required}
        loading={dynamic?.loading}
        notFoundContent={
          dynamic
            ? dynamic.loading
              ? '加载中…'
              : f.optionsFrom?.deptField && (values?.[f.optionsFrom.deptField] === undefined || values?.[f.optionsFrom.deptField] === null || values?.[f.optionsFrom.deptField] === '')
                ? '请先选择部门'
                : '暂无符合条件的可选对象'
            : undefined
        }
        options={options}
      />
    );
  } else if (f.type === 'switch') control = <Switch />;
  // 日期字段用原生 date 输入（与报价工作台、工具箱一致）：表单值即 YYYY-MM-DD 字符串，
  // 不引入 dayjs（antd 5.29 的 DatePicker 值为 Dayjs 对象，行内「修改」预填与提交都要额外转换）
  else if (f.type === 'date') control = <Input type="date" style={{ width: '100%' }} />;
  else if (f.type === 'file') control = <FileField accept={f.accept} maxSizeMB={f.maxSizeMB} />;
  else if (f.type === 'password')
    control = f.noAutofill ? (
      <ManualPasswordInput placeholder={f.placeholder ?? '请手动输入'} />
    ) : (
      <Input.Password autoComplete="new-password" placeholder={f.placeholder} />
    );
  else if (f.type === 'textarea') control = <Input.TextArea rows={3} placeholder={f.placeholder} />;
  else if (f.type === 'json') control = <JsonFieldEditor def={f} />;
  else control = <Input placeholder={f.placeholder} />;
  // 只读字段（如行内「修改」里的日期主键）：禁用控件但值仍在表单内，提交时照常带上
  if (f.readOnly) control = cloneElement(control, { disabled: true });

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

export function ActionModal({ action, row, rowIdKey = 'id', initialValues, userRoles = [], isFullAccess = FULL_ACCESS_ROLES.some((r) => userRoles.includes(r)), open, onClose, onDone }: ActionModalProps) {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<unknown>(undefined);
  const [resultTitle, setResultTitle] = useState<string | undefined>(undefined);
  /** 主提交成功后递增，触发内嵌赢单门禁面板自动重查。 */
  const [wonGateRefresh, setWonGateRefresh] = useState(0);
  /** 已预填过的 defaultsFrom 数据（避免重复覆盖用户已改的值）。 */
  const appliedRef = useRef<unknown>(null);
  // 本角色可见字段（field.roles / field.adminOnly）：表单渲染、预填与提交 payload 共用同一集合
  const fields = filterFields(action.fields ?? [], userRoles, isFullAccess);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setResult(undefined);
    setResultTitle(undefined);
    setWonGateRefresh(0);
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
      if (v === undefined || v === null) continue;
      const fd = fields.find((x) => x.name === field);
      if (fd?.type === 'select') initial[field] = String(v);
      else if (fd?.type === 'multiselect' && Array.isArray(v)) initial[field] = v.map(String);
      else initial[field] = v;
    }
    appliedRef.current = null;
    form.resetFields();
    form.setFieldsValue(initial);
  }, [open, action, row, initialValues, form]);

  // 声明了 defaultsFrom 的操作：弹窗打开时读一次当前配置 / 预填值，把同名键预填进表单（与页面内表单 ActionFormCard 同源）
  const defaultsPath = action.defaultsFrom ? resolveDefaultsPath(action.defaultsFrom, row, action.rowIdKey ?? rowIdKey) : '';
  const defaultsQuery = useQuery({
    queryKey: ['ops-defaults', defaultsPath],
    queryFn: () => apiGet(defaultsPath),
    enabled: open && defaultsPath !== '',
    retry: false,
  });
  useEffect(() => {
    const data = defaultsQuery.data;
    if (!open || !defaultsPath || !isRecord(data) || appliedRef.current === data) return;
    appliedRef.current = data;
    const patch: Record<string, unknown> = {};
    for (const f of fields) {
      if (!(f.name in data) || data[f.name] === undefined || data[f.name] === null) continue;
      const v = data[f.name];
      patch[f.name] = f.type === 'select' ? String(v) : f.type === 'multiselect' && Array.isArray(v) ? v.map(String) : v;
    }
    if (Object.keys(patch).length > 0) form.setFieldsValue(patch);
  }, [open, defaultsQuery.data, action, form]);

  const submit = async (values: Record<string, unknown>, alt?: ActionDef['altSubmit']): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      // 第二提交按钮：同一表单、覆盖部分字段值（可同时换写接口路径）
      const merged = alt?.overrides ? { ...values, ...alt.overrides } : values;
      const { body, query } = buildPayload({ ...action, fields }, merged);
      const target = alt?.path ? { ...action, path: alt.path } : action;
      const path = withQuery(resolvePath(target, merged, row, action.rowIdKey ?? rowIdKey), query);
      const method = action.method ?? 'POST';
      const data =
        method === 'DELETE'
          ? await apiDelete(path)
          : method === 'PATCH'
            ? await apiPatch(path, body)
            : await apiPost(path, body);
      message.success(alt?.successText ?? action.successText ?? `${action.label}已执行`);
      // 本人资料类操作（改登录名 / 改密）会改变会话信息：失效 ['me']，让顶栏账号与登录态即时刷新。
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      // closeOnSuccess：取消/作废这类终态操作，确认后直接关窗并刷新列表，不内嵌「执行结果」区块。
      if (action.closeOnSuccess) {
        onDone?.();
        onClose();
        return;
      }
      setResult(data ?? null);
      setResultTitle(alt?.resultTitle ?? action.resultTitle);
      // 有回显来源的设置类操作：重拉当前配置，下次打开弹窗即最新值
      if (action.defaultsFrom) void queryClient.invalidateQueries({ queryKey: ['ops-defaults', defaultsPath] });
      if (action.wonGateCheck) setWonGateRefresh((n) => n + 1);
      onDone?.();
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  };

  /**
   * 第二提交按钮：先校验表单，通过后带覆盖值提交。
   * 被覆盖值的字段跳过校验——如「提交上级审核」覆盖 to=escalate 时，不要求先选「最终结论」。
   */
  const submitAlt = async (): Promise<void> => {
    const alt = action.altSubmit;
    if (!alt) return;
    const overridden = new Set(Object.keys(alt.overrides ?? {}));
    const names = fields.map((f) => f.name).filter((n) => !overridden.has(n));
    try {
      if (names.length > 0) await form.validateFields(names);
    } catch {
      // 校验未通过：antd 已在对应字段下方给出提示
      return;
    }
    await submit(form.getFieldsValue() as Record<string, unknown>, alt);
  };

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

  // 联动候选需要当前表单值：任一字段变化即重算（只影响下拉候选与校验，不改变提交形状）
  const formValues = Form.useWatch([], form) as Record<string, unknown> | undefined;

  // 声明了 optionsFrom 的下拉字段（含「先选部门再选人员」级联）：弹窗打开时拉候选、切依赖清脏值、预填人员自动带部门
  const dynOptions = useOptionsFrom(fields, form, open, formValues);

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
      width={detailPath ? 900 : action.wonGateCheck ? 760 : fields.length > 3 ? 680 : 560}
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      title={action.label}
      okButtonProps={{ danger: action.danger }}
      footer={
        action.altSubmit
          ? [
              <Button key="cancel" onClick={onClose} disabled={loading}>
                取消
              </Button>,
              <Button key="ok" type="primary" danger={action.danger} loading={loading} onClick={() => form.submit()}>
                {action.submitText ?? '提交'}
              </Button>,
              <Button key="alt" loading={loading} onClick={() => void submitAlt()}>
                {action.altSubmit.text}
              </Button>,
            ]
          : undefined
      }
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
        {fields.map((f) => renderField(f, dynOptions[f.name], formValues, (name) => form.getFieldValue(name) as unknown))}
      </Form>
      {action.wonGateCheck ? (
        <WonGatePanel
          inquiryId={(() => {
            const n = Number(formValues?.inquiryId);
            return Number.isInteger(n) && n > 0 ? n : null;
          })()}
          pi={formValues?.pi as { name?: string; mime?: string; data?: string } | null | undefined}
          refreshToken={wonGateRefresh}
        />
      ) : null}

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 8 }} /> : null}
      {result !== undefined ? (
        <div style={{ marginTop: 12 }}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            {resultTitle ?? '执行结果'}
          </Typography.Text>
          <DataView data={result} />
        </div>
      ) : null}
    </Modal>
  );
}

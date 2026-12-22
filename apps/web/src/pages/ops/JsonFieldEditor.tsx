// 结构化「对象 / 数组」录入控件：替代原始 JSON 等宽文本框。
// 界面只出现中文标签与常规输入框 / 下拉框 / 数字框，提交给 Form 的值仍是原英文键对象或对象数组，
// 由 ActionModal 的 buildPayload 原样放进请求体（显示中文、提交原码）。
// 兼容 defaultsFrom / rowDefaults 预填进来的 JSON 字符串（先解析展示，用户编辑后输出对象/数组）。
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { Button, Input, InputNumber, Select, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import type { FieldDef, JsonSubFieldDef } from './types.js';

const isBlank = (v: unknown): boolean => v === undefined || v === null || v === '';

function toObj(v: unknown): Record<string, unknown> {
  if (typeof v === 'string') {
    try {
      const p: unknown = JSON.parse(v);
      if (p && typeof p === 'object' && !Array.isArray(p)) return p as Record<string, unknown>;
    } catch {
      // 非对象文本按空处理
    }
    return {};
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function toRowArr(v: unknown): Record<string, unknown>[] {
  let raw: unknown = v;
  if (typeof v === 'string') {
    try {
      raw = JSON.parse(v);
    } catch {
      raw = [];
    }
  }
  return Array.isArray(raw) ? raw.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x)) : [];
}

function SubInput({ sf, value, onChange }: { sf: JsonSubFieldDef; value: unknown; onChange: (v: unknown) => void }): ReactElement {
  if (sf.type === 'number') {
    return (
      <InputNumber
        style={{ width: '100%' }}
        value={isBlank(value) || Number.isNaN(Number(value)) ? undefined : Number(value)}
        onChange={(n) => onChange(n ?? undefined)}
        placeholder={sf.placeholder ?? '请输入数字'}
      />
    );
  }
  if (sf.type === 'select') {
    const opts = (sf.options ?? []).map((o) => ({ value: o, label: sf.optionLabels?.[o] ?? o }));
    return (
      <Select
        style={{ width: '100%' }}
        allowClear
        showSearch
        optionFilterProp="label"
        placeholder={sf.placeholder ?? '请选择'}
        options={opts}
        value={isBlank(value) ? undefined : String(value)}
        onChange={(v) => onChange(v)}
      />
    );
  }
  if (sf.type === 'textarea') {
    return <Input.TextArea rows={2} value={isBlank(value) ? '' : String(value)} onChange={(e) => onChange(e.target.value)} placeholder={sf.placeholder} />;
  }
  return <Input value={isBlank(value) ? '' : String(value)} onChange={(e) => onChange(e.target.value)} placeholder={sf.placeholder} />;
}

const GRID: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: 12, rowGap: 10 };
const SUB_LABEL: CSSProperties = { fontSize: 12, color: 'rgba(0,0,0,0.65)', marginBottom: 4 };

interface Props {
  def: FieldDef;
  value?: unknown;
  onChange?: (v: unknown) => void;
}

export function JsonFieldEditor({ def, value, onChange }: Props): ReactElement {
  const mode = def.jsonMode ?? 'fields';
  const subFields = def.jsonFields ?? [];

  // —— fields 模式：固定子字段，键名集合固定，无需本地镜像状态 ——
  const renderFields = (): ReactElement => {
    const obj = toObj(value);
    const emit = (next: Record<string, unknown>): void => {
      const clean: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(next)) if (!isBlank(v)) clean[k] = v;
      if (!def.required && Object.keys(clean).length === 0) onChange?.(undefined);
      else onChange?.(clean);
    };
    return (
      <div style={GRID}>
        {subFields.map((sf) => (
          <div key={sf.key}>
            <div style={SUB_LABEL}>{sf.label}{sf.required || def.required ? <span style={{ color: '#ff4d4f', marginLeft: 2 }}>*</span> : null}</div>
            <SubInput sf={sf} value={obj[sf.key]} onChange={(v) => emit({ ...obj, [sf.key]: v })} />
          </div>
        ))}
      </div>
    );
  };

  // —— kv 模式：键值对行（本地维护空键名草稿行，避免输入键名时行被吞掉） ——
  const [kvRows, setKvRows] = useState<{ id: number; k: string; v: string }[]>(() =>
    Object.entries(toObj(value)).map(([k, v], i) => ({ id: i + 1, k, v: v === null || v === undefined ? '' : String(v) })),
  );
  const seqRef = useRef(kvRows.length + 1);
  const lastKvObjRef = useRef<string>(JSON.stringify(toObj(value)));
  useEffect(() => {
    if (mode !== 'kv') return;
    const ser = JSON.stringify(toObj(value));
    if (ser !== lastKvObjRef.current) {
      lastKvObjRef.current = ser;
      setKvRows(Object.entries(toObj(value)).map(([k, v], i) => ({ id: i + 1, k, v: v === null || v === undefined ? '' : String(v) })));
    }
  }, [value, mode]);

  const commitKv = (next: { id: number; k: string; v: string }[]): void => {
    setKvRows(next);
    const out: Record<string, string> = {};
    for (const r of next) {
      const k = r.k.trim();
      if (k) out[k] = r.v;
    }
    lastKvObjRef.current = JSON.stringify(out);
    onChange?.(Object.keys(out).length > 0 ? out : undefined);
  };

  const renderKv = (): ReactElement => (
    <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: '10px 12px', background: '#fafafa' }}>
      {kvRows.length === 0 ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>暂未填写，点击下方「添加一项」补充</Typography.Text> : null}
      {kvRows.map((r) => (
        <div key={r.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 3fr) 32px', gap: 8, marginBottom: 8, alignItems: 'center' }}>
          <Input value={r.k} onChange={(e) => commitKv(kvRows.map((x) => (x.id === r.id ? { ...x, k: e.target.value } : x)))} placeholder="参数名称（中文）" />
          <Input value={r.v} onChange={(e) => commitKv(kvRows.map((x) => (x.id === r.id ? { ...x, v: e.target.value } : x)))} placeholder="参数内容" />
          <Button type="text" danger size="small" icon={<DeleteOutlined />} aria-label="删除本项" onClick={() => commitKv(kvRows.filter((x) => x.id !== r.id))} />
        </div>
      ))}
      <Button type="dashed" size="small" icon={<PlusOutlined />} onClick={() => commitKv([...kvRows, { id: seqRef.current++, k: '', v: '' }])}>
        添加一项
      </Button>
    </div>
  );

  // —— rows 模式：对象数组行式录入（每行一组中文子字段） ——
  const [rowsState, setRowsState] = useState<Record<string, unknown>[]>(() => toRowArr(value));
  const lastRowsRef = useRef<string>(JSON.stringify(toRowArr(value)));
  useEffect(() => {
    if (mode !== 'rows') return;
    const ser = JSON.stringify(toRowArr(value));
    if (ser !== lastRowsRef.current) {
      lastRowsRef.current = ser;
      setRowsState(toRowArr(value));
    }
  }, [value, mode]);

  const commitRows = (next: Record<string, unknown>[]): void => {
    setRowsState(next);
    const nonEmpty = next.filter((r) => Object.values(r).some((v) => !isBlank(v)));
    lastRowsRef.current = JSON.stringify(nonEmpty);
    onChange?.(nonEmpty.length > 0 ? nonEmpty : undefined);
  };

  const renderRows = (): ReactElement => (
    <div>
      {rowsState.length === 0 ? (
        <div style={{ marginBottom: 8, fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>尚未添加行，请点击下方「添加一行」逐行填写</div>
      ) : null}
      {rowsState.map((row, idx) => (
        <div key={idx} style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: 10, marginBottom: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>第 {idx + 1} 行</Typography.Text>
            <Button type="link" danger size="small" style={{ padding: 0 }} onClick={() => commitRows(rowsState.filter((_r, i) => i !== idx))}>
              删除本行
            </Button>
          </div>
          <div style={GRID}>
            {subFields.map((sf) => (
              <div key={sf.key}>
                <div style={SUB_LABEL}>{sf.label}{sf.required ? <span style={{ color: '#ff4d4f', marginLeft: 2 }}>*</span> : null}</div>
                <SubInput
                  sf={sf}
                  value={row[sf.key]}
                  onChange={(v) => commitRows(rowsState.map((r, i) => (i === idx ? { ...r, [sf.key]: v } : r)))}
                />
              </div>
            ))}
          </div>
        </div>
      ))}
      <Button type="dashed" size="small" icon={<PlusOutlined />} onClick={() => commitRows([...rowsState, {}])}>
        添加一行
      </Button>
    </div>
  );

  // —— tags 模式：编号 / 短码标签输入（回车或逗号分隔） ——
  const renderTags = (): ReactElement => {
    const arr = Array.isArray(value) ? value.map(String) : typeof value === 'string' && value.trim() ? value.split(/[,，\s]+/).filter(Boolean) : [];
    return (
      <Select
        mode="tags"
        style={{ width: '100%' }}
        open={false}
        placeholder={def.placeholder ?? '输入编号后按回车添加，可添加多个'}
        tokenSeparators={[',', '，', ' ']}
        value={arr}
        onChange={(vals: string[]) => {
          const list = vals
            .map((s) => s.trim())
            .filter(Boolean)
            .map((s) => (/^\d+$/.test(s) ? Number(s) : s));
          onChange?.(list.length ? list : undefined);
        }}
      />
    );
  };

  if (mode === 'kv') return renderKv();
  if (mode === 'rows') return renderRows();
  if (mode === 'tags') return renderTags();
  return renderFields();
}

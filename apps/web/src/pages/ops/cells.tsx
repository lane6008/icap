// 单元格渲染与状态语义：把后端原始值渲染为「中文列名 + 中文状态」的可读形态。
// 码值中文统一取自 ops/labels.ts（单一来源），本文件只负责颜色与渲染形态。
import { Space, Tag, Typography } from 'antd';
import type { CSSProperties, ReactNode } from 'react';
import { FIELD_VALUE_LABELS, FREE_TEXT_FIELDS, VALUE_LABELS, fieldLabel } from './labels.js';

/** Tag 默认 white-space: nowrap：列窄时会被裁掉或撑破列，故统一允许分行（与列表「一屏全列 + 超长自动分行」口径一致）。 */
const TAG_WRAP: CSSProperties = { whiteSpace: 'normal', wordBreak: 'break-word' };

const GREEN = new Set([
  'ok', 'active', 'approved', 'verified', 'success', 'sent', 'granted', 'pass', 'passed', 'live', 'up',
  'enabled', 'true', 'completed', 'complete', 'won', 's8', 'allow', 'normal', 'healthy', 'clean',
]);
const ORANGE = new Set([
  'pending', 'pending_review', 'degraded', 'review', 'ask', 'warn', 'warning', 'yellow',
  'manual_confirm', 'pending_pricing', 'submitted', 'unverified', 'medium', 'low_medium',
  'in_progress', 'running', 'draft', 'sample_only', 'sample', 'holiday', 'makeup', 'rest',
  'unprocessed', 'incomplete', 'price_fishing', 'freight', 'outside_target', 'region_review',
]);
const RED = new Set([
  'down', 'dead', 'failed', 'fail', 'rejected', 'denied', 'redline', 'lost', 'voided', 'blocked',
  'extreme', 'disabled', 'resigned', 'breached', 'high', 'error', 'expired', 'withdrawn', 'false',
  'spam', 'phishing', 'excluded_country', 'blacklisted',
]);
const BLUE = new Set(['info', 'commit', 'deep', 'quick', 'api', 'imap', 'webhook', 'playwright', 'ai']);

/** 优先级等数值型码值（本身是数字但属码值而非量值，须转中文）。 */
const PRIORITY_LABELS: Record<string, string> = {
  '1': '最高', '2': '很高', '3': '高', '4': '较高', '5': '普通', '6': '中低', '7': '低', '8': '很低', '9': '最低',
};

/** 取码值中文：字段级专用映射优先，其次全局兜底；自由文本字段不参与映射。
 *  key 缺失（如标量数组直接渲染）时仍走全局兜底，否则枚举值会整列直出英文。 */
function enumLabel(key: string | undefined, raw: string): string | undefined {
  if (key && FREE_TEXT_FIELDS.has(key)) return undefined;
  if (key === 'priority') return PRIORITY_LABELS[raw];
  const byField = key ? FIELD_VALUE_LABELS[key] : undefined;
  return byField?.[raw] ?? byField?.[raw.toLowerCase()] ?? VALUE_LABELS[raw] ?? VALUE_LABELS[raw.toLowerCase()];
}

/** 状态值 → 中文标签（优先列级 labels，其次全局兜底，缺省回落原始值以便发现未覆盖的新状态）。 */
export function statusLabel(v: string, labels?: Record<string, string>): string {
  return labels?.[v] ?? labels?.[v.toLowerCase()] ?? VALUE_LABELS[v] ?? VALUE_LABELS[v.toLowerCase()] ?? v;
}

export function statusColor(v: unknown): string | undefined {
  if (typeof v === 'boolean') return v ? 'green' : 'default';
  if (typeof v !== 'string') return undefined;
  const k = v.toLowerCase();
  if (GREEN.has(k)) return 'green';
  if (RED.has(k)) return 'red';
  if (ORANGE.has(k)) return 'orange';
  if (BLUE.has(k)) return 'blue';
  return undefined;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** 后端拼出的检测串（如 ok=true;warnings=1），不是码值也不是自由文本，单独转中文。 */
const CHECK_RE = /^ok=(true|false);warnings=(\d+)$/;
/** 自检明细里的 org=1 一类键值串。 */
const KV_CN = [ [/^org=(\d+)$/, '组织编号 $1'], [/^rule_prompt (.*)$/, '规则提示 $1'] ] as const;

/** ISO 时间戳 → 本地 `YYYY-MM-DD HH:mm`，其余原样。 */
export function formatDateLike(v: string): string {
  if (!ISO_RE.test(v)) return v;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 嵌套结构递归渲染：对象/对象数组直接 JSON 直出会把字段名暴露给业务用户，
 * 故按「中文标签 + 值」逐层展开；超过 3 层或超长数组回落为原文以便排错。
 */
function Nested({ v, depth }: { v: unknown; depth: number }) {
  if (depth >= 3) return <code style={{ fontSize: 12 }}>{JSON.stringify(v)}</code>;
  if (Array.isArray(v)) {
    if (v.length === 0) return <Typography.Text type="secondary">–</Typography.Text>;
    const shown = v.slice(0, 20);
    return (
      <Space direction="vertical" size={4} style={{ width: '100%' }}>
        {shown.map((x, i) => (
          <div key={i} style={{ borderLeft: '2px solid #f0f0f0', paddingLeft: 8 }}>
            {renderValue(x, undefined, undefined, undefined, depth + 1)}
          </div>
        ))}
        {v.length > shown.length && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>…共 {v.length} 条</Typography.Text>
        )}
      </Space>
    );
  }
  if (!isPlainObject(v)) return <>{renderValue(v, undefined, undefined, undefined, depth)}</>;
  const entries = Object.entries(v);
  if (entries.length === 0) return <Typography.Text type="secondary">–</Typography.Text>;
  return (
    <div style={{ display: 'grid', gap: 2 }}>
      {entries.map(([k, val]) => (
        <div key={k}>
          <Typography.Text type="secondary" style={{ fontSize: 12, marginRight: 6 }}>
            {fieldLabel(k)}
          </Typography.Text>
          <span style={{ fontSize: 12 }}>{renderValue(val, undefined, undefined, k, depth + 1)}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * 渲染一个单元格。
 * @param status  强制按状态 Tag 渲染（列定义 status: true）。
 * @param labels  本列专用码值中文（优先级最高）。
 * @param key     字段名，用于查 ops/labels.ts 的字段级映射与自由文本豁免。
 * @param depth   嵌套深度（内部递归用）。
 */
export function renderValue(
  v: unknown,
  status?: boolean,
  labels?: Record<string, string>,
  key?: string,
  depth = 0,
): ReactNode {
  if (v === null || v === undefined || v === '') return <Typography.Text type="secondary">–</Typography.Text>;
  if (typeof v === 'boolean') {
    const zh = labels?.[String(v)] ?? labels?.[v ? 'true' : 'false'];
    return <Tag color={v ? 'green' : 'default'} style={TAG_WRAP}>{zh ?? (v ? '是' : '否')}</Tag>;
  }
  if (typeof v === 'number') {
    const num = enumLabel(key, String(v));
    if (num) return <Tag style={TAG_WRAP}>{num}</Tag>;
    return String(v);
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return <Typography.Text type="secondary">–</Typography.Text>;
    if (v.every((x) => typeof x === 'string' || typeof x === 'number')) {
      // 逐项判定：短 ASCII  token 当码值试映，长短语（拦截原因、告警文本）保持原文；映射后去重
      const items: { text: string; raw: string; zh: boolean }[] = [];
      for (const x of v) {
        const s = String(x);
        const zh = labels?.[s] ?? (/^[A-Za-z0-9_ ./%+-]{1,24}$/.test(s) ? enumLabel(key, s) : undefined);
        const text = zh ?? s;
        if (!items.some((it) => it.text === text)) items.push({ text, raw: s, zh: Boolean(zh) });
      }
      if (items.some((it) => !it.zh && it.raw.length > 24)) {
        return (
          <div style={{ display: 'grid', gap: 2 }}>
            {items.map((it, i) => (
              <span key={i} style={{ fontSize: 12 }}>{it.text}</span>
            ))}
          </div>
        );
      }
      return (
        <Space wrap size={4}>
          {items.map((it, i) => (
            <Tag key={i} color={statusColor(it.raw)} style={TAG_WRAP}>
              {it.text}
            </Tag>
          ))}
        </Space>
      );
    }
    return <Nested v={v} depth={depth} />;
  }
  if (isPlainObject(v)) return <Nested v={v} depth={depth} />;
  const s = String(v);
  const check = s.match(CHECK_RE);
  if (check) {
    const n = Number(check[2]);
    return (
      <Tag color={check[1] === 'true' ? (n ? 'orange' : 'green') : 'red'} style={TAG_WRAP}>
        {check[1] === 'true' ? '检查通过' : '检查未通过'}
        {n ? ` · 告警 ${n} 条` : ' · 无告警'}
      </Tag>
    );
  }
  for (const [re, tpl] of KV_CN) {
    if (re.test(s)) return s.replace(re, tpl);
  }
  const zh = labels?.[s] ?? labels?.[s.toLowerCase()] ?? enumLabel(key, s);
  if (zh) return <Tag color={statusColor(s)} style={TAG_WRAP}>{zh}</Tag>;
  if (status) return <Tag color={statusColor(s)} style={TAG_WRAP}>{statusLabel(s)}</Tag>;
  return formatDateLike(s);
}

/** 列头/字段名中文（供 OpsPage 兜底与详情渲染复用）。 */
export { fieldLabel };

/**
 * 按「同行另一字段」决定配色的文本单元格（如「超时预警」列按等级字段着色）：
 * 文案是后端拼好的中文长句，不走码值映射，故只借用其色标；空值渲染为「–」。
 */
export function renderToned(v: unknown, tone: unknown): ReactNode {
  if (v === null || v === undefined || v === '') return <Typography.Text type="secondary">–</Typography.Text>;
  return (
    <Tag color={statusColor(tone)} style={TAG_WRAP}>
      {String(v)}
    </Tag>
  );
}

export function errText(e: unknown): string {
  const err = e as { message?: string; status?: number };
  if (err?.status === 403) return `无权执行（当前角色缺少该能力）：${err.message ?? '403'}`;
  if (err?.status === 401) return '会话失效，请重新登录。';
  if (err?.status === 409) return `冲突：${err.message ?? '状态不允许该操作'}`;
  return err?.message ?? '请求失败';
}

export { isPlainObject };

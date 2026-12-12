// 运行时探测：用 admin 会话逐个 GET specs 里的列表接口，收集返回字段名与枚举取值，
// 与 labels.ts 比对，报告仍会直出英文的字段名 / 码值。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const BASE = 'http://localhost:3001/api';
const DIR = 'e:/0-Qoder/0-ICAP/apps/web/src';
const src = readFileSync(DIR + '/pages/ops/labels.ts', 'utf8');
function obj(name) {
  const i = src.indexOf(`export const ${name}`);
  const a = src.indexOf('{', i);
  const b = src.indexOf('\n};', a);
  const body = src.slice(a, b) + '\n}';
  const prelude = src
    .slice(src.indexOf('/** 漏斗阶段码值'), src.indexOf('export const FIELD_VALUE_LABELS'))
    .replace(/: Record<string, string>/g, '');
  return new Function(prelude + 'return (' + body + ');')();
}
const FIELD_LABELS = obj('FIELD_LABELS');
const FVL = obj('FIELD_VALUE_LABELS');
const VALUE = obj('VALUE_LABELS');
// 与 labels.ts 的 fieldLabel 回落链保持一致：渠道/漏斗阶段键 + 队列状态键
const DIM = new Function(
  src
    .slice(src.indexOf('/** 漏斗阶段码值'), src.indexOf('export const FIELD_VALUE_LABELS'))
    .replace(/: Record<string, string>/g, '') +
    'return { ...CHANNEL_LABELS, ...FUNNEL_STAGES, pending: 1, running: 1, success: 1, failed: 1, dead: 1, blocked: 1, allowed: 1, archived: 1, won: 1, lost: 1, phishing: 1, spam: 1, price_fishing: 1, freight: 1 };',
)();
const setStart = src.indexOf('export const FREE_TEXT_FIELDS');
const FREE = new Set(new Function('return (' + src.slice(src.indexOf('new Set(', setStart) + 8, src.indexOf(']);', setStart) + 1) + ')')());
const han = (s) => /[\u4e00-\u9fff]/.test(s || '');
const flabel = (k) =>
  FIELD_LABELS[k] ?? FIELD_LABELS[k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())]?.replace('_', ' ') ?? (DIM[k] ? '占位中文' : null);
const vlabel = (f, v) => FVL[f]?.[v] ?? FVL[f]?.[String(v).toLowerCase()] ?? VALUE[v] ?? VALUE[String(v).toLowerCase()] ?? v;

// 收集 specs 里全部 path 字面量（含带占位符的详情路径）。
// 只对 GET 路径发真实请求：写接口（POST/PATCH/DELETE）用 GET 打会得到假 404，
// 改由 routecheck.mjs 与后端控制器路由表做静态核对（零副作用）。
function codeMask(s) {
  const m = new Uint8Array(s.length);
  let i = 0, quote = null, line = false, block = false;
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (quote) { if (c === '\\') { i += 2; continue; } if (c === quote) quote = null; i++; continue; }
    if (line) { if (c === '\n') line = false; i++; continue; }
    if (block) { if (c === '*' && n === '/') { block = false; i += 2; continue; } i++; continue; }
    if (c === '/' && n === '/') { line = true; i += 2; continue; }
    if (c === '/' && n === '*') { block = true; i += 2; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; i++; continue; }
    m[i] = 1; i++;
  }
  return m;
}
function objectText(s, m, idx) {
  let open = -1;
  for (let i = idx; i >= 0; i--) if (m[i] && s[i] === '{') { open = i; break; }
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (!m[i]) continue;
    if (s[i] === '{') depth++;
    else if (s[i] === '}') { depth--; if (depth === 0) return { open, text: s.slice(open, i + 1) }; }
  }
  return { open, text: s.slice(open) };
}
function methodOf(objText, before) {
  const bm = /method:\s*'(POST|PATCH|DELETE|PUT)'/.exec(before);
  if (bm) return bm[1];
  if (/\bcolumns\s*:|\browActions\s*:|\bneedsId\s*:|\bidLabel\s*:/.test(objText)) return 'GET';
  const mm = /method:\s*'(POST|PATCH|DELETE|PUT)'/.exec(objText);
  if (mm) return mm[1];
  return /submitText|fields:|confirm:|danger:|rowIdKey|bodyField/.test(objText) ? 'POST' : 'GET';
}
const paths = new Set();
const tplPaths = new Set();
const writePaths = new Set();
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = d + '/' + e.name;
    if (e.isDirectory()) walk(p);
    else if (/\.ts$/.test(e.name)) {
      const t = readFileSync(p, 'utf8');
      const m = codeMask(t);
      for (const mm of t.matchAll(/path:\s*'([^']+)'/g)) {
        const { open, text } = objectText(t, m, mm.index);
        const method = methodOf(text, t.slice(open, mm.index));
        if (method !== 'GET') { writePaths.add(`${method} ${mm[1]}`); continue; }
        (mm[1].includes(':') ? tplPaths : paths).add(mm[1]);
      }
    }
  }
})(DIR + '/nav/specs');
// 手工补充的只读 GET 路径（写接口不在此探测）
const EXTRA = [
  '/guardrail/audit/export?limit=60',
  '/guardrail/risk-gate',
  '/ingest/raw?limit=30',
];

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
console.log('login', login.status, cookie ? 'cookie-ok' : 'NO-COOKIE');

const keyValues = new Map();
const addKV = (k, v) => {
  if (!keyValues.has(k)) keyValues.set(k, new Set());
  if (v !== undefined) keyValues.get(k).add(v);
};
const walkData = (node, key) => {
  // 字段名一律登记，值可为 boolean/number/null（此前只在字符串值时登记，漏掉布尔/数值列）
  if (key) addKV(key, null);
  if (node === null || node === undefined) return;
  if (Array.isArray(node)) { node.forEach((x) => walkData(x, key)); return; }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      addKV(k, null);
      walkData(v, k);
    }
    return;
  }
  if (typeof node === 'string' && key) {
    if (/^[A-Za-z][A-Za-z0-9_%-]{1,30}$/.test(node) && !/\s/.test(node)) addKV(key, node);
  }
};

const failed = [];
const fetched = new Map();
async function grab(p) {
  try {
    const res = await fetch(BASE + p, { headers: { cookie } });
    if (!res.ok) { failed.push(`${p} -> ${res.status}`); return; }
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('json')) return;
    const json = await res.json();
    fetched.set(p, json);
    walkData(json, null);
  } catch (e) {
    failed.push(`${p} !! ${e.message}`);
  }
}
for (const p of [...EXTRA, ...[...paths].sort()]) await grab(p);
// 第二遍：详情路径用列表首行主键填充占位符
for (const tpl of [...tplPaths].sort()) {
  const base = tpl.split('/:')[0];
  const hit = [...fetched.keys()].find((k) => k.split('?')[0] === base);
  const rows = hit ? fetched.get(hit) : null;
  const first = Array.isArray(rows) ? rows[0] : Array.isArray(rows?.items) ? rows.items[0] : null;
  if (!first) { failed.push(`${tpl} -> 无可用主键`); continue; }
  let p = tpl;
  for (const m of tpl.matchAll(/:([A-Za-z0-9_]+)/g)) {
    const key = m[1];
    const v = first[key] ?? first.id ?? first.inquiryId ?? first.userId ?? first.rawId;
    if (v === undefined) { p = ''; break; }
    p = p.replace(m[0], String(v));
  }
  if (p) await grab(p);
}

const badKey = [];
const badVal = [];
for (const [k, vals] of keyValues) {
  if (FREE.has(k)) continue;
  if (!han(flabel(k) ?? '')) badKey.push(`${k}  (${[...vals].slice(0, 3).join(',')})`);
  if (/(hash|token|secret|path|url|uri|digest|trace|key|password|salt|_no|_id|id)$/i.test(k)) continue;
  if (/phone|email|subject|body|name|title|text|note|reason|message|content/i.test(k)) continue;
  for (const v of vals) if (v !== null && !han(vlabel(k, v))) badVal.push(`${k}.${v}`);
}
console.log('=== 接口失败/无权限 ===');
failed.forEach((x) => console.log(x));
const report =
  `=== 响应字段名无中文映射（${badKey.length}）===\n` +
  badKey.sort().join('\n') +
  `\n=== 响应码值未映射（${badVal.length}）===\n` +
  badVal.sort().join('\n') +
  `\n=== 接口失败/无权限（${failed.length}）===\n` +
  failed.join('\n') +
  `\n=== 写接口（不在此探测，交 routecheck.mjs 静态核对）：${writePaths.size} 条 ===\n` +
  [...writePaths].sort().join('\n') +
  '\n';
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/apiprobe.out.txt', report, 'utf8');
console.log('DONE key=' + badKey.length + ' val=' + badVal.length + ' failed=' + failed.length);

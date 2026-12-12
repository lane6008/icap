// 校验：数据库各表 character 列的取值，是否能被 labels.ts 映射为中文。
// 输出「映射后仍为纯 ASCII」的 (表.列, 取值)，作为补映射的清单。
import { readFileSync } from 'node:fs';

const src = readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/ops/labels.ts', 'utf8');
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
const FIELD_VALUE_LABELS = obj('FIELD_VALUE_LABELS');
const VALUE_LABELS = obj('VALUE_LABELS');
const FIELD_LABELS = obj('FIELD_LABELS');
const setStart = src.indexOf('export const FREE_TEXT_FIELDS');
const FREE = new Set(new Function('return (' + src.slice(src.indexOf('new Set(', setStart) + 8, src.indexOf(']);', setStart) + 1) + ')')());

function valueLabel(field, raw) {
  const v = String(raw);
  const byField = field ? FIELD_VALUE_LABELS[field] : undefined;
  return byField?.[v] ?? byField?.[v.toLowerCase()] ?? VALUE_LABELS[v] ?? VALUE_LABELS[v.toLowerCase()] ?? v;
}
const han = (s) => /[\u4e00-\u9fff]/.test(s);

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const cols = await ownerPool.query(
  `SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema='public' AND data_type LIKE 'character%' AND table_schema NOT IN ('pg_catalog','information_schema')
    ORDER BY table_name, ordinal_position`);
const bad = [];
const noLabel = new Set();
for (const c of cols.rows) {
  const col = c.column_name;
  if (FREE.has(col)) continue;
  if (/(_id$|^id$|phone|email|whatsapp|hash|token|secret|path|url|uri|digest|trace|key$|password|salt|_no$)/i.test(col)) continue;
  const r = await ownerPool.query(`SELECT DISTINCT ${col} AS v FROM ${c.table_name} LIMIT 30`);
  const vals = r.rows.map((x) => x.v).filter((x) => x != null && String(x).length <= 40);
  for (const v of vals) {
    const out = valueLabel(col, v);
    if (!han(out)) bad.push(`${c.table_name}.${col} = ${v}  ->  ${out}`);
  }
  if (!FIELD_LABELS[col] && !FIELD_LABELS[col.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase())]) {
    if (r.rows.length) noLabel.add(col);
  }
}
console.log('=== 值未映射为中文（' + bad.length + ' 项）===');
bad.forEach((x) => console.log(x));
console.log('=== 列名无 FIELD_LABELS（' + noLabel.size + ' 项）===');
console.log([...noLabel].sort().join('\n'));
await ownerPool.end();

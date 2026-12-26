// 统计 schema_dump.json 结构指标（供 SDD §7.1 / 技术栈行对齐）
import { readFileSync } from 'node:fs';
const s = JSON.parse(readFileSync('e:/0-Qoder/0-ICAP/.selftest/schema_dump.json', 'utf8'));
console.log('keys:', Object.keys(s));
const len = (k) => (Array.isArray(s[k]) ? s[k].length : typeof s[k] === 'object' ? Object.keys(s[k]).length : s[k]);
for (const k of Object.keys(s)) console.log(k, '=', len(k));
if (s.columns?.length) {
  console.log('columns_total =', s.columns.length);
  console.log('commented_columns =', s.columns.filter((c) => c.comment).length);
}
if (s.tables?.length) console.log('tables_total =', s.tables.length);

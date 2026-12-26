// 能力点双向对账：实库能力点 vs 路由声明 vs 文档 §8.2 —— 找出"有定义无入口""有入口无定义""文档漏写"
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = process.env.ICAP_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const api = readFileSync(`${ROOT}/.selftest/api_inventory.out.txt`, 'utf8');
const perm = readFileSync(`${ROOT}/.selftest/perm_inventory.out.txt`, 'utf8');
const sdd = readFileSync(`${ROOT}/docs/ICAP_SDD_V2.2.md`, 'utf8').split(/\r?\n/);

// 1) 路由声明的能力点
const routeCaps = new Set();
for (const m of api.matchAll(/\[cap:\s*([^\]]+)\]/g)) {
  for (const c of m[1].split(/[+,\/\s]+/)) if (/^[\w:]+$/.test(c) && c.includes(':')) routeCaps.add(c);
}
// 2) 实库能力点（perm_inventory 的 `code | allow=` 行）
const dbCaps = new Set();
for (const m of perm.matchAll(/^([a-z][\w:]+) \| allow=/gm)) dbCaps.add(m[1]);
// 3) SDD §8.2 表格中的能力点（第一列反引号内）
const a = sdd.findIndex((l) => /^### 8\.2/.test(l));
const b = sdd.findIndex((l, i) => i > a && /^### 8\.3|^## 9\./.test(l));
const docCaps = new Set();
for (const l of sdd.slice(a, b < 0 ? sdd.length : b)) {
  const m = l.match(/^\|\s*`?([a-z][\w:]+)`?\s*\|\s*\d+\s*\|\s*\d+\s*\|/);
  if (m) docCaps.add(m[1]);
}
const O = [];
O.push(`routeCaps=${routeCaps.size} dbCaps=${dbCaps.size} docCaps=${docCaps.size}`);
const only = (x, y, label) => { const d = [...x].filter((c) => !y.has(c)); if (d.length) O.push(`${label}: ${d.sort().join(' ')}`); else O.push(`${label}: (none)`); };
only(dbCaps, routeCaps, 'DB 有能力点但无路由声明');
only(routeCaps, dbCaps, '路由声明能力点但 DB 未定义');
only(docCaps, dbCaps, 'SDD §8.2 有但 DB 无');
only(dbCaps, docCaps, 'DB 有但 SDD §8.2 未列');
writeFileSync(`${ROOT}/.selftest/cap_recon.txt`, O.join('\n') + '\n', 'utf8');
console.log('done');

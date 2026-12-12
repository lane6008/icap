// 静态核对 specs 中：①列表列是否都有中文列名；②select 选项是否能映射成中文。
import { readFileSync, readdirSync } from 'node:fs';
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
const han = (s) => /[\u4e00-\u9fff]/.test(s || '');
const label = (k) => FIELD_LABELS[k] ?? FIELD_LABELS[k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())]?.replace('_', ' ') ?? null;
const vlabel = (f, v) => FVL[f]?.[v] ?? FVL[f]?.[String(v).toLowerCase()] ?? VALUE[v] ?? VALUE[String(v).toLowerCase()] ?? null;

const files = [];
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = d + '/' + e.name;
    if (e.isDirectory()) walk(p);
    else if (/\.ts$/.test(e.name)) files.push(p);
  }
})(DIR + '/nav');

// 收集 specs 里导出的数组常量（options: STAGES 之类）
const consts = new Map();
for (const f of files) {
  const t = readFileSync(f, 'utf8');
  for (const m of t.matchAll(/(?:export )?const (\w+)\s*=\s*\[([\s\S]*?)\];/g)) {
    const vals = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    if (vals.length) consts.set(m[1], vals);
  }
}

const missingCol = [];
const missingOpt = [];
for (const f of files) {
  if (/menu\.ts$/.test(f)) continue; // 菜单项 key 不是表格列
  const t = readFileSync(f, 'utf8');
  const tag = f.split('/').pop();
  // 列定义：{ key: 'xx', label: 'yy' } 或 { key: 'xx' }
  for (const m of t.matchAll(/\{\s*key:\s*'([^']+)'((?:[^{}]|\{[^{}]*\})*)\}/g)) {
    const key = m[1];
    const rest = m[2];
    const lm = /label:\s*'([^']*)'/.exec(rest);
    if (!lm) { if (!han(label(key) ?? '')) missingCol.push(`${tag} 列 ${key}：无 label 且 FIELD_LABELS 缺`); continue; }
    if (!han(lm[1]) && lm[1] !== key) missingCol.push(`${tag} 列 ${key}：label="${lm[1]}" 非中文`);
    if (lm[1] === key && !han(label(key) ?? '')) missingCol.push(`${tag} 列 ${key}：label 与 key 同名且无映射`);
  }
  // select 字段：{ name: 'x', type: 'select', options: ... }
  for (const m of t.matchAll(/\{\s*name:\s*'([^']+)'[^{}]*type:\s*'select'[^{}]*\}/g)) {
    const name = m[1];
    let opts = null;
    const lit = /options:\s*\[([\s\S]*?)\]/.exec(m[0]);
    const ref = /options:\s*(\w+)/.exec(m[0]);
    if (lit) opts = [...lit[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    else if (ref) opts = consts.get(ref[1]) ?? null;
    if (!opts) { missingOpt.push(`${tag} select ${name}：取不到 options（动态注入？）`); continue; }
    const bad = opts.filter((o) => !han(vlabel(name, o) ?? ''));
    if (bad.length) missingOpt.push(`${tag} select ${name}：未映射 ${bad.join(',')}`);
  }
}
console.log(`=== 列名非中文（${missingCol.length}）===`);
missingCol.forEach((x) => console.log(x));
console.log(`=== select 选项未映射（${missingOpt.length}）===`);
missingOpt.forEach((x) => console.log(x));

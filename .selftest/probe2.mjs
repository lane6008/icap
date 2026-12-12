// 直接按 labels.ts 的解析链验证若干 (字段, 值) 是否会命中中文。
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
const FVL = obj('FIELD_VALUE_LABELS');
const VALUE = obj('VALUE_LABELS');
const setStart = src.indexOf('export const FREE_TEXT_FIELDS');
const FREE = new Set(
  new Function('return (' + src.slice(src.indexOf('new Set(', setStart) + 8, src.indexOf(']);', setStart) + 1) + ')')(),
);
const probes = [
  ['redlines', 'sanctioned'],
  ['redlines', 'embargo'],
  ['redlines', 'denied_party'],
  ['highRiskClauses', 'O/A'],
  ['paymentRiskAsk', 'medium'],
];
for (const [k, v] of probes) {
  const free = FREE.has(k);
  const hit = free ? null : FVL[k]?.[v] ?? VALUE[v] ?? null;
  console.log(`${k}.${v} -> free=${free} 命中=${hit}`);
}

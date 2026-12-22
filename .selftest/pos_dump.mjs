// 递归导出 .pos 思维导图全部节点标题（含层级深度），用于取 V1.4 编号↔名称映射
import { readFileSync, writeFileSync } from 'node:fs';
const ROOT = 'e:/0-Qoder/0-ICAP';
const file = process.argv[2] ?? 'docs/ICAP系统设计思维导图V1.4.pos';
const out = process.argv[3] ?? '.selftest/pos_v14_nodes.txt';
const j = JSON.parse(readFileSync(`${ROOT}/${file}`, 'utf8'));
const O = [];
const walk = (n, d) => {
  if (!n || typeof n !== 'object') return;
  if (typeof n.title === 'string') {
    const t = n.title.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (t) O.push(`${'  '.repeat(d)}${t}`);
    d += 1;
  }
  for (const k of Object.keys(n)) if (typeof n[k] === 'object') walk(n[k], d);
};
walk(j, 0);
writeFileSync(`${ROOT}/${out}`, O.join('\n') + '\n', 'utf8');
console.log('nodes=' + O.length);

// 解析 .pos 思维导图结构：输出顶层键、各深度节点的 style 样例与完整树，供 V2.0 复用同源样式。
// 运行：node .selftest/pos_inspect.mjs <文件路径>
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2] || 'e:/0-Qoder/0-ICAP/docs/ICAP系统设计思维导图V1.4.pos';
const j = JSON.parse(readFileSync(file, 'utf8'));
const d = j.diagram;
const out = [];
out.push(`顶层键: ${Object.keys(j).join(', ')}`);
out.push(`diagram 键: ${Object.keys(d).join(', ')}`);
out.push(`elements 键: ${Object.keys(d.elements).join(', ')}`);
out.push(`elements.title: ${JSON.stringify(d.elements.title)}`);
out.push(`elements.structure: ${d.elements.structure}  root: ${d.elements.root}`);
out.push(`theme(raw): ${JSON.stringify(d.theme ?? null).slice(0, 600)}`);
out.push('');

const styleByDepth = new Map();
let count = 0;
function walk(node, depth) {
  count++;
  const key = String(depth);
  if (!styleByDepth.has(key)) styleByDepth.set(key, []);
  if (styleByDepth.get(key).length < 3) {
    styleByDepth.get(key).push({ id: node.id, title: (node.title || '').slice(0, 40), style: node.style, lineStyle: node.lineStyle, callout: node.callout, extra: Object.keys(node).filter((k) => !['parent', 'callout', 'lineStyle', 'children', 'style', 'id', 'title'].includes(k)) });
  }
  (node.children || []).forEach((c) => walk(c, depth + 1));
}
out.push('== 节点总数（不含 root）与按深度样式样例 ==');
(d.elements.children || []).forEach((c) => walk(c, 1));
out.push(`count=${count}`);
for (const [k, v] of styleByDepth) {
  out.push(`\n-- depth ${k} --`);
  for (const s of v) out.push(JSON.stringify(s));
}
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/pos_inspect.out.txt', out.join('\n') + '\n', 'utf8');
console.log(`nodes=${count} depths=${styleByDepth.size} -> .selftest/pos_inspect.out.txt`);

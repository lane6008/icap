// SDD/UTM 文档中的三级编号语义核对：逐处打印「文档写法」与「menu.ts 权威标题」，人工判读是否错位
const fs = await import('node:fs').then((m) => m);
const ROOT = 'e:/0-Qoder/0-ICAP';
const mt = fs.readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');
const map = new Map();
for (const m of mt.matchAll(/\{\s*code:\s*'(M\d+-\d+-\d+)',\s*title:\s*'([^']+)'/g)) map.set(m[1], m[2]);
const target = process.argv[2] ?? `${ROOT}/docs/ICAP_SDD_V2.1.md`;
const lines = fs.readFileSync(target, 'utf8').split(/\r?\n/);
const out = [];
let inL3List = false;
lines.forEach((l, i) => {
  if (l.startsWith('### 3.4')) inL3List = true;
  if (l.startsWith('### 3.5')) inL3List = false;
  if (inL3List) return;
  for (const m of l.matchAll(/\bM\d+-\d+-\d+\b/g)) {
    const auth = map.get(m[0]);
    if (!auth) {
      out.push(`${i + 1}| ${m[0]} | 编号不存在于 menu.ts | 行: ${l.trim().slice(0, 60)}`);
      continue;
    }
    // 语义比对：权威标题的头部（取到第一个括号/分隔符）是否出现在同一行里
    const head = auth.split(/[（(：:/、·\s~]/)[0].slice(0, 6);
    if (head.length >= 2 && l.includes(head)) continue;
    const ctx = l.slice(m.index + m[0].length, m.index + m[0].length + 40);
    out.push(`${i + 1}| ${m[0]} | 文档: ${ctx.trim()} | 权威: ${auth}`);
  }
});
fs.writeFileSync(`${ROOT}/.selftest/doc_l3_audit.txt`, `mismatches=${out.length}\n${out.join('\n')}\n`, 'utf8');
console.log('mismatches=', out.length, '-> .selftest/doc_l3_audit.txt');

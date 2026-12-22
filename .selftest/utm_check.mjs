// 校验 UTM 手册：行数 + 罕见/扩展汉字 + 已知可疑词
import fs from 'node:fs';
const p = process.argv[2] ?? 'docs/ICAP_UTM_V2.1.md';
const s = fs.readFileSync(p, 'utf8');
const lines = s.split(/\r?\n/);
console.log('lines=' + lines.length, 'chars=' + s.length);
const re = /[\u3400-\u4dbf]|[\u{20000}-\u{2a6df}]|[熍溧溷]|能刀|同事实习|扇扫/gu;
let hit = 0;
lines.forEach((l, i) => {
  const m = l.match(re);
  if (m) {
    hit++;
    console.log((i + 1) + ' [' + m.join(',') + ']: ' + l.trim().slice(0, 130));
  }
});
console.log('hitlines=' + hit);
// 编号合法性：文中出现的 M\d+-\d+(-\d+)? 必须存在于菜单事实源
const menu = fs.readFileSync('apps/web/src/nav/menu.ts', 'utf8');
const legal = new Set();
for (const m of menu.matchAll(/\b(M\d{1,2}(?:-\d{1,2}){1,2})(?!-)\b/g)) legal.add(m[1]);
for (const m of menu.matchAll(/key:\s*'(M\d+)'/g)) legal.add(m[1]);
const bad = new Map();
for (const m of s.matchAll(/\b(M\d{1,2}(?:-\d{1,2}){1,2})(?!-)\b/g)) {
  if (!legal.has(m[1])) bad.set(m[1], (bad.get(m[1]) ?? 0) + 1);
}
console.log('illegalCodes=' + [...bad.entries()].map(([k, v]) => k + '×' + v).join(' ') || 'illegalCodes=0');
// 页面索引行数核对
const idx = lines.filter((l) => /^\| M\d+-\d+ \| /.test(l.trim()));
console.log('pageIndexRows=' + idx.length);

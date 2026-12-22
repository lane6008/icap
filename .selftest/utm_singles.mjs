// 罕见字启发式：统计全文 CJK 字符频次，列出只出现一次的字符及其上下文，用于发现转写错字
import fs from 'node:fs';
const p = process.argv[2] ?? 'docs/ICAP_UTM_V2.0.md';
const s = fs.readFileSync(p, 'utf8');
const freq = new Map();
for (const ch of s) if (/[\u4e00-\u9fff]/.test(ch)) freq.set(ch, (freq.get(ch) ?? 0) + 1);
const singles = [...freq].filter(([, n]) => n === 1).map(([c]) => c);
console.log('totalDistinct=' + freq.size, 'singles=' + singles.length);
const lines = s.split(/\r?\n/);
const out = [];
for (const c of singles) {
  const i = lines.findIndex((l) => l.includes(c));
  out.push(c + ' @' + (i + 1) + ' | ' + lines[i].trim().slice(Math.max(0, lines[i].indexOf(c) - 22), lines[i].indexOf(c) + 22));
}
fs.writeFileSync('.selftest/utm_singles.txt', out.join('\n'), 'utf8');
console.log(out.join('\n'));

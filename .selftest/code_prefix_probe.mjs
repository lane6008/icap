// 一次性探针：列出 menu.ts 中以编号开头的 desc，核对是否等于自身 code（决定渲染前缀是否会重复）。
import fs from 'node:fs';
const src = fs.readFileSync('apps/web/src/nav/menu.ts', 'utf8');
const lines = src.split(/\r?\n/);
let lastCode = null;
let n = 0;
lines.forEach((l, i) => {
  const c = l.match(/^\s*code:\s*'(M[\d-]+)'/);
  if (c) lastCode = c[1];
  const d = l.match(/^\s*desc:\s*'(M\d{1,2}(?:-\d{1,2})?)\s/);
  if (d) {
    n++;
    console.log(`${i + 1}: descCode=${d[1]} ownCode=${lastCode} same=${d[1] === lastCode}`);
  }
});
console.log(`total_desc_with_code_prefix=${n}`);
// 一级模块 desc 是否也带编号前缀（模块无 code 字段，lastCode 会串到上一个叶子）
const mods = [...src.matchAll(/key:\s*'M\d+',[\s\S]{0,400}?desc:\s*'([^']{0,30})/g)].map((m) => m[1]);
console.log('module_desc_heads=', JSON.stringify(mods.slice(0, 12)));

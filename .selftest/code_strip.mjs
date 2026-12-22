// 一次性改造脚本（本次页面编号收敛）：
//  1) 去掉 menu.ts 中所有 desc 开头的编号前缀（编号改由渲染层统一加，避免重复）；
//  2) 删除 eyebrow 字段行（该字段仅承载「编号 + 模块名」，页面不再渲染）；
//  3) 打印仍残留在 desc 文本中间的编号（这些是跨页指引，需改为中文名）。
import fs from 'node:fs';
const P = 'apps/web/src/nav/menu.ts';
let src = fs.readFileSync(P, 'utf8');
const before = src;

// 1) desc 开头的编号前缀
let stripped = 0;
src = src.replace(/(desc:\s*')M\d{1,2}(?:-\d{1,2})?\s+/g, (m) => {
  stripped++;
  return m.replace(/M\d{1,2}(?:-\d{1,2})?\s+/, '');
});

// 2) eyebrow 行
let eyebrowLines = 0;
src = src.replace(/^[ \t]*eyebrow:\s*'[^']*',\r?\n/gm, (m) => {
  eyebrowLines++;
  return '';
});

if (src !== before) fs.writeFileSync(P, src);
console.log(`desc_prefix_stripped=${stripped} eyebrow_lines_removed=${eyebrowLines}`);

// 3) 残留：文本中间的编号引用（跨页指引）
const residue = [...src.matchAll(/.{0,40}M\d{1,2}(?:-\d{1,2})?(?:-\d{1,2})?.{0,40}/g)]
  .map((m) => m[0])
  .filter((s) => !/^\s*code:/.test(s) && !/key:\s*'M\d+'/.test(s) && !/^\s*\/\//.test(s) && !/title:\s*'/.test(s));
console.log('residue_lines=' + residue.length);
for (const r of [...new Set(residue)]) console.log('  · ' + r.trim());

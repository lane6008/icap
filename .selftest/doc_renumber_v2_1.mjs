// V2.0 → V2.1 文档编号换算：先把「已退役的事件委托页」等历史语义 sentinel 化（不参与轮换），
// 再按 menu.ts V2.1 数组序做 M6 页内序号顺延（06→03、03→04、04→05、05→06，含三级号）。
// 运行：node .selftest/doc_renumber_v2_1.mjs <src.md> <dst.md>
import { readFileSync, writeFileSync } from 'node:fs';

const [, , src, dst] = process.argv;
if (!src || !dst) {
  console.error('usage: node doc_renumber_v2_1.mjs <src.md> <dst.md>');
  process.exit(1);
}
let t = readFileSync(src, 'utf8');

// 1) 历史语义固定：这些 M6-06 指「原事件委托页」，不得随轮换变成 M6-03
const FIX = [
  ['原 M6-06「事件委托」已退役', '原「事件委托」页已退役'],
  ['（原 M6-06 载体', '（原「事件委托」页载体'],
  ['M3-04 ~ M3-07 / M6-06', 'M3-04 ~ M3-07 / 原「事件委托」页'],
  ['（M6-06 已退役，0071 存量并入 M6-10 台账）', '（原「事件委托」页已退役，0071 存量并入 M6-10 台账）'],
  ['编号复用退役的 M6-06 空号', '编号曾复用退役空号（V2.1 已按数组序归位）'],
  ['~~（原 M6-06）~~', '~~（原「事件委托」页）~~'],
  ['M6-06 编号现已被「线索等级规则」复用（见上）', 'V2.0 曾让「线索等级规则」临时复用 M6-06 空号，V2.1 起按导航顺序归位为 M6-03'],
  ['~~M6-06~~ | 事件委托（已退役并入 M6-10）', '~~原「事件委托」页~~ | 事件委托（已退役并入 M6-10）'],
  // 斜杠缩写与区间写法不会被上面的逐号正则命中，按语义显式换算
  ['M6-01/03 载体', 'M6-01/04 载体'],
  ['M6-01/03/09', 'M6-01/04/09'],
  ['M6-03~06', '⟦RANGE0306⟧'], // 指背调/分派/超时/线索等级四页集合，V2.1 仍是 M6-03~06
];
for (const [from, to] of FIX) {
  if (!t.includes(from)) continue;
  t = t.split(from).join(to);
}

// 2) M6 页内序号顺延（二级号与三级号同步）：用不可出现在正文的占位符避免链式替换
const FIN = { '§A§': 3, '§B§': 4, '§C§': 5, '§D§': 6 };
const mapped = { 6: '§A§', 3: '§B§', 4: '§C§', 5: '§D§' }; // 旧 → 占位
t = t.replace(/\bM6-0([3456])(-\d{2})?\b/g, (_m, d, f = '') => `M6-${mapped[Number(d)]}${f}`);
t = t.replace(/M6-(§[ABCD]§)(-\d{2})?/g, (_m, tok, f = '') => `M6-0${FIN[tok]}${f}`);
t = t.split('⟦RANGE0306⟧').join('M6-03~06');

writeFileSync(dst, t, 'utf8');
const left = [...t.matchAll(/\bM6-0[1-9]|M6-10\b/g)].length;
console.log(`-> ${dst}  M6 引用 ${left} 处（换算后）`);

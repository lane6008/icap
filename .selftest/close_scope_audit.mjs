// 静态复核：每个声明了 closeOnSuccess 的 ActionDef，究竟被挂到哪里 ——
// 弹窗型（actions / rowActions / ListDef.actions）才生效；页面内表单型（PageSpec.forms → ActionFormCard）没有窗，声明是死配置。
// 做法：先扫出 closeOnSuccess 所在对象块的常量名（const X = {...}）或字面量归属的 list/page 键名，
// 再在所有 specs 文件里找该常量的引用处属于 forms / actions / rowActions 哪一种。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'e:/0-Qoder/0-ICAP/apps/web/src/nav/specs';
const files = readdirSync(DIR).filter((f) => /\.ts$/.test(f));
const src = new Map(files.map((f) => [f, readFileSync(join(DIR, f), 'utf8')]));

/** 从 idx 反向找它所属对象的 '{'。 */
function openBraceOf(text, idx) {
  let depth = 0;
  for (let i = idx; i >= 0; i--) {
    const c = text[i];
    if (c === '}') depth++;
    else if (c === '{') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** 找出声明 closeOnSuccess 的对象所属的常量名（就近向前最近一个 `const NAME` 或 `NAME: ActionDef =`）。 */
function ownerName(text, idx) {
  const before = text.slice(0, idx);
  const m = [...before.matchAll(/(?:export\s+)?const\s+([A-Z0-9_]+)\s*[:=]/g)];
  if (m.length === 0) return null;
  // 也可能是数组里的内联对象（无 const）：此时用 closeOnSuccess 之后最近的 key: '...' 定位
  return m[m.length - 1][1];
}

/** 内联对象（无 const）：从 closeOnSuccess 向前找同对象内的 key: 'xxx'。 */
function inlineKey(text, idx) {
  const back = text.slice(Math.max(0, idx - 1200), idx);
  const m = [...back.matchAll(/key:\s*'([^']+)'/g)];
  return m.length ? m[m.length - 1][1] : null;
}

const declared = [];
for (const [f, text] of src) {
  const lines = text.split('\n');
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/closeOnSuccess/.test(lines[i]) && !/^\s*\/\//.test(lines[i])) {
      const open = openBraceOf(text, offset + lines[i].indexOf('closeOnSuccess'));
      const name = open >= 0 ? ownerName(text, open) : null;
      declared.push({
        file: f,
        line: i + 1,
        name,
        inlineKey: name ? null : inlineKey(text, offset + lines[i].indexOf('closeOnSuccess')),
        label: (text.slice(Math.max(0, open - 400), open + 400).match(/label:\s*'([^']+)'/) || [])[1] ?? '?',
      });
    }
    offset += lines[i].length + 1;
  }
}

/** 判定某个常量的引用形态：在它每次出现的位置上，向前找最近的一个 forms:/actions:/rowActions: 数组开关键字。 */
function usageKinds(name) {
  const found = new Set();
  for (const [f, text] of src) {
    const re = new RegExp(`\\b${name}\\b`, 'g');
    for (const m of text.matchAll(re)) {
      if (/closeOnSuccess/.test(text.slice(m.index, m.index + name.length + 1))) continue;
      const before = text.slice(0, m.index);
      let best = null;
      for (const k of ['forms', 'actions', 'rowActions', 'pageActions']) {
        const at = before.lastIndexOf(`${k}:`);
        if (at > 0 && (!best || at > best.at)) best = { k, at };
      }
      // 开关键字必须在引用之前且相距不远（避免跨段落误判）
      if (best && m.index - best.at < 4000) found.add(`${best.k}@${f}`);
      else found.add(`其他引用@${f}`);
    }
  }
  return found;
}

console.log('声明 closeOnSuccess 的动作共 ' + declared.length + ' 处，归属判定：\n');
for (const d of declared) {
  const who = d.name ?? `(内联 key=${d.inlineKey})`;
  const u = d.name ? usageKinds(d.name) : null;
  const where = u && u.size ? [...u].join(', ') : '未找到数组引用（内联对象或经 spread 复用）';
  const flag = u && u.size && [...u].every((x) => x.startsWith('forms')) ? '⚠ 页面内表单·声明无效' : '✓';
  console.log(`${flag} ${d.file}:${d.line}  ${who}  「${d.label}」  → ${where}`);
}

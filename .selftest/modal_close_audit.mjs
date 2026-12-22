// 静态清点：扫 apps/web/src/nav/specs/*.ts 与 pages/ops/*.tsx 里的 ActionDef 字面量，
// 判定哪些是「经 ActionModal 弹窗执行」且「成功后无结果可看却仍不关窗」的漏声明项。
// 解析方式：定位每个 path: '...' 出现处 → 向前找配对的 '{'、向后找配对 '}' 得到所属对象块 → 按对象起始去重。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIRS = ['e:/0-Qoder/0-ICAP/apps/web/src/nav/specs', 'e:/0-Qoder/0-ICAP/apps/web/src/pages/ops'];
const files = DIRS.flatMap((d) => readdirSync(d).filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => join(d, f)));

/** 从 idx 反向找它所属对象的 '{'（遇 '}' 加深，depth 归零时遇到的 '{' 即所属块起点）。 */
function openBraceOf(src, idx) {
  let depth = 0;
  for (let i = idx; i >= 0; i--) {
    const c = src[i];
    if (c === '}') depth++;
    else if (c === '{') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}
/** 从 idx 处的 '{' 正向找配对的 '}'。 */
function closeBraceOf(src, idx) {
  let depth = 0;
  for (let i = idx; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return src.length - 1;
}

const has = (block, re) => re.test(block);
const rows = [];
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');
  const seen = new Set();
  for (const m of src.matchAll(/path:\s*[`']/g)) {
    const head = src.slice(Math.max(0, m.index - 120), m.index);
    if (/apiGet|apiPost|fetch|href|to=|navigate/.test(head)) continue;
    const open = openBraceOf(src, m.index);
    if (open < 0) continue;
    const close = closeBraceOf(src, open);
    const block = src.slice(open, close + 1);
    // 只保留 ActionDef 形态：顶层有 key: 或 label: + submitText/danger/confirm/method 之一；排除列表定义与字段定义
    if (/^\s*columns: \[|lists: \[|\bname: '/m.test(block) && !/submitText:/.test(block)) continue;
    if (!/(^|[{,\s])key:\s*'/m.test(block)) continue;
    if (!/label:\s*'/.test(block)) continue;
    if (seen.has(open)) continue;
    seen.add(open);

    const grab = (re) => (block.match(re)?.[1] ?? '').trim();
    const key = grab(/(^|[{,\s])key:\s*'([^']*)'/);
    const label = grab(/label:\s*'([^']*)'/);
    const method = grab(/method:\s*'([A-Z]+)'/);
    const apiPath = grab(/path:\s*'([^']*)'/) || grab(/path:\s*`([^`]*)`/);
    const fieldCount = [...block.matchAll(/\{\s*name:\s*'/g)].length;
    const flags = {
      direct: has(block, /\bdirect:\s*true/),
      component: has(block, /\bcomponent:\s*'/),
      comingSoon: has(block, /\bcomingSoon:/),
      exportPath: has(block, /\bexportPath:/),
      altSubmit: has(block, /\baltSubmit:/),
      resultTitle: has(block, /\bresultTitle:/),
      closeOnSuccess: has(block, /\bcloseOnSuccess:\s*true/),
      goto: has(block, /\bgoto:/),
    };
    const line = src.slice(0, open).split('\n').length;
    rows.push({ file: file.split(/[\\/]/).pop(), line, key, label, method, apiPath, fieldCount, ...flags });
  }
}

// 只留经弹窗执行（非 direct / component / comingSoon / exportPath / goto）
const modal = rows.filter((r) => !r.direct && !r.component && !r.comingSoon && !r.exportPath && !r.goto);
const fmt = (r) =>
  `${r.file}:${String(r.line).padEnd(5)} ${r.key.padEnd(22)} ${r.label.padEnd(14)} ${(r.method || 'POST').padEnd(6)} fields=${String(r.fieldCount).padEnd(2)} ` +
  `close=${r.closeOnSuccess ? 'Y' : 'n'} res=${r.resultTitle ? 'Y' : 'n'} alt=${r.altSubmit ? 'Y' : 'n'} detail=${r.apiPath}`;

console.log(`共 ${rows.length} 个动作对象，其中经弹窗执行 ${modal.length} 个\n`);
console.log('=== A. 弹窗动作全表 ===');
modal.forEach((r) => console.log(fmt(r)));

console.log('\n=== B. 疑点：无 resultTitle、未声明 closeOnSuccess、且看起来是终态（删除/取消/作废/撤销/释放/回收/退单/停用/清空/重置/归档/关闭/退出/移除）===');
const TERMINAL = /(删除|取消|作废|撤销|释放|回收|退单|停用|离职|清空|重置|归档|关闭|退出|移除|解封|拉黑|停用)/;
modal
  .filter((r) => !r.closeOnSuccess && !r.resultTitle && TERMINAL.test(r.label))
  .forEach((r) => console.log(fmt(r)));

console.log('\n=== C. 疑点：弹窗动作 0 字段（只有确认文案，看完结果没意义）===');
modal.filter((r) => r.fieldCount === 0 && !r.closeOnSuccess).forEach((r) => console.log(fmt(r)));

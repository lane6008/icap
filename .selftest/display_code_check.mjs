// V2.1 显示口径体检：找出「会渲染给人看」的文案里残留的功能模块编号。
// 口径：编号只允许出现在结构性位置——二级菜单顶部（一级号）、页头说明开头（二级号）、页头下功能点编号条（三级号）、
//       规则页小节卡头（三级号，与编号条同源，走 RuleSection 的 no 属性）；
//       其余 UI 文案（列表 note、表单提示、按钮、message、弹窗正文）一律用中文页面名，不带编号。
// 运行：node .selftest/display_code_check.mjs
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'e:/0-Qoder/0-ICAP';
const DIRS = [join(ROOT, 'apps/web/src')];
// menu.ts 的编号是事实源（编号条/页头从这里取），不参与本体检。
const SKIP = new Set([join(ROOT, 'apps/web/src/nav/menu.ts')]);
const DISPLAY_KEY_RE = /\b(note|label|title|placeholder|text|description|message|okText|cancelText|extra|children|content)\b\s*[:=]/;
const JSX_TEXT_RE = />[^<>{}\n]*\bM\d{1,2}-\d{2}\b/;
const TPL_RE = /`[^`\n]*\bM\d{1,2}-\d{2}\b[^`\n]*`/;

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.turbo'].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(tsx|ts)$/.test(e.name) && !SKIP.has(p)) acc.push(p);
  }
  return acc;
}
const hits = [];
for (const d of DIRS.filter((x) => statSync(x).isDirectory())) {
  for (const f of walk(d)) {
    readFileSync(f, 'utf8')
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (!/\bM\d{1,2}-\d{2}\b/.test(line)) return;
        const t = line.trim();
        if (/^(\/\/|\*|\/\*)/.test(t)) return; // 源码注释不渲染
        // 结构性编号位：RuleSection 的 no="M6-01-01"、key/code 属性——剔掉后再判正文案
        const body = line.replace(/\b(no|code|key)="[^"]*"/g, '').replace(/key=\{[^}]*\}/g, '');
        if (!/\bM\d{1,2}-\d{2}\b/.test(body)) return;
        const isDisplay =
          DISPLAY_KEY_RE.test(body.trim()) || JSX_TEXT_RE.test(body) || TPL_RE.test(body) || /message\.(success|error|warning|info)\(/.test(body.trim());
        if (isDisplay) hits.push(`${f.replace(`${ROOT}/`, '').replace(/\\/g, '/')}:${i + 1}  ${t.slice(0, 150)}`);
      });
  }
}
writeFileSync(join(ROOT, '.selftest/display_code_check.out.txt'), `显示文案残留编号 ${hits.length} 处\n${hits.join('\n')}\n`, 'utf8');
console.log('display-code-hits=', hits.length);

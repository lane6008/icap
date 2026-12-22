// 导出每个二级页面的真实区块（按 OpsPage DOM 顺序：stats → forms → actions → lists → raw），
// 供三级功能点补全作底稿。运行：node .selftest/page_blocks.cjs  →  .selftest/page_blocks.txt
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const ROOT = 'e:/0-Qoder/0-ICAP';
const exts = ['.ts', '.tsx'];
const orig = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (parent && parent.filename && /src/.test(parent.filename) && request.startsWith('.')) {
    const base = path.resolve(path.dirname(parent.filename), request);
    const cands = request.endsWith('.js')
      ? [base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'), base]
      : [...exts.map((e) => base + e), path.join(base, 'index.ts'), path.join(base, 'index.tsx'), base];
    for (const p of cands) {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    }
  }
  return orig.call(this, request, parent, ...rest);
};
require.extensions['.ts'] = require.extensions['.tsx'] = (mod, filename) => {
  const src = fs.readFileSync(filename, 'utf8').replace(/import\.meta/g, '({ env: {} })');
  const out = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  mod._compile(out, filename);
};

const { PAGE_SPECS } = require(path.join(ROOT, 'apps/web/src/nav/pages.ts'));

const out = [];
const keys = Object.keys(PAGE_SPECS).sort();
for (const k of keys) {
  const s = PAGE_SPECS[k];
  out.push(`### ${k}`);
  if (s.stats) out.push(`  [stats] ${s.stats.items.map((i) => i.label).join(' | ')}`);
  for (const f of s.forms ?? []) out.push(`  [form] ${f.key} ${f.label}`);
  for (const a of s.actions ?? []) out.push(`  [action] ${a.key} ${a.label}${a.component ? ' (component=' + a.component + ')' : ''}${a.comingSoon ? ' (二期)' : ''}`);
  (s.lists ?? []).forEach((l, i) => {
    out.push(`  [list#${i + 1}] ${l.title}${l.note ? ' — ' + l.note.slice(0, 30) : ''}`);
    for (const a of l.rowActions ?? []) out.push(`      · row ${a.key} ${a.label}`);
    if (l.detail) out.push(`      · detail ${l.detail.label}`);
    for (const d of l.details ?? []) out.push(`      · detail ${d.label}`);
  });
  (s.raw ?? []).forEach((p, i) => out.push(`  [raw#${i + 1}] ${p.title}`));
  out.push('');
}
out.push('TOTAL spec keys =', String(keys.length));
fs.writeFileSync(path.join(ROOT, '.selftest/page_blocks.txt'), out.join('\n'), 'utf8');
console.log('written', keys.length);

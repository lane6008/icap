// 校验「模块编号只出现在两处说明文字开头」这条排版纪律（静态门，可重跑）。
// 断言：
//  A) 渲染层只有 AppLayout 的 sub-desc 与 FeaturePage 的 lead 两处使用 .desc-code；
//  B) 旧编号渲染点（sub-code / icap-title-code / eyebrow / 功能卡 .code / document.title 带编号）已彻底移除；
//  C) menu.ts 中不再存在以编号开头的 desc，且 eyebrow 字段已删；
//  D) apps/web/src 的 ts/tsx 中除注释与 code/key 数据字段外，不存在编号字面量（即页面文案不硬编码编号）。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'apps/web/src';
const walk = (d, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|css)$/.test(e.name)) out.push(p);
  }
  return out;
};
const files = walk(ROOT);
const read = (p) => fs.readFileSync(p, 'utf8');

const fails = [];
// A) .desc-code 只允许两处
const descCodeSites = [];
for (const p of files) {
  const src = read(p);
  const n = (src.match(/className="desc-code"/g) || []).length;
  if (n) descCodeSites.push(`${p}:${n}`);
}
if (descCodeSites.length !== 2) fails.push(`A desc-code 渲染点应为 2 处，实际 ${descCodeSites.length} → ${descCodeSites.join(', ')}`);
const expectSites = ['layout/AppLayout.tsx', 'pages/FeaturePage.tsx'];
for (const s of expectSites) if (!descCodeSites.some((x) => x.includes(s.replace('\\', '/').split('/').pop()))) fails.push(`A 缺少 ${s} 的 desc-code 渲染`);

// B) 旧点位清零
const banned = [
  [/sub-code/, 'sub-code（二级导航项编号）'],
  [/icap-title-code/, 'icap-title-code（页面标题编号）'],
  [/\bitem\.eyebrow\b|\bmodule\.eyebrow\b/, 'eyebrow 渲染'],
  [/document\.title[\s\S]{0,120}\$\{leaf\.code\}/, '浏览器标签带编号'],
  [/className="code"/, '功能卡编号 .code'],
];
for (const p of files) {
  const src = read(p);
  for (const [re, label] of banned) if (re.test(src)) fails.push(`B ${p} 仍存在 ${label}`);
}

// C) menu.ts desc 不再以编号开头，eyebrow 字段已删
const menu = read('apps/web/src/nav/menu.ts');
const badDesc = (menu.match(/desc:\s*'M\d/g) || []).length;
if (badDesc) fails.push(`C menu.ts 仍有 ${badDesc} 条 desc 以编号开头`);
if (/eyebrow/.test(menu)) fails.push('C menu.ts 仍保留 eyebrow 字段');
// 两处说明文字必须真的取编号（不允许硬编码字符串）
if (!/<span className="desc-code">\{module\.key\}<\/span>/.test(read('apps/web/src/layout/AppLayout.tsx'))) fails.push('C AppLayout 未从 module.key 取一级编号');
if (!/<span className="desc-code">\{item\.code\}<\/span>/.test(read('apps/web/src/pages/FeaturePage.tsx'))) fails.push('C FeaturePage 未从 item.code 取二级编号');

// D) 页面文案不硬编码编号（排除注释行与 code/key 数据字段）
let visible = 0;
for (const p of files) {
  if (p.endsWith('menu.ts')) continue; // 数据源本身保留 code 字段
  read(p)
    .split(/\r?\n/)
    .forEach((l, i) => {
      const t = l.trim();
      if (!/M\d{1,2}-\d/.test(t)) return;
      if (/^(\/\/|\/\*|\*)/.test(t)) return;
      if (/code:\s*'M|key:\s*'M|targetRoute|taskCode|sourceRef/.test(t)) return;
      visible++;
      fails.push(`D 可见文案残留编号 ${p}:${i + 1}: ${t.slice(0, 70)}`);
    });
}

console.log(`descCodeSites=${descCodeSites.join(' | ')} menuBadDesc=${badDesc} visibleCodeLines=${visible} fails=${fails.length}`);
for (const f of fails) console.log('  ✗ ' + f);
process.exit(fails.length ? 1 : 0);

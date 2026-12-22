// 核对文档页面索引（UTM §9.2 / SDD §5.x 页面表）是否覆盖 menu.ts 的 64 个二级页面
const fs = await import('node:fs').then((m) => m);
const ROOT = 'e:/0-Qoder/0-ICAP';
const mt = fs.readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');
const pages = new Map();
for (const m of mt.matchAll(/\bcode:\s*'(M\d+-\d+)',\s*\n\s*title:\s*'([^']+)'/g)) pages.set(m[1], m[2]);
const target = process.argv[2] ?? `${ROOT}/docs/ICAP_UTM_V2.1.md`;
const lines = fs.readFileSync(target, 'utf8').split(/\r?\n/);
let inIdx = false;
const seen = new Set();
for (const l of lines) {
  if (/^## 9\.2 |^### 5\./.test(l)) inIdx = true;
  if (/^## 9\.3 /.test(l)) inIdx = false;
  const m = l.match(/^\|\s*(M\d+-\d+)\s*\|/u);
  if (m) seen.add(m[1]);
}
const missing = [...pages.keys()].filter((c) => !seen.has(c));
const extra = [...seen].filter((c) => !pages.has(c));
fs.writeFileSync(
  `${ROOT}/.selftest/page_index_audit.txt`,
  `file=${target.split('/').pop()}\nmenuPages=${pages.size} docRows=${seen.size}\nmissing=${missing.length} ${missing.join(' ')}\nextra=${extra.length} ${extra.join(' ')}\n`,
  'utf8',
);
console.log('menuPages=', pages.size, 'docRows=', seen.size, 'missing=', missing.length, 'extra=', extra.length);

// 导出 menu.ts 中 status='planned' 的三级功能点（规划中清单权威源）
const fs = await import('node:fs').then((m) => m);
const ROOT = 'e:/0-Qoder/0-ICAP';
const mt = fs.readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');
const out = [];
for (const m of mt.matchAll(/\{\s*code:\s*'(M\d+-\d+-\d+)',\s*title:\s*'([^']+)',\s*status:\s*'planned'\s*\}/g)) {
  out.push(`${m[1]} ${m[2]}`);
}
const plannedPages = [...mt.matchAll(/\bcode:\s*'(M\d+-\d+)',\s*title:\s*'([^']+)'[\s\S]{0,400}?status:\s*'planned'/g)];
fs.writeFileSync(
  `${ROOT}/.selftest/planned_list.txt`,
  `plannedFeatures=${out.length}\n${out.join('\n')}\n\nplannedPageMatches=${plannedPages.length}\n${plannedPages.map((p) => `${p[1]} ${p[2]}`).join('\n')}\n`,
  'utf8',
);
console.log('plannedFeatures=', out.length);

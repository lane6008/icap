// V2.1 显示改造：M6 规则页 RuleKit 小节号从位置号（01/02…）换成完整三级功能点编号（M6-0X-0Y），
// 与页头「功能点编号条」同源（编号事实源仍是 nav/menu.ts 的 features 顺序）。
// 运行：node .selftest/apply_rulekit_codes_v2_1.cjs [--apply]
const fs = require('node:fs');
const path = require('node:path');
const ROOT = 'e:/0-Qoder/0-ICAP';
const APPLY = process.argv.includes('--apply');
const PANELS = {
  'apps/web/src/pages/FilterRulesPanel.tsx': 'M6-01',
  'apps/web/src/pages/DedupRulesPanel.tsx': 'M6-02',
  'apps/web/src/pages/LeadLevelRulesPanel.tsx': 'M6-03',
  'apps/web/src/pages/DiligenceRulesPanel.tsx': 'M6-04',
  'apps/web/src/pages/AssignRulesPanel.tsx': 'M6-05',
};
let total = 0;
for (const [rel, leaf] of Object.entries(PANELS)) {
  const f = path.join(ROOT, rel);
  const src = fs.readFileSync(f, 'utf8');
  const out = src.replace(/\bno="(\d{2})"/g, (_m, n) => {
    total++;
    return `no="${leaf}-${n}"`;
  });
  const count = (src.match(/\bno="\d{2}"/g) || []).length;
  if (APPLY) fs.writeFileSync(f, out, 'utf8');
  console.log(rel, 'sections=', count);
}
console.log(APPLY ? 'applied total=' : 'total=', total);

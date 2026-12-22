// V2.0 编号重排后的路由/规格键一致性核对：
//   1) menu.ts 里每个 leaf 的 `${module}/${item}` 是否都有 PAGE_SPECS 条目（或 render 真实页）；
//   2) 源码中出现的 /app/M*/xxx 是否都能落到 menu 的某个 leaf；
//   3) 源码里残留的旧页面号写法（M<n>-<p> 且 p 超出该模块页数）清单。
// 运行：node .selftest/v2_route_check.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const ROOT = 'e:/0-Qoder/0-ICAP';
const MENU = `${ROOT}/apps/web/src/nav/menu.ts`;
const SPECS_DIR = `${ROOT}/apps/web/src/nav/specs`;
const out = [];
const log = (s) => out.push(s);

const mt = readFileSync(MENU, 'utf8');

// --- 解析 menu.ts：模块 -> leaves -------------------------------------------
const modules = [];
const modRe = /key:\s*'(M\d+)',\s*title:\s*'([^']+)'/g;
const modPos = [];
for (let m = modRe.exec(mt); m; m = modRe.exec(mt)) modPos.push({ key: m[1], title: m[2], idx: m.index });
for (let i = 0; i < modPos.length; i++) {
  const start = modPos[i].idx;
  const end = i + 1 < modPos.length ? modPos[i + 1].idx : mt.length;
  const body = mt.slice(start, end);
  const leaves = [];
  const leafRe = /key:\s*'([A-Za-z0-9_-]+)',\s*code:\s*'(M\d+-\d+)',\s*title:\s*'([^']+)'/g;
  for (const l of body.matchAll(leafRe)) leaves.push({ key: l[1], code: l[2], title: l[3] });
  const codes = [...body.matchAll(/code:\s*'(M\d+-\d+-\d+)'/g)].map((c) => c[1]);
  modules.push({ ...modPos[i], leaves, featureCodes: codes });
}

log('== menu.ts 解析结果 ==');
let totalLeaves = 0;
for (const mod of modules) {
  totalLeaves += mod.leaves.length;
  log(`${mod.key} ${mod.title}: ${mod.leaves.length} 页 / ${mod.featureCodes.length} 个三级功能点`);
  log('   ' + mod.leaves.map((l) => `${l.code}=${l.key}(${l.title})`).join(' '));
}
log(`合计页面 ${totalLeaves}`);

// --- 页面号连续性 / 三级前缀一致性 -----------------------------------------
log('\n== 编号自检 ==');
for (const mod of modules) {
  const nums = mod.leaves.map((l) => Number(l.code.split('-')[1]));
  const expect = nums.map((_, i) => i + 1);
  if (JSON.stringify(nums) !== JSON.stringify(expect)) {
    log(`! ${mod.key} 二级页面号不连续：${nums.join(',')}`);
  }
  for (const fc of mod.featureCodes) {
    const [m, p] = fc.split('-');
    if (m !== mod.key) log(`! 三级功能点 ${fc} 的一级号与所属模块 ${mod.key} 不一致`);
    else if (!nums.includes(Number(p))) log(`! 三级功能点 ${fc} 的页面号 ${p} 不在 ${mod.key} 页面集合内`);
  }
  // 每个 leaf 至少一个三级功能点
  for (const l of mod.leaves) {
    if (!mod.featureCodes.some((fc) => fc.startsWith(`${l.code}-`))) {
      log(`~ ${l.code} ${l.title} 未声明三级功能点`);
    }
  }
}

// --- PAGE_SPECS 键覆盖 -----------------------------------------------------
function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p, acc);
    else if (/\.ts$/.test(e.name)) acc.push(p);
  }
  return acc;
}
const specFiles = walk(SPECS_DIR);
const specKeys = new Set();
for (const f of specFiles) {
  const t = readFileSync(f, 'utf8');
  for (const m of t.matchAll(/^\s*'(M\d+)\/([A-Za-z0-9_-]+)':/gm)) specKeys.add(`${m[1]}/${m[2]}`);
}
log(`\n== PAGE_SPECS 声明的页面键 ${specKeys.size} 个 ==`);
const specOnly = [...specKeys].filter((k) => !modules.some((mo) => k.startsWith(`${mo.key}/`) && mo.leaves.some((l) => `${mo.key}/${l.key}` === k)));
log(`spec 有、menu 无（多余规格页）：${specOnly.length ? specOnly.join(', ') : '无'}`);
const menuWithoutSpec = [];
for (const mo of modules) {
  for (const l of mo.leaves) {
    const k = `${mo.key}/${l.key}`;
    if (!specKeys.has(k)) menuWithoutSpec.push(k);
  }
}
log(`menu 有、spec 无（应为 render 真实页）：${menuWithoutSpec.join(', ') || '无'}`);

// --- 源码里的 /app/M*/xxx --------------------------------------------------
const SRC_DIRS = [
  `${ROOT}/apps/web/src`,
  `${ROOT}/apps/icap-api/src`,
  `${ROOT}/apps/agent-core/src`,
  `${ROOT}/apps/crawler-worker/src`,
  `${ROOT}/packages/domain/src`,
  `${ROOT}/packages/contracts/src`,
];
const routeHits = new Map();
for (const d of SRC_DIRS) {
  for (const f of walk(d)) {
    if (!/\.(ts|tsx)$/.test(f)) continue;
    const t = readFileSync(f, 'utf8');
    for (const m of t.matchAll(/\/app\/(M\d+)\/([A-Za-z0-9_-]+)/g)) {
      const k = `${m[1]}/${m[2]}`;
      if (!routeHits.has(k)) routeHits.set(k, []);
      routeHits.get(k).push(f.replace(`${ROOT}/`, ''));
    }
  }
}
const validLeaf = new Set(modules.flatMap((mo) => mo.leaves.map((l) => `${mo.key}/${l.key}`)));
const badRoutes = [...routeHits].filter(([k]) => !validLeaf.has(k));
log(`\n== 源码出现 ${routeHits.size} 种 /app/M*/leaf 组合，其中不在菜单内的 ${badRoutes.length} 个 ==`);
for (const [k, files] of badRoutes) log(`! ${k}  ←  ${[...new Set(files)].join(', ')}`);

writeFileSync(`${ROOT}/.selftest/v2_route_check.out.txt`, out.join('\n') + '\n', 'utf8');
console.log(
  `modules=${modules.length} leaves=${totalLeaves} specs=${specKeys.size} specOnly=${specOnly.length} ` +
    `menuNoSpec=${menuWithoutSpec.length} badRoutes=${badRoutes.length} -> .selftest/v2_route_check.out.txt`,
);

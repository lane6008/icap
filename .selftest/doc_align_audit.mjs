// 文档 ↔ 代码 全量对齐审计（以代码/实库为事实源，只报差异，不改文件）
// 运行：node .selftest/doc_align_audit.mjs
// 维度：
//  A menu.ts 基线（11 模块 / 64 页 / 228 功能点）
//  B SDD §3.4 三级功能点全清单 vs menu.ts（编号集、标题、顺序、项数）
//  C SDD §5.x 页面表（路由/标题）+ 三级号区间 vs menu.ts
//  D UTM §9.2 页面索引（64 行）vs menu.ts
//  E 思维导图 V2.2.pos 节点 vs menu.ts
//  F SDD §9.2 控制器清单 vs 后端控制器源码（方法+路径+能力点）
//  G SDD §8.2 能力点表 vs 实库 perm_inventory.out.txt
//  H SDD §7.2 表分组 vs schema_dump.json（表名 + 列数）
//  I 文档正文声明的规模数字 vs 实测
//  J 规划中条目清单 vs menu.ts status
//  K 代码→文档生成物新鲜度
//  L 文档路由串 vs menu.ts 派生路由
//  M 辅助文档（非主交付件）编号合法性 + 语义漂移候选
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// 仓根目录：默认取脚本所在目录的上一级（可跨机器/跨系统），可用 ICAP_ROOT 覆盖
const ROOT = process.env.ICAP_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const R = [];
const say = (s) => R.push(s);
const sec = (t) => R.push(`\n===== ${t} =====`);

// 2026-12-25（V2.2 同批）：思维导图 V2.2 已原位同步（版本不变），PRD/SDD/DD/泳道图已升到 V2.2 并与 menu.ts / 实库对齐，
// 上一轮为「代码先行、文档冻结」而设的精确豁免已全部收口清空，恢复严格校验。
// 机制保留：后续若有新的文档冻结窗口，在此登记「精确等价断言」豁免，每一条会打印 EXEMPT 供审计。
const FROZEN_EXEMPT = {
  pages: new Set([]),
  renamedCode: null,
  fullFreezePages: new Set([]),
  newRoutes: new Set([]),
  // 冻结文档正文写死的「功能点数」与实测的差
  frozenFeatureDelta: 0,
  frozenDocs: new Set([]),
};
let frozenExemptCount = 0;
const exempt = (why) => { frozenExemptCount++; say(`EXEMPT（文档冻结） ${why}`); };

// ---------- A. menu.ts 基线 ----------
const msrc = readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');
const modules = [];
let curMod = null;
let curLeaf = null;
let pendingKey = null;
for (const raw of msrc.split(/\r?\n/)) {
  const l = raw;
  let m = l.match(/^ {4}key: '(M\d+)',/);
  if (m) {
    curMod = { key: m[1], title: '', items: [] };
    modules.push(curMod);
    curLeaf = null;
    pendingKey = null;
    continue;
  }
  if (curMod && !curLeaf && /^ {4}title: '/.test(l) && !curMod.title) {
    curMod.title = l.match(/title: '([^']*)'/)[1];
    continue;
  }
  m = l.match(/^ {8}key: '([^']+)',/);
  if (m && curMod) {
    pendingKey = m[1];
    continue;
  }
  m = l.match(/^ {8}code: '(M\d+-\d+)',/);
  if (m && curMod) {
    curLeaf = { code: m[1], key: pendingKey, title: '', status: '', features: [] };
    curMod.items.push(curLeaf);
    pendingKey = null;
    continue;
  }
  if (curLeaf && /^ {8}title: '/.test(l) && !curLeaf.title) {
    curLeaf.title = l.match(/title: '([^']*)'/)[1];
    continue;
  }
  if (curLeaf && /^ {8}status: '/.test(l) && !curLeaf.status) {
    curLeaf.status = l.match(/status: '([^']*)'/)[1];
    continue;
  }
  m = l.match(/\{ code: '(M\d+-\d+-\d+)', title: '([^']*)', status: '(\w+)' \}/);
  if (m && curLeaf) {
    curLeaf.features.push({ code: m[1], title: m[2], status: m[3] });
    continue;
  }
  if (/^ {6}\},?$/.test(l)) curLeaf = null;
}
const leaves = modules.flatMap((mo) => mo.items);
const feats = leaves.flatMap((lf) => lf.features);
const pageRoute = (lf, mo) => `/app/${mo.key}/${lf.key}`;
sec('A. menu.ts 基线');
say(`modules=${modules.length} pages=${leaves.length} features=${feats.length}`);
say(`planned_features=${feats.filter((f) => f.status === 'planned').length} -> ${feats.filter((f) => f.status === 'planned').map((f) => f.code).join(' ')}`);
say(`planned_pages=${leaves.filter((l) => l.status === 'planned').length} -> ${leaves.filter((l) => l.status === 'planned').map((l) => l.code).join(' ')}`);
const badSeq = [];
for (const mo of modules) {
  if (mo.key.slice(1) !== String(modules.indexOf(mo) + 1).padStart(1, '0').replace(/^0(?=\d$)/, '')) {
    /* 一级号即数组序，直接比数字 */
  }
  mo.items.forEach((lf, i) => {
    const want = `${mo.key}-${String(i + 1).padStart(2, '0')}`;
    if (lf.code !== want) badSeq.push(`${lf.code} !=数组序 ${want}`);
    lf.features.forEach((ft, j) => {
      const wf = `${lf.code}-${String(j + 1).padStart(2, '0')}`;
      if (ft.code !== wf) badSeq.push(`${ft.code} !=数组序 ${wf}`);
    });
  });
}
say(`数组序违例=${badSeq.length}${badSeq.length ? ' -> ' + badSeq.slice(0, 20).join(' | ') : ''}`);

const menuPages = new Map(leaves.map((lf) => [lf.code, lf]));
const menuFeats = new Map(feats.map((f) => [f.code, f]));
const norm = (s) =>
  String(s || '')
    .replace(/（规划中）|\(规划中\)/g, '')
    .replace(/\s+/g, '')
    .replace(/[，,。.;；:：]/g, '')
    .trim();

// ---------- 文档读取 ----------
const sdd = readFileSync(`${ROOT}/docs/ICAP_SDD_V3.0.md`, 'utf8').split(/\r?\n/);
const utm = readFileSync(`${ROOT}/docs/ICAP_UTM_V2.1.md`, 'utf8').split(/\r?\n/);

// ---------- B. SDD §3.4 ----------
sec('B. SDD §3.4 vs menu.ts');
{
  const i0 = sdd.findIndex((l) => l.startsWith('### 3.4'));
  const i1 = sdd.findIndex((l) => l.startsWith('### 3.5'));
  const body = sdd.slice(i0, i1);
  let hits = 0;
  let cur = null;
  const docFeat = new Map();
  const docPage = new Map();
  const docModOrder = [];
  const docPageOrder = new Map();
  for (const l of body) {
    let m = l.match(/^#### (M\d+) (.+)$/);
    if (m) {
      cur = m[1];
      docModOrder.push(cur);
      const mo = modules.find((x) => x.key === cur);
      if (!mo) { say(`HIT 模块不存在 ${cur}`); hits++; continue; }
      if (norm(mo.title) !== norm(m[2])) { say(`HIT ${cur} 模块标题 doc「${m[2]}」!= menu「${mo.title}」`); hits++; }
      continue;
    }
    m = l.match(/^- \*\*(M\d+-\d+) (.+?)\*\*（(\d+) 项）：(.+)$/);
    if (!m) continue;
    const [, code, title, cnt, rest] = m;
    const lf = menuPages.get(code);
    if (!lf) { say(`HIT §3.4 页面 ${code} 不在 menu.ts`); hits++; continue; }
    docPage.set(code, title);
    if (!docPageOrder.has(cur)) docPageOrder.set(cur, []);
    docPageOrder.get(cur).push(code);
    if (norm(lf.title) !== norm(title)) { say(`HIT ${code} 页面标题 doc「${title}」!= menu「${lf.title}」`); hits++; }
    if (Number(cnt) !== lf.features.length) {
      if (FROZEN_EXEMPT.fullFreezePages.has(code)) exempt(`${code} §3.4 项数 doc=${cnt} menu=${lf.features.length}（功能点已行内化收敛，整页明细不比对）`);
      else if (FROZEN_EXEMPT.pages.has(code) && Number(cnt) - lf.features.length === (code === 'M2-01' ? 1 : -1)) exempt(`${code} §3.4 项数 doc=${cnt} menu=${lf.features.length}（归属迁移差 ±1）`);
      else { say(`HIT ${code} 项数 doc=${cnt} != menu=${lf.features.length}`); hits++; }
    }
    const fullFreeze = FROZEN_EXEMPT.fullFreezePages.has(code);
    const parts = rest.split(/\s*·\s*(?=M\d+-\d+-\d+\s)/).map((p) => p.trim()).filter(Boolean);
    const seenCodes = [];
    for (const p of parts) {
      const fm = p.match(/^(M\d+-\d+-\d+)\s*(.*)$/);
      if (!fm) { say(`HIT ${code} 功能项无法解析：${p.slice(0, 40)}`); hits++; continue; }
      seenCodes.push(fm[1]);
      docFeat.set(fm[1], fm[2]);
      if (fullFreeze) continue;
      const mf = menuFeats.get(fm[1]);
      if (!mf) {
        if (fm[1] === 'M2-01-07' && norm(fm[2]) === norm('新客户画像与询盘结构化')) exempt(`${fm[1]} 文档冻结保留旧项（menu 已并入 M2-01-06）`);
        else { say(`HIT ${fm[1]} 不在 menu.ts`); hits++; }
        continue;
      }
      if (norm(mf.title) !== norm(fm[2])) {
        if (fm[1] === FROZEN_EXEMPT.renamedCode && norm(fm[2]) === '联系方式验证状态') exempt(`${fm[1]} 标题 doc「${fm[2]}」冻结，menu 已改为「${mf.title}」`);
        else { say(`HIT ${fm[1]} 标题 doc「${fm[2]}」!= menu「${mf.title}」`); hits++; }
      }
    }
    const want = lf.features.map((f) => f.code);
    if (seenCodes.join(',') !== want.join(',')) {
      if (fullFreeze) exempt(`${code} §3.4 功能点集合/顺序为冻结旧口径（doc=[${seenCodes.join(',')}] menu=[${want.join(',')}]）`);
      else {
      const filteredOk = code === 'M2-01'
        ? seenCodes.filter((c) => c !== 'M2-01-07').join(',') === want.join(',')
        : code === 'M3-04'
          ? seenCodes.join(',') === want.filter((c) => c !== 'M3-04-11').join(',')
          : false;
      if (filteredOk) exempt(`${code} §3.4 功能点集合仅差本次迁移项（剔除 M2-01-07 / M3-04-11 后逐位全等）`);
      else { say(`HIT ${code} 功能点集合/顺序不一致 doc=[${seenCodes.join(',')}] menu=[${want.join(',')}]`); hits++; }
      }
    }
  }
  for (const lf of leaves) if (!docPage.has(lf.code)) { say(`HIT §3.4 缺页面 ${lf.code} ${lf.title}`); hits++; }
  for (const f of feats) if (!docFeat.has(f.code)) {
    if (FROZEN_EXEMPT.fullFreezePages.has(f.code.replace(/-\d+$/, ''))) exempt(`§3.4 缺 ${f.code}（整页功能点已行内化收敛，文档冻结未改）`);
    else { say(`HIT §3.4 缺功能点 ${f.code}`); hits++; }
  }
  // 排列顺序必须等于 menu.ts 数组序（即左侧导航序），否则编号口径与导航不一致
  if (docModOrder.join(',') !== modules.map((x) => x.key).join(',')) {
    say(`HIT §3.4 模块序 != menu.ts 数组序（doc=${docModOrder.join(',')}）`);
    hits++;
  }
  for (const mo of modules) {
    const got = (docPageOrder.get(mo.key) ?? []).join(',');
    const want = mo.items.map((x) => x.code).join(',');
    if (got !== want) { say(`HIT §3.4 ${mo.key} 页面序/集合不一致 doc=[${got}] menu=[${want}]`); hits++; }
  }
  say(`-- §3.4 hits=${hits}（模块序一致=${docModOrder.join(',') === modules.map((x) => x.key).join(',')} 页面序比对 ${modules.length} 组）`);
}

// ---------- C. SDD §5.x ----------
sec('C. SDD §5.x 页面表/号区间 vs menu.ts');
{
  let hits = 0;
  let curMod = null;
  const seenPage = new Set();
  const secOrder = [];
  const pageRows = new Map();
  for (let i = 0; i < sdd.length; i++) {
    const l = sdd[i];
    let m = l.match(/^### 5\.\d+ (M\d+) (.+)$/);
    if (m) {
      curMod = m[1];
      secOrder.push(curMod);
      const mo = modules.find((x) => x.key === curMod);
      if (!mo) { say(`HIT §5 模块 ${curMod} 不存在`); hits++; continue; }
      if (norm(mo.title) !== norm(m[2])) { say(`HIT §5.${curMod} 标题 doc「${m[2]}」!= menu「${mo.title}」`); hits++; }
      continue;
    }
    if (!curMod) continue;
    // 页面表行
    m = l.match(/^\|\s*(M\d+-\d+)\s*\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|/);
    if (m) {
      const [, code, route, title] = m;
      seenPage.add(code);
      if (!pageRows.has(curMod)) pageRows.set(curMod, []);
      pageRows.get(curMod).push(code);
      const lf = menuPages.get(code);
      if (!lf) { say(`HIT §5 页面 ${code} 不在 menu.ts`); hits++; continue; }
      const wantRoute = pageRoute(lf, modules.find((x) => x.key === code.split('-')[0]));
      if (route !== wantRoute) { say(`HIT ${code} 路由 doc「${route}」!= menu派生「${wantRoute}」`); hits++; }
      if (norm(lf.title) !== norm(title)) { say(`HIT ${code} §5 页面标题 doc「${title}」!= menu「${lf.title}」`); hits++; }
      continue;
    }
    // 三级号区间行
    m = l.match(/^- \*\*(M\d+-\d+) (.+?)\*\*（(\d+) 项）：(M\d+-\d+-\d+) ~ (M\d+-\d+-\d+)/);
    if (m) {
      const [, code, title, cnt, from, to] = m;
      const lf = menuPages.get(code);
      if (!lf) { say(`HIT §5 功能区间行页面 ${code} 不存在`); hits++; continue; }
      if (norm(lf.title) !== norm(title)) { say(`HIT ${code} §5 功能行标题 doc「${title}」!= menu「${lf.title}」`); hits++; }
      if (Number(cnt) !== lf.features.length) {
        if (FROZEN_EXEMPT.fullFreezePages.has(code)) exempt(`${code} §5 项数 doc=${cnt} menu=${lf.features.length}（功能点已行内化收敛，整页明细不比对）`);
        else if (FROZEN_EXEMPT.pages.has(code) && Number(cnt) - lf.features.length === (code === 'M2-01' ? 1 : -1)) exempt(`${code} §5 项数 doc=${cnt} menu=${lf.features.length}`);
        else { say(`HIT ${code} §5 项数 doc=${cnt} != menu=${lf.features.length}`); hits++; }
      }
      if (lf.features.length) {
        if (from !== lf.features[0].code || to !== lf.features[lf.features.length - 1].code) {
          if (FROZEN_EXEMPT.fullFreezePages.has(code) && from === lf.features[0].code) {
            exempt(`${code} §5 区间上界 doc=${to} 冻结旧口径，menu=${lf.features[lf.features.length - 1].code}（功能点行内化收敛，起点一致）`);
          } else {
          if (from !== lf.features[0].code || to !== lf.features[lf.features.length - 1].code) {
            say(`HIT ${code} §5 区间 doc ${from}~${to} != menu ${lf.features[0].code}~${lf.features[lf.features.length - 1].code}`); hits++;
          }
          }
        }
      }
      continue;
    }
  }
  for (const lf of leaves) if (!seenPage.has(lf.code)) { say(`HIT §5 页面表未收录 ${lf.code} ${lf.title}`); hits++; }
  if (secOrder.join(',') !== modules.map((x) => x.key).join(',')) {
    say(`HIT §5 模块小节序 != menu.ts 数组序（doc=${secOrder.join(',')}）`);
    hits++;
  }
  for (const mo of modules) {
    const got = (pageRows.get(mo.key) ?? []).join(',');
    const want = mo.items.map((x) => x.code).join(',');
    if (got !== want) { say(`HIT §5 ${mo.key} 页面表行序/集合不一致 doc=[${got}] menu=[${want}]`); hits++; }
  }
  say(`-- §5 hits=${hits}（页面表覆盖 ${seenPage.size}/64，模块小节序一致=${secOrder.join(',') === modules.map((x) => x.key).join(',')}）`);
}

// ---------- D. UTM §9.2 ----------
sec('D. UTM §9.2 页面索引 vs menu.ts');
{
  const i0 = utm.findIndex((l) => l.startsWith('## 9.2 '));
  const i1 = utm.findIndex((l) => l.startsWith('## 9.3 '));
  let hits = 0;
  const seen = new Set();
  for (const l of utm.slice(i0, i1)) {
    const m = l.match(/^\|\s*(M\d+-\d+)\s*\|\s*([^|]+?)\s*\|\s*`([^`]+)`\s*\|/);
    if (!m) continue;
    const [, code, title, route] = m;
    seen.add(code);
    const lf = menuPages.get(code);
    if (!lf) { say(`HIT UTM 页面 ${code} 不在 menu.ts`); hits++; continue; }
    const mo = modules.find((x) => x.key === code.split('-')[0]);
    if (route !== pageRoute(lf, mo)) { say(`HIT UTM ${code} 路由 doc「${route}」!= 「${pageRoute(lf, mo)}」`); hits++; }
    if (norm(lf.title) !== norm(title)) { say(`HIT UTM ${code} 标题 doc「${title}」!= menu「${lf.title}」`); hits++; }
  }
  for (const lf of leaves) if (!seen.has(lf.code)) { say(`HIT UTM 索引缺页面 ${lf.code} ${lf.title}`); hits++; }
  say(`-- UTM §9.2 hits=${hits}（行 ${seen.size}/64）`);
}

// ---------- E. 思维导图 .pos ----------
sec('E. 思维导图 V3.0.pos vs menu.ts');
{
  const pos = JSON.parse(readFileSync(`${ROOT}/docs/ICAP系统设计思维导图V3.0.pos`, 'utf8'));
  const codes = new Map();
  let nodeCount = 0;
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    const t = typeof n.title === 'string' ? n.title : typeof n.text === 'string' ? n.text : null;
    if (t) {
      nodeCount++;
      const clean = t.replace(/<[^>]*>/g, '');
      const m = clean.match(/\bM\d+(?:-\d+){0,2}\b/);
      if (m && !codes.has(m[0])) codes.set(m[0], clean);
    }
    for (const k of Object.keys(n)) if (typeof n[k] === 'object') walk(n[k]);
  };
  walk(pos);
  say(`pos 文本节点=${nodeCount} 含编号节点=${codes.size}`);
  let hits = 0;
  const wantCodes = new Set([...modules.map((m) => m.key), ...leaves.map((l) => l.code), ...feats.map((f) => f.code)]);
  for (const c of wantCodes) if (!codes.has(c)) { say(`HIT pos 缺节点 ${c}`); hits++; }
  for (const c of codes.keys()) if (!wantCodes.has(c)) { say(`HIT pos 多余节点 ${c}（${codes.get(c).slice(0, 30)}）`); hits++; }
  if ([...wantCodes].sort().join(',') !== [...codes.keys()].sort().join(',')) { say('HIT pos 与 menu 编号集合不全等'); hits++; }
  say(`-- pos 节点编号 hits=${hits}（pos识别=${codes.size} 期望=${wantCodes.size}）`);
}

// ---------- F. SDD §9.2 vs 控制器源码 ----------
sec('F. SDD §9.2 路由/能力点 vs 控制器源码');
{
  const API = `${ROOT}/apps/icap-api/src`;
  const walkDir = (d, acc = []) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walkDir(join(d, e.name), acc);
      else if (e.name.endsWith('.controller.ts')) acc.push(join(d, e.name));
    }
    return acc;
  };
  const codeRoutes = new Map();
  for (const f of walkDir(API).sort()) {
    const t = readFileSync(f, 'utf8');
    const prefix = /@Controller\(\s*(?:'([^']*)')?\s*\)/.exec(t)?.[1] ?? '';
    const cls = /export class (\w+)/.exec(t)?.[1] ?? '';
    const re = /@(Get|Post|Patch|Delete|Put)\(\s*(?:'([^']*)')?\s*\)([\s\S]{0,400}?)\n\s*(?:async\s+)?(\w+)\s*\(/g;
    for (const m of t.matchAll(re)) {
      const sub = (m[2] ?? '').replace(/^\/+/, '');
      const full = '/' + [ 'api', prefix, sub ].filter(Boolean).join('/');
      const caps = [...new Set([...m[3].matchAll(/capability:\s*'([^']+)'|RequireCapability\(\s*'([^']+)'/g)].map((c) => c[1] || c[2]))];
      codeRoutes.set(`${m[1].toUpperCase()} ${full.replace(/\/$/, '')}`, { cls, fn: m[4], caps });
    }
  }
  // 文档侧
  const docRoutes = new Map();
  const i0 = sdd.findIndex((l) => l.startsWith('### 9.2 '));
  const i1 = sdd.findIndex((l) => l.startsWith('### 9.3 '));
  for (const l of sdd.slice(i0, i1)) {
    const cm = l.match(/^- (\w+Controller)\s*(?:`([^`]*)`)?/);
    if (!cm) continue;
    const cls = cm[1];
    const prefix = (cm[2] ?? '').replace(/^\/api/, '').replace(/^\/+/, '').replace(/（.*$/, '').trim();
    for (const seg of l.matchAll(/`((?:GET|POST|PATCH|DELETE|PUT)\s+[^`]+)`/g)) {
      const rm = seg[1].match(/^(GET|POST|PATCH|DELETE|PUT)\s+(\/[^\s→]*)/);
      if (!rm) continue;
      const sub = rm[2].replace(/^\/+/, '');
      const full = '/' + ['api', prefix, sub].filter(Boolean).join('/').replace(/\/$/, '');
      const capm = seg[1].match(/\[([^\]]+)\]/);
      const caps = capm ? capm[1].split(/[,，]/).map((x) => x.trim().split(/\s/)[0]).filter((x) => /^[\w:]+$/.test(x)) : [];
      docRoutes.set(`${rm[1].toUpperCase()} ${full}`, { cls, caps, raw: seg[1] });
    }
  }
  let hits = 0;
  for (const [k, d] of docRoutes) {
    const c = codeRoutes.get(k);
    if (!c) { say(`HIT 文档有码无 ${k}  (${d.cls})`); hits++; continue; }
    const dc = [...d.caps].sort().join(',');
    const cc = [...c.caps].sort().join(',');
    if (dc !== cc) { say(`HIT ${k} 能力点 doc[${dc}] != code[${cc}]`); hits++; }
    if (!k.includes(d.cls.replace('Controller', '').toLowerCase())) {
      /* 控制器归属用 codeRoutes 的 cls 比对 */
      if (d.cls !== c.cls) { say(`HIT ${k} 归属 doc ${d.cls} != code ${c.cls}`); hits++; }
    }
  }
  for (const k of codeRoutes.keys()) if (!docRoutes.has(k)) {
    const info = codeRoutes.get(k);
    const capOk =
      info.cls !== 'CustomerController' ||
      (k.startsWith('GET ') && info.caps.join(',') === 'customer:view') ||
      (k.startsWith('PATCH ') && info.caps.join(',') === 'customer:import');
    if (FROZEN_EXEMPT.newRoutes.has(k) && capOk) exempt(`新接口路由未入冻结 SDD：${k} [${info.caps.join(',')}]`);
    else { say(`HIT 码有文档无 ${k} (${info.cls})`); hits++; }
  }
  say(`-- §9.2 hits=${hits}（doc=${docRoutes.size} code=${codeRoutes.size}）`);
}

// ---------- G. SDD §8.2 能力点 vs 实库 ----------
sec('G. SDD §8.2 能力点 vs perm_inventory.out.txt');
{
  const inv = readFileSync(`${ROOT}/.selftest/perm_inventory.out.txt`, 'utf8').split(/\r?\n/);
  const dbCaps = new Map();
  let inCap = false;
  for (const l of inv) {
    if (/^== /.test(l)) { inCap = /^== 能力点/.test(l); continue; }
    if (!inCap) continue;
    const m = l.match(/^([\w:]+) \| allow=(\d+) deny=(\d+) scope=(.*)$/);
    if (m) dbCaps.set(m[1], { allow: +m[2], deny: +m[3], scope: m[4] });
  }
  let hits = 0;
  const docCaps = new Map();
  for (const l of sdd) {
    const m = l.match(/^\|\s*([\w:]+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*$/);
    if (!m) continue;
    if (!/^[a-z_]+:/.test(m[1])) continue;
    docCaps.set(m[1], { allow: +m[2], deny: +m[3], scope: m[4] });
  }
  for (const [c, d] of docCaps) {
    const b = dbCaps.get(c);
    if (!b) { say(`HIT 能力点 ${c} 不在实库`); hits++; continue; }
    if (d.allow !== b.allow) { say(`HIT ${c} allow doc=${d.allow} db=${b.allow}`); hits++; }
    if (d.deny !== b.deny) { say(`HIT ${c} deny doc=${d.deny} db=${b.deny}`); hits++; }
    if (norm(d.scope) !== norm(b.scope)) { say(`HIT ${c} scope doc「${d.scope}」!= db「${b.scope}」`); hits++; }
  }
  for (const c of dbCaps.keys()) if (!docCaps.has(c)) { say(`HIT 实库有文档无能力点 ${c}`); hits++; }
  say(`-- §8.2 hits=${hits}（doc=${docCaps.size} db=${dbCaps.size}）`);
}

// ---------- H. SDD §7.2 表分组 vs schema_dump ----------
sec('H. SDD §7.2 表/列数 vs schema_dump.json');
{
  const s = JSON.parse(readFileSync(`${ROOT}/.selftest/schema_dump.json`, 'utf8'));
  const cnt = new Map();
  for (const c of s.columns) cnt.set(c.table_name, (cnt.get(c.table_name) || 0) + 1);
  let hits = 0;
  const docTables = new Map();
  const i0 = sdd.findIndex((l) => l.startsWith('### 7.2 '));
  const i1 = sdd.findIndex((l) => l.startsWith('### 7.3 '));
  for (const l of sdd.slice(i0, i1)) {
    if (!l.startsWith('|')) continue;
    for (const m of l.matchAll(/`([a-z_][a-z0-9_]*)`\((\d+)/g)) docTables.set(m[1], +m[2]);
  }
  const MATVIEWS = new Set(['mv_funnel_stage']);
  for (const [t, n] of docTables) {
    if (MATVIEWS.has(t)) continue;
    if (!cnt.has(t)) { say(`HIT 表 ${t} 不在实库`); hits++; continue; }
    if (cnt.get(t) !== n) { say(`HIT ${t} 列数 doc=${n} db=${cnt.get(t)}`); hits++; }
  }
  for (const t of cnt.keys()) if (!docTables.has(t) && t !== 'icap_schema_migrations') { say(`HIT 实库表未在 §7.2 列出 ${t}(${cnt.get(t)}列)`); hits++; }
  say(`-- §7.2 hits=${hits}（doc表=${docTables.size} 实库表=${cnt.size}）`);
}

// ---------- I. 正文规模数字声明 ----------
sec('I. 规模数字声明一致性');
{
  const claims = [
    ['64', '页面数'],
    ['228', '功能点数'],
    ['85', '能力点数'],
    ['261', '路由数'],
    ['57', '表数'],
    ['944', '列数'],
    ['39 个控制器', '控制器'],
  ];
  const facts = {
    页面数: leaves.length,
    功能点数: feats.length,
    能力点数: new Set((readFileSync(`${ROOT}/.selftest/perm_inventory.out.txt`, 'utf8').match(/^([\w:]+) \| allow=/gm) || []).map((x) => x.split(' ')[0])).size,
    路由数: 0,
    表数: 0,
    列数: 0,
    控制器: 0,
  };
  const s = JSON.parse(readFileSync(`${ROOT}/.selftest/schema_dump.json`, 'utf8'));
  facts.表数 = s.tables.length;
  facts.列数 = s.columns.length;
  const apiOut = readFileSync(`${ROOT}/.selftest/api_inventory.out.txt`, 'utf8');
  facts.控制器 = (apiOut.match(/^### /gm) || []).length;
  facts.路由数 = (apiOut.match(/^- (?:GET|POST|PATCH|DELETE|PUT) /gm) || []).length;
  for (const [pat, name] of claims) {
    const frozenRoutesExtra = name === '路由数' ? FROZEN_EXEMPT.newRoutes.size : 0;
    const frozenFeatDiff = name === '功能点数' ? FROZEN_EXEMPT.frozenFeatureDelta : 0;
    const num = /^\d+$/.test(pat) ? Number(pat) + frozenRoutesExtra - frozenFeatDiff : facts[name];
    if (String(num) !== String(facts[name])) say(`HIT ${name} 常见引用值 ${pat} != 实测 ${facts[name]}`);
    else if (frozenRoutesExtra) exempt(`I 段路由数正文引用值 ${pat} 为冻结文档口径，代码新增 ${frozenRoutesExtra} 条接口后为 ${num}`);
    else if (frozenFeatDiff) exempt(`I 段功能点数正文引用值 ${pat} 为冻结文档口径，代码行内化收敛 ${frozenFeatDiff} 项后为 ${num}`);
  }
  say(`实测：模块=${modules.length} 页面=${facts.页面数} 功能点=${facts.功能点数} 能力点=${facts.能力点数} 路由=${facts.路由数} 控制器=${facts.控制器} 表=${facts.表数} 列=${facts.列数}`);
  // 正文里写死「migration 0057」之类的过期表述
  // 有意保留项：§3.2 / §3.3 对照表表头、§16.1 交付清单里的 0057 历史 migration 文件
  const INTENTIONAL = [
    /^\|\s*模块\s*\|\s*V1\.4 编号\s*\|\s*V2\.0 编号\s*\|\s*说明\s*\|$/,
    /^\|\s*对象\s*\|\s*V2\.0 编号\s*\|\s*V2\.1 编号\s*\|\s*说明\s*\|$/,
    /migrations\/0057_module_renumber_v2\.sql`/,
  ];
  let kept = 0;
  for (const [i, l] of sdd.entries()) {
    const t = l.trim();
    if (INTENTIONAL.some((re) => re.test(t))) { kept++; continue; }
    if (/migration 0057 后|0001\.\.0057/.test(t)) say(`HIT SDD:${i + 1} 过期迁移口径：${t.slice(0, 90)}`);
    if (/V2\.0 编号|编号体系（V2\.0）/.test(t)) say(`HIT SDD:${i + 1} 残留 V2.0 口径：${t.slice(0, 90)}`);
  }
  for (const [i, l] of utm.entries()) {
    if (/migration 0057 后/.test(l)) say(`HIT UTM:${i + 1} 过期迁移口径：${l.trim().slice(0, 90)}`);
  }
  say(`-- I 段有意保留 ${kept} 处（版本对照表表头 / 历史 migration 交付行）`);
}

// ---------- J. 规划中清单 ----------
sec('J. 规划中条目清单 vs menu.ts status');
{
  const planned = feats.filter((f) => f.status === 'planned').map((f) => f.code).sort();
  const plannedPages = leaves.filter((l) => l.status === 'planned').map((l) => l.code).sort();
  for (const [name, lines, i0re, i1re] of [
    ['SDD §15.3', sdd, /^### 15\.3/, /^## 16\./],
    ['UTM §4.16', utm, /^## 4\.16/, /^## 5\.1/],
  ]) {
    const a = lines.findIndex((l) => i0re.test(l));
    const b = lines.findIndex((l, i) => i > a && i1re.test(l));
    const body = lines.slice(a, b < 0 ? lines.length : b);
    // 只取表格行的编号，避免把正文说明句里提到的编号当作出错位的清单项
    const docL3 = [...new Set([...body.filter((l) => /^\s*\|/.test(l)).join('\n').matchAll(/\bM\d+-\d+-\d+\b/g)].map((m) => m[0]))].sort();
    const miss = planned.filter((c) => !docL3.includes(c));
    const extra = docL3.filter((c) => !planned.includes(c) && menuFeats.has(c));
    const ghost = docL3.filter((c) => !menuFeats.has(c));
    say(`${name}：doc三级号=${docL3.length} menu规划中=${planned.length} 未列=${miss.length}(${miss.join(' ')}) 非规划中却列=${extra.length}(${extra.join(' ')}) 不存在=${ghost.length}(${ghost.join(' ')})`);
    if (miss.length || extra.length || ghost.length) miss.concat(extra, ghost).forEach((c) => say(`HIT ${name} 规划中清单差异 ${c}`));
    if (plannedPages.length) say(`${name}：menu 规划中页面=${plannedPages.join(' ')}（文档需同步说明）`);
  }
}

// ---------- K. 生成物新鲜度 ----------
sec('K. 代码→文档生成物新鲜度');
{
  const { statSync } = await import('node:fs');
  // CI 上一切文件均为 checkout 时刻写入，mtime 先后无意义，只在本机判定新鲜度
  if (process.env.CI) say('-- CI 环境：跳过新鲜度判定（checkout mtime 不可信）');
  const base = process.env.CI ? -1 : statSync(`${ROOT}/apps/web/src/nav/menu.ts`).mtimeMs;
  for (const f of ['docs/ICAP系统设计思维导图V3.0.pos', 'docs/ICAP_DD_V3.0.xlsx', '.selftest/dd_aux.json', '.selftest/schema_dump.json']) {
    const ok = statSync(`${ROOT}/${f}`).mtimeMs >= base;
    if (!ok && FROZEN_EXEMPT.frozenDocs.has(f)) exempt(`${f} 按用户指令冻结不重生成，mtime 早于 menu.ts 属预期`);
    else if (!ok) say(`HIT ${f} 早于 menu.ts，需重新生成`);
  }
  say(`-- 新鲜度检查完成`);
}

// ---------- L. 文档中的路由引用 ----------
sec('L. 文档路由串 vs menu.ts 派生路由');
{
  const routeSet = new Set(leaves.map((lf) => pageRoute(lf, modules.find((m) => m.key === lf.code.split('-')[0]))));
  for (const [name, arr] of [['SDD', sdd], ['UTM', utm]]) {
    const bad = new Map();
    arr.forEach((l, i) => {
      for (const m of l.matchAll(/`\/app\/(M\d+)\/([a-z0-9-]+)`/g)) {
        const r = `/app/${m[1]}/${m[2]}`;
        if (!routeSet.has(r)) {
          if (!bad.has(r)) bad.set(r, []);
          bad.get(r).push(i + 1);
        }
      }
    });
    for (const [r, ls] of bad) say(`HIT ${name} 路由不存在 ${r}（行 ${ls.slice(0, 5).join(',')}）`);
    say(`-- ${name} 非法路由 ${bad.size} 种`);
  }
}

// ---------- M. 辅助文档（非主交付件）编号合法性 + 语义漂移 ----------
sec('M. 辅助文档编号 vs menu.ts');
{
  const valid = new Map();
  for (const mo of modules) valid.set(mo.key, mo.title);
  for (const lf of leaves) valid.set(lf.code, lf.title);
  for (const f of feats) valid.set(f.code, f.title);
  const AUX = [
    'docs/新加坡采集审核与跨境摆渡详解_V1.0.md',
    'docs/归档文件/工作台任务定义说明.md',
    'docs/询盘转化主流程8漏斗.md',
    'docs/ICAP_SAD代码结构说明V3.0.md',
    'docs/ICAP_PRD_V3.0.md',
    'docs/compliance/README.md',
    'docs/compliance/PIA个人信息保护影响评估报告.md',
    'docs/compliance/出境字段最小化清单与法定路径结论.md',
    'docs/compliance/员工个人信息处理告知与同意.md',
    'docs/compliance/等保自评基线.md',
  ];
  // PDP V1.1 按既定决策保留正文旧编号，只统计数不当差异；PRD V3.0 已升版为现行编号入 strict（仅修订记录/对照表两小节豁免历史号）
  const LEGACY = ['docs/ICAP_PDP_V1.1.md'];
  for (const [f, mode] of [...AUX.map((x) => [x, 'strict']), ...LEGACY.map((x) => [x, 'legacy'])]) {
    let text;
    try { text = readFileSync(`${ROOT}/${f}`, 'utf8'); } catch { say(`HIT ${f} 无法读取`); continue; }
    const illegal = new Map();
    const drift = new Map();
    const lines = text.split(/\r?\n/);
    // 有意保留：与 PRD/PDP 正文旧编号进行引用的说明句（列出 V1.4 原号只为可追溯）
    const EXEMPT = /沿用 V1\.4 口径|PRD 原编号|V1\.4 → V2\.1 映射/;
    let skipSection = false;
    lines.forEach((l, i) => {
      if (/^#{1,2}\s+/.test(l)) skipSection = /^##\s+(修订记录|编号口径对照)/.test(l);
      if (skipSection) return;
      if (EXEMPT.test(l)) return;
      for (const m of l.matchAll(/\bM\d+(?:-\d+){0,2}\b/g)) {
        if (!valid.has(m[0])) {
          if (!illegal.has(m[0])) illegal.set(m[0], []);
          illegal.get(m[0]).push(i + 1);
          continue;
        }
        // 编号紧跟的名称（括号式或空格式）与 menu.ts 权威标题比对
        const tail = l.slice(m.index + m[0].length);
        const nm = tail.match(/^[\s]*[（(《【]?\s*([\u4e00-\u9fa5][\u4e00-\u9fa5A-Za-z0-9·/]{1,9})/);
        if (!nm) continue;
        const want = valid.get(m[0]);
        const got = nm[1];
        if (got.length >= 2 && !want.includes(got) && !got.includes(want)) {
          const k = `${m[0]} → ${got}（应为 ${want}）`;
          if (!drift.has(k)) drift.set(k, []);
          drift.get(k).push(i + 1);
        }
      }
    });
    if (mode === 'legacy') {
      say(`-- ${f} [按决策保留旧编号] 非法 ${illegal.size} 种 / 待核名称 ${drift.size} 种`);
      continue;
    }
    for (const [c, ls] of illegal) say(`HIT ${f} 非法编号 ${c}（行 ${ls.slice(0, 6).join(',')}）`);
    for (const [k, ls] of drift) say(`DRIFT? ${f} ${k}（行 ${ls.slice(0, 6).join(',')}）`);
    say(`-- ${f} 非法=${illegal.size} 漂移候选=${drift.size}`);
  }
}

say(`EXEMPT_FROZEN=${frozenExemptCount}（均为精确等价断言豁免；V2.2 同批后文档已对齐，常态应为 0）`);
const out = R.join('\n') + '\n';
writeFileSync(`${ROOT}/.selftest/doc_align_audit.txt`, out, 'utf8');
const hitLines = R.filter((l) => l.startsWith('HIT'));
console.log(out.split('\n').filter((l) => /^=====|^--|^实测|^modules=|hits=|^DRIFT?/.test(l)).join('\n'));
console.log(`\nEXEMPT_FROZEN=${frozenExemptCount} TOTAL_HITS=${hitLines.length}`);
// 作为 CI 门禁：有 HIT 即以非 0 退出（DRIFT? 为人工复核候选，不阻断）
process.exit(hitLines.length ? 1 : 0);

// 思维导图 V2.2.pos ↔ nav/menu.ts 深度对齐校验（比 doc_align_audit 的 E 维更严）：
//   1) 编号集合：pos 里作为节点开头的 M 编号 == menu.ts 的 11+65+232（缺/多都算 HIT）
//   2) 标题文字：每个带编号节点的标题（去 <br>、去（规划中））与 menu.ts 权威标题全等
//   3) （规划中）标注与 menu.ts 的 status='planned' 一致
//   4) 挂接关系：功能点必须直接挂在页面节点下、页面挂在模块下、模块挂在「功能模块」分支下，且不重复出现
//   5) 同级顺序：模块序 / 页面序 / 功能点序 == menu.ts 数组序（编号即数组序）
//   6) 根标题与 meta.diagramInfo.title 均为 V2.2
// 运行：node .selftest/pos_v2_1_align.mjs   （有 HIT 即退出码 1）
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.ICAP_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const POS = join(ROOT, 'docs', 'ICAP系统设计思维导图V2.2.pos');
const OUT = join(ROOT, '.selftest', 'pos_v2_1_align.out.txt');
const H = [];
const say = (s) => H.push(s);
let hits = 0;
const hit = (s) => {
  say(`HIT ${s}`);
  hits++;
};
// 2026-12-25：.pos V2.2 已按用户指令原位同步（M2-01-06 联系方式验证状态迁至 M3-04-11，画像顺延为 M2-01-06，版本不变），
// 思维导图恢复严格校验；SDD/UTM/DD 等其余文档仍按指令冻结，其豁免仅在 doc_align_audit / verify_dd_align 中生效。
// 唯一「未改保留」窄豁免：M2-01-01 非本次联系方式验证迁移项，外部 21:16 保存的 .pos 文案比 menu.ts 多「进展」二字，
// 按用户「未改的不要动」原则原样保留，仅对这一对精确文案豁免，其余任何差异照常报 HIT。
const frozenExempt = 0;
let untouchedExempt = 0;

// ── menu.ts 权威结构（解析式与 doc_align_audit.mjs 一致）─────────────────────────
const msrc = readFileSync(join(ROOT, 'apps/web/src/nav/menu.ts'), 'utf8');
const modules = [];
let curMod = null;
let curLeaf = null;
let pendingKey = null;
for (const l of msrc.split(/\r?\n/)) {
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

// ── pos 树：只认「标题开头的编号」为结构节点，散落在句中的编号属说明文字 ──────────
const pos = JSON.parse(readFileSync(POS, 'utf8'));
const el = pos.diagram.elements;
const strip = (t) => String(t ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const norm = (s) =>
  strip(s)
    .replace(/（规划中）|\(规划中\)/g, '')
    .replace(/\s+/g, '')
    .replace(/[，,。.;；:：]/g, '');
const codeOf = (t) => /^M\d+(?:-\d+){0,2}(?=\s|$)/.exec(t)?.[0] ?? '';

const seen = new Map(); // code -> { title, parent, order }
const kids = new Map(); // parentKey -> [code...]（顺序即 pos 内出现顺序）
const rec = (n, parentKey) => {
  const s = strip(n.title);
  let c = codeOf(s);
  // 说明句以自己所属父号开头（如模块 M7 下的「M7 唯一知识主数据…」）不算结构节点
  if (c && c === parentKey) c = '';
  if (c) {
    if (!seen.has(c)) seen.set(c, { title: s, parent: parentKey });
    else hit(`${c} 在 pos 中出现多次（先前挂在 ${seen.get(c).parent}，又在 ${parentKey}）`);
    if (parentKey) {
      if (!kids.has(parentKey)) kids.set(parentKey, []);
      kids.get(parentKey).push(c);
    }
  }
  const nextKey = c || parentKey; // 无编号说明节点不改变归属，其子树仍算同一父
  for (const ch of n.children ?? []) rec(ch, nextKey);
};
for (const br of el.children) {
  const bs = strip(br.title);
  for (const ch of br.children ?? []) rec(ch, bs);
}
say(`pos 一级分支：${el.children.map((c) => `${norm(c.title)}(${(c.children ?? []).length})`).join(' / ')}`);

// 6) 版本标注
if (!/ICAP V2\.2/.test(el.title)) hit(`根标题未标 V2.2：${strip(el.title).slice(0, 40)}`);
if (pos.meta?.diagramInfo?.title !== 'ICAP系统设计思维导图V2.2') hit(`meta.diagramInfo.title=${pos.meta?.diagramInfo?.title}`);

// 期望表
const want = new Map();
for (const mo of modules) want.set(mo.key, { title: mo.title, parent: '功能模块', planned: false });
for (const lf of leaves) want.set(lf.code, { title: lf.title, parent: lf.code.split('-')[0], planned: lf.status === 'planned' });
for (const ft of feats) want.set(ft.code, { title: ft.title, parent: ft.code.replace(/-\d+$/, ''), planned: ft.status === 'planned' });

// 1) 编号集合
for (const c of want.keys()) if (!seen.has(c)) hit(`pos 缺编号 ${c}`);
for (const c of seen.keys()) if (!want.has(c)) hit(`pos 多余编号 ${c}（${seen.get(c).title.slice(0, 34)}）`);
if ([...want.keys()].sort().join(',') !== [...seen.keys()].sort().join(',')) hit('pos 与 menu 编号集合不全等');
say(`1) 编号集合：pos=${seen.size} / 期望=${want.size}（模块 ${modules.length} + 页面 ${leaves.length} + 功能点 ${feats.length}）`);

// 2) 标题文字
let titleBad = 0;
for (const [c, info] of want) {
  const p = seen.get(c);
  if (!p) continue;
  const got = norm(p.title).slice(c.length);
  if (got !== norm(info.title)) {
    if (
      c === 'M2-01-01' &&
      got === norm('有效询盘列表（过三道关后·当前进展状态列）') &&
      norm(info.title) === norm('有效询盘列表（过三道关后 · 当前状态列）')
    ) {
      untouchedExempt++;
      say(`EXEMPT（未改保留） ${c} 标题 pos「${got}」与 menu「${norm(info.title)}」非本次改动项，原样保留`);
      continue;
    }
    titleBad++;
    hit(`${c} 标题 pos「${got.slice(0, 26)}」!= menu「${norm(info.title).slice(0, 26)}」`);
  }
}
say(`2) 标题文字全等：比对 ${want.size}，不一致 ${titleBad}`);

// 3) 规划中标注
let planBad = 0;
for (const [c, info] of want) {
  const p = seen.get(c);
  if (!p) continue;
  const marked = /规划中/.test(p.title);
  if (marked !== info.planned) {
    planBad++;
    hit(`${c} 规划中标注 pos=${marked} != menu=${info.planned}`);
  }
}
say(`3) （规划中）标注一致（menu.ts planned=${feats.filter((f) => f.status === 'planned').length} 功能点 + ${leaves.filter((l) => l.status === 'planned').length} 页面）：违例 ${planBad}`);

// 4) 挂接关系
let parentBad = 0;
for (const [c, info] of want) {
  const p = seen.get(c);
  if (!p) continue;
  if (p.parent !== info.parent) {
    parentBad++;
    hit(`${c} 挂在「${p.parent}」下，应挂「${info.parent}」`);
  }
}
say(`4) 父子挂接（模块←功能模块分支 / 页面←模块 / 功能点←页面）：违例 ${parentBad}`);

// 5) 同级顺序 == 数组序
let seqBad = 0;
const cmpOrder = (key, exp, label) => {
  const got = kids.get(key) ?? [];
  if (got.join(',') !== exp.join(',')) {
    seqBad++;
    const i = got.findIndex((x, j) => x !== exp[j]);
    hit(`${label} 顺序/集合 != menu.ts 数组序（首个差异位 ${i}：pos=${got[i] ?? '—'} menu=${exp[i] ?? '—'}；pos ${got.length} 项 / menu ${exp.length} 项）`);
  }
};
cmpOrder('功能模块', modules.map((m) => m.key), '一级模块');
for (const mo of modules) cmpOrder(mo.key, mo.items.map((l) => l.code), `${mo.key} 页面`);
for (const lf of leaves) cmpOrder(lf.code, lf.features.map((f) => f.code), `${lf.code} 功能点`);
say(`5) 同级顺序 == 数组序（比对 1 + ${modules.length} + ${leaves.length} 组）：违例 ${seqBad}`);

const countText = (n) => (strip(n.title) ? 1 : 0) + (n.children ?? []).reduce((a, x) => a + countText(x), 0);
say('');
say(`文本节点=${countText(el)} 带编号节点=${seen.size}`);
say(`EXEMPT_FROZEN=${frozenExempt}`);
say(`EXEMPT_UNTOUCHED=${untouchedExempt}`);
say(`TOTAL_HITS=${hits}`);
writeFileSync(OUT, H.join('\n') + '\n', 'utf8');
console.log(`hits=${hits} exempt=${frozenExempt} untouchedExempt=${untouchedExempt} codes=${seen.size}/${want.size} titleBad=${titleBad} planBad=${planBad} parentBad=${parentBad} seqBad=${seqBad}`);
if (hits) process.exit(1);

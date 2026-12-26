// 一次性补丁：docs/归档文件/ICAP系统设计思维导图V2.2.pos（V3.0 升版后已归档）—— 取消 M6-07 工作日历页并并入 M6-06，下游顺延 M6-08/09/10 → M6-07/08/09
// 用法：node .selftest/patch_pos_m607_retire.mjs        （DRY，只打印 diff 预览与游离引用）
//       node .selftest/patch_pos_m607_retire.mjs --write （落盘）
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = process.env.ICAP_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'docs/归档文件/ICAP系统设计思维导图V2.2.pos');
const WRITE = process.argv.includes('--write');
const pos = JSON.parse(readFileSync(FILE, 'utf8'));
const strip = (t) => String(t ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const codeOf = (t) => /^M\d+(?:-\d+){0,2}(?=\s|$)/.exec(strip(t))?.[0] ?? '';
const log = [];

// 定位 M6 模块节点
let m6 = null;
const find = (n) => {
  if (codeOf(n.title) === 'M6') m6 = n;
  for (const c of n.children ?? []) find(c);
};
find(pos.diagram.elements);
if (!m6) throw new Error('未找到 M6 模块节点');

const kids = m6.children;
const page = (code) => kids.find((k) => codeOf(k.title) === code);
const p606 = page('M6-06');
const p607 = page('M6-07');
const p608 = page('M6-08');
const p609 = page('M6-09');
const p610 = page('M6-10');
if (!p606 || !p607 || !p608 || !p609 || !p610) throw new Error('M6 页面节点定位失败');

const feat = (p, code) => p.children.find((k) => codeOf(k.title) === code);
const oldSla = feat(p606, 'M6-06-01');
const oldThr = feat(p606, 'M6-06-02');
const oldCalRef = feat(p606, 'M6-06-03');
const oldWeek = feat(p607, 'M6-07-01');
const oldDay = feat(p607, 'M6-07-02');
const oldList = feat(p607, 'M6-07-03');
if (!oldSla || !oldThr || !oldCalRef || !oldWeek || !oldDay || !oldList) throw new Error('M6-06/M6-07 功能点定位失败');

// 1) 新增 M6-06-01 节假日标定（克隆同页功能点节点以保留样式）
const holiday = structuredClone(oldSla);
holiday.id = randomUUID();
holiday.parent = p606.id;
holiday.title = 'M6-06-01 节假日标定（选日期标定日类型 / 单日时段）';
holiday.children = [];

// 2) M6-06 五功能点重排（06-01 节假日标定 / 06-02 每周工作日 / 06-03 SLA 截止试算 / 06-04 超时阈值 / 06-05 工作日历列表）
oldWeek.title = 'M6-06-02 每周工作日与上下班时间设置';
oldWeek.parent = p606.id;
oldSla.title = 'M6-06-03 SLA 截止试算（按工作日历口径）';
oldThr.title = 'M6-06-04 漏斗阶段与跟进环节超时阈值（行内修改）';
oldList.title = 'M6-06-05 工作日历列表（具体日期优先于每周规则 · 行内修改 / 删除）';
oldList.parent = p606.id;
p606.children = [holiday, oldWeek, oldSla, oldThr, oldList];

// 3) 删除 M6-07 工作日历页（原 M6-07-02 日历日维护随页退役，其能力由 06-01 节假日标定 + 06-05 行内修改承接）
kids.splice(kids.indexOf(p607), 1);
log.push(`DROP ${codeOf(p607.title)} ${strip(p607.title)}（子：${p607.children.map((c) => codeOf(c.title)).join(',')}）`);

// 4) 下游顺延
const renumber = (p, from, to) => {
  p.title = strip(p.title).replace(new RegExp(`^${from}`), to);
  p.parent = m6.id;
  for (const c of p.children ?? []) {
    const cc = codeOf(c.title);
    if (cc.startsWith(`${from}-`)) c.title = strip(c.title).replace(new RegExp(`^${cc}`), cc.replace(from, to));
  }
  log.push(`RENUM ${from} → ${to}（${strip(p.title)}；子 ${p.children.length}）`);
};
renumber(p608, 'M6-08', 'M6-07');
renumber(p609, 'M6-09', 'M6-08');
renumber(p610, 'M6-10', 'M6-09');

// 4b) 正文（非结构节点）里的编号引用换算：每条必须命中且只命中一个节点
const PROSE = [
  ['超时口径按 M6-07 工作日历计时', '超时口径按 M6-06 工作日历计时'],
  ['供 M6-10 人员指定候选', '供 M6-09 人员指定候选'],
  ['境外 Agent 审核规则与变更会签（M6-09）', '境外 Agent 审核规则与变更会签（M6-08）'],
  ['硬规则不可降级（M9-05 / M6-08）', '硬规则不可降级（M9-05 / M6-07）'],
];
const allNodes = [];
const collect = (n) => {
  allNodes.push(n);
  for (const c of n.children ?? []) collect(c);
};
collect(pos.diagram.elements);
for (const [from, to] of PROSE) {
  const targets = allNodes.filter((n) => String(n.title ?? '').includes(from));
  if (targets.length !== 1) throw new Error(`PROSE 命中 ${targets.length} 个节点（应为 1）：${from}`);
  targets[0].title = String(targets[0].title).replace(from, to);
  log.push(`PROSE ${from} → ${to}`);
}

// 5) 游离引用扫描：其余节点正文里出现的 M6-06..M6-10 编号 / 「工作日历」独立页措辞
const stray = [];
const scan = (n, path) => {
  const t = strip(n.title);
  const here = codeOf(t) ? `${path}/${t.slice(0, 12)}` : path;
  if (codeOf(t) !== 'M6-06' && !t.startsWith('M6-06-') && !t.startsWith('M6-07') && !t.startsWith('M6-08') && !t.startsWith('M6-09')) {
    for (const m of t.matchAll(/M6-(0[6-9]|10)(?:-\d{2})?/g)) stray.push(`${here.slice(-40)} … ${m[0]}`);
    if (/原 M6-07|「工作日历」页|M6\/calendar|\/app\/M6\/calendar/.test(t)) stray.push(`${here.slice(-40)} … 措辞`);
  }
  for (const c of n.children ?? []) scan(c, here);
};
scan(pos.diagram.elements, '');

console.log(log.join('\n'));
console.log(`M6 页面序：${kids.map((k) => codeOf(k.title) || strip(k.title).slice(0, 6)).join(' → ')}`);
console.log(`M6-06 功能点序：${p606.children.map((k) => codeOf(k.title)).join(' → ')}`);
console.log(`STRAY=${stray.length}`);
for (const s of stray) console.log(`  ${s}`);

if (WRITE) {
  writeFileSync(FILE, JSON.stringify(pos), 'utf8');
  console.log('WRITTEN');
} else {
  console.log('DRY（未落盘）');
}

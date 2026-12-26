// 以用户手工维护的《ICAP系统设计思维导图V2.0-1.pos》为基线重构 V2.1：
//   1) 系统概要与各模块的手写说明节点一律原样保留（含样式与 id）；
//   2) 功能模块的二级页面 / 三级功能点按 apps/web/src/nav/menu.ts（V2.1 唯一事实源）重排编号与标题；
//   3) 基线里没有、但 V2.1 需要说明的「模块编号口径」与「技术架构 / 合规与治理」分支补入，数字取自已对齐的 SDD V2.1。
// 输出：docs/ICAP系统设计思维导图V2.1.pos（ProcessOn Schema File，单行紧凑 JSON，无 BOM）
// 校验报告：.selftest/gen_mindmap_v2_1.report.txt、节点树：log/_mindmap_v2_1_tree.txt
// 运行：node .selftest/gen_mindmap_v2_1.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.ICAP_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = join(ROOT, 'docs', '归档文件', 'ICAP系统设计思维导图V2.0-1.pos');
const OUT = join(ROOT, 'docs', 'ICAP系统设计思维导图V2.1.pos');
const TREE = join(ROOT, 'log', '_mindmap_v2_1_tree.txt');
const RPT = join(ROOT, '.selftest', 'gen_mindmap_v2_1.report.txt');
const R = [];
const say = (s) => R.push(s);

// ── 1. menu.ts：V2.1 编号唯一事实源（解析式与 doc_align_audit.mjs 保持一致）──────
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

// ── 2. 节点工具（样式沿用基线：一级紫、模块蓝、页面橙、功能点米）────────────────
const plain = (t) => String(t ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const codeOf = (t) => /^M\d+(?:-\d+){0,2}(?=\s|$)/.exec(plain(t))?.[0] ?? '';
// 结构化节点判定：二级页面 / 三级功能点（模块说明性文字常以「M7 唯一知识主数据…」开头，不能只按前缀判）
const isPage = (t) => /^M\d+-\d+(?=\s|$)/.test(plain(t));
const isFeat = (t) => /^M\d+-\d+-\d+(?=\s|$)/.test(plain(t));
const isStruct = (t) => isPage(t) || isFeat(t);
const isModule = (t, mo) => plain(t) === `${mo.key} ${mo.title}`;
const S_BRANCH = { background: 'rgb(166,174,243)' };
const S_TOPIC = { shape: 'radiansRectangle', background: 'rgb(99, 171, 247)' };
const S_PAGE = { shape: 'radiansRectangle', background: 'rgb(244,193,143)' };
const S_FEATURE = { shape: 'radiansRectangle', background: 'rgb(252,249,234)' };
const node = (parent, title, style, lineStyle = {}) => ({
  parent,
  callout: [],
  lineStyle,
  children: [],
  style,
  id: randomUUID(),
  title,
});
// 重新挂载保留节点（保持其原有 id / style / 整棵子树）
const reparent = (n, pid) => {
  n.parent = pid;
  for (const c of n.children ?? []) reparent(c, n.id);
  return n;
};
// 蓝底主题 + 橙底要点，用于新增的说明分支
const group = (parentId, title, lines) => {
  const g = node(parentId, title, S_TOPIC);
  for (const line of lines) g.children.push(node(g.id, line, S_PAGE));
  return g;
};
const planned = (s) => (s === 'planned' ? '（规划中）' : '');
// 把一棵树摊平成 {d, t} 行（d=0 为根）
const flatten = (rootEl) => {
  const rows = [];
  const walk = (n, d) => {
    if (!n || typeof n !== 'object') return;
    const t = plain(n.title);
    if (t) rows.push({ d, t });
    for (const c of n.children ?? []) walk(c, t ? d + 1 : d);
  };
  walk(rootEl, 0);
  return rows;
};

// ── 3. 读基线并留存原始快照（用于零丢失校验）───────────────────────────────────
const base = JSON.parse(readFileSync(BASE, 'utf8'));
const el = base.diagram.elements;
const baseRows = flatten(el);
const branchOf = (name) => el.children.find((n) => plain(n.title) === name);
const baseSys = branchOf('系统概要');
const baseFm = branchOf('功能模块');
if (!baseSys || !baseFm) throw new Error('基线缺少「系统概要」或「功能模块」分支');
const sys = JSON.parse(JSON.stringify(baseSys)); // 系统概要：整体保留，只插入编号口径
const fm = JSON.parse(JSON.stringify(baseFm)); // 功能模块：模块壳与手写说明保留
say(`基线：一级分支 ${el.children.length} 个 / 文本节点 ${baseRows.length} 个`);
say(`menu.ts：modules=${modules.length} pages=${leaves.length} features=${feats.length}`);

// 3.1 系统概要内插入「模块编号口径（V2.1）」，紧跟「询盘转化主流程」之后
const anchor = sys.children.findIndex((n) => plain(n.title) === '询盘转化主流程');
const numbering = group(sys.id, '模块编号口径（V2.1）', [
  '一级模块 M1..M11 = 应用左侧一级导航顺序，连续无跳号；二级页面 = 模块内导航项自上而下顺序；三级功能点 = 页面内容区自上而下的可见区块，页内逐块编号，序号均取两位',
  `规模 ${modules.length} 模块 / ${leaves.length} 页面 / ${feats.length} 功能点（共 ${modules.length + leaves.length + feats.length} 个带编号节点）；唯一事实源 apps/web/src/nav/menu.ts，导航、页头功能点编号条、库注释、SDD / UTM / 数据字典 / 思维导图全部同源`,
  '编号显示口径（只在结构性位置出现）：二级菜单顶部说明开头=一级号；页头说明开头=二级号；页头「功能点编号条」=本页全部三级号；规则页小节卡头与编号条同源。二级导航项、页面大标题、浏览器标签、弹窗与列表正文一律只显示中文',
  'V2.0→V2.1 换算（一级号与其余模块二级号不变）：M6 规则页按导航顺序归位——新增 M6-03 线索等级规则，背调规则→M6-04、分派规则→M6-05、超时规则→M6-06，新增 M6-10 审批与委托规则',
  '页面名归一：M1-03 admin工作台 → 系统管理工作台；M4-06 预警与建议 → 经营预警与建议；M9-10 模型选择 → 模型选择配置；M9-11 报价会签人指定 → 会签人登记；M4 新增 M4-07 资料导入',
  '原「发件权限」不再单设规则页：发件归属、通道许可与白名单例外收敛到 M3-04 跟单（自动回执 / 通道许可 / 发件白名单例外），发送前由服务端逐项硬拦（审定状态 → 触达门 → 发件归属 → 通道合规）',
  "落库对齐：migration 0057（V2.0）与 0077（V2.1，表/列注释与存量数据改号 + icap_setting(key='module.numbering') V2.1 快照）；文档↔代码对齐由 .selftest/doc_align_audit.mjs 13 维门禁校验并接入 CI",
]);
sys.children.splice(anchor < 0 ? sys.children.length : anchor + 1, 0, numbering);

// 3.2 功能模块：保留模块级/页面级手写说明，页面与功能点按 menu.ts 重建
const orphanPageNotes = [];
let notesKept = 0;
for (const mo of modules) {
  const bn = fm.children.find((n) => isModule(n.title, mo));
  if (!bn) {
    say(`HIT 基线缺模块 ${mo.key}`);
    continue;
  }
  const keepNotes = bn.children.filter((c) => !isPage(c.title));
  const pagePool = bn.children.filter((c) => isPage(c.title));
  bn.children = [];
  bn.title = `${mo.key} ${mo.title}`;
  for (const n of keepNotes) bn.children.push(reparent(n, bn.id));
  notesKept += keepNotes.length;
  for (const lf of mo.items) {
    const src = pagePool.find((c) => codeOf(c.title) === lf.code);
    const pg = src || node(bn.id, '', S_PAGE);
    const used = pg.children.filter((c) => !isFeat(c.title));
    pg.children = [];
    pg.title = `${lf.code} ${lf.title}${planned(lf.status)}`;
    for (const n of used) pg.children.push(reparent(n, pg.id));
    notesKept += used.length;
    for (const f of lf.features) pg.children.push(node(pg.id, `${f.code} ${f.title}${planned(f.status)}`, S_FEATURE));
    bn.children.push(pg);
  }
  // 基线有、V2.1 菜单已取消的页面：编号节点不保留，手写说明挂到模块下避免信息丢失
  for (const c of pagePool) {
    if (bn.children.includes(c)) continue;
    const notes = (c.children || []).filter((x) => !isFeat(x.title));
    for (const n of notes) bn.children.push(reparent(n, bn.id));
    orphanPageNotes.push(`${codeOf(c.title)} ${plain(c.title)}${notes.length ? '（说明已并入模块）' : ''}`);
  }
}
const staleModules = fm.children.filter((n) => !modules.some((m) => isModule(n.title, m)) && !isPage(n.title));
for (const n of staleModules) say(`HIT 基线多余模块 ${codeOf(n.title)}`);

// ── 4. 技术架构 / 合规与治理（V2.1 补充分支，规模数字由 .selftest 导出件派生，不手抄）─────
let dbLine = 'PostgreSQL 16 + pgvector（主库）';
try {
  const sd = JSON.parse(readFileSync(join(ROOT, '.selftest/schema_dump.json'), 'utf8'));
  const commented = sd.columns.filter((c) => c.comment).length;
  const pct = Math.round((commented / sd.columns.length) * 100);
  dbLine = `PostgreSQL 16 + pgvector：${sd.tables.length} 表 / ${sd.columns.length} 列（${commented} 列中文注释，覆盖率约 ${pct}%）/ ${sd.fks.length} 外键 / ${sd.checks.length} CHECK / ${sd.indexes.length} 索引 / ${sd.triggers.length} 触发器 / 1 物化视图`;
  say(`实库快照（schema_dump.json ${sd.generatedAt}）：${sd.tables.length} 表 / ${sd.columns.length} 列 / ${commented} 注释`);
} catch {
  say('INFO 未读到 .selftest/schema_dump.json，数据规模行沿用上一版口径（请先跑 dump_schema.mjs）');
}
// 迁移条数含字母后缀补丁（0002b / 0004c 等），按文件名序取首尾号
const migFiles = readdirSync(join(ROOT, 'packages/db/migrations')).filter((f) => /^\d{4}[a-z]*_.+\.sql$/.test(f)).sort();
const migRange = migFiles.length ? `${migFiles[0].slice(0, 4)}..${migFiles[migFiles.length - 1].slice(0, 4)}` : '—';
let permLine = '行级与范围控制：角色 × 能力点 × scope（self/team/department/company）后端裁决';
try {
  const aux = JSON.parse(readFileSync(join(ROOT, '.selftest/dd_aux.json'), 'utf8'));
  const cr = readFileSync(join(ROOT, '.selftest/cap_recon.txt'), 'utf8');
  const routeCaps = Number((cr.match(/routeCaps=(\d+)/) || [])[1]);
  const dbCaps = aux.capTable.length;
  if (!routeCaps) throw new Error('no routeCaps');
  permLine = `行级与范围控制：${aux.roles.length} 个内置角色 × ${dbCaps} 个能力点（${routeCaps} 个有 HTTP 入口、${dbCaps - routeCaps} 个权限目录预留）× scope（self/team/department/company）后端裁决`;
} catch {
  say('INFO 未读到 dd_aux.json / cap_recon.txt，权限规模行沿用通用口径');
}
const arch = node('root', '技术架构', S_BRANCH, { randomLineColor: '#E19873' });
arch.children = [
  group(arch.id, '工程形态', [
    'pnpm workspace + turbo 单仓多包（全 TypeScript）',
    'apps/web：React 18 + Vite 5 + antd 5 + @tanstack/react-query',
    'apps/icap-api：NestJS REST API（Controller → Service → @icap/domain 分层）',
    'apps/agent-core：Agent 运行时与安全护栏（工具授权、注入检测、DLP、审计）',
    'apps/crawler-worker：渠道采集适配器（邮件 IMAP / LinkedIn / Facebook / Instagram / WhatsApp / 官网表单）',
    'packages/domain：业务纯逻辑（状态机、门控、规则、SLA），无 IO 依赖、可单测',
    `packages/db：手写 pg 迁移 ${migRange}（${migFiles.length} 条）+ 三套数据库账号（owner / app / projection）`,
    'packages/contracts：跨包类型契约',
  ]),
  group(arch.id, '质量与交付', [
    'turbo run lint / typecheck / build / test（ESLint 9 + typescript-eslint、tsc --noEmit、vitest）',
    'CI：GitHub Actions 跑 lint + typecheck + build + test + 文档对齐门禁（TOTAL_HITS>0 即失败）',
    '部署：infra/docker-compose.yml + nginx + deploy.sh / rollback.sh（镜像 Dockerfile.web / api / agent）',
    '运维自检：数据库自检（M9-06）逐项列表 + .selftest 探针脚本回归',
  ]),
  group(arch.id, '数据与安全', [
    dbLine,
    '仅追加留痕：inquiry_raw、agent_audit_event、rule_change_request 等由触发器拒绝 UPDATE/DELETE',
    permLine,
    '破坏性批量操作：前镜像快照 + 超阈值审批 + 整轮回滚（M9-05）',
    '凭据治理：数据源口令只存 KMS 引用，明文绝不落库；飞书凭据占位符化托管',
  ]),
];
const gov = node('root', '合规与治理', S_BRANCH, { randomLineColor: '#EED484' });
gov.children = [
  group(gov.id, '跨境数据治理', [
    '跨境合规门禁（M9-07）：三要素联签 + 出境字段最小化清单',
    '境外采集与审核（新加坡侧）：境外 Agent 审核规则与变更会签（M6-09）',
    '出境数据防泄漏扫描（M8-07）+ 入站注入安全检测（M8-06）',
    '制裁 / 出口管制 / 高风险国筛查为红线，命中即不得判「通过」，不可被关闭',
  ]),
  group(gov.id, '人机协同纪律', [
    'AI 草稿 100% 人工审定后方可发送；承诺类须主管及以上',
    'AI 只能引用已验证知识（M7-02 证据分级门控）',
    '名单覆盖非全量一律不给绿灯；任何情形不自动确认可开发',
    'Agent 动作授权 allow / ask / deny 三态，硬规则不可降级（M9-05 / M6-08）',
  ]),
  group(gov.id, '可追溯性', [
    '每次 AI 判定、人工改判、规则变更、越权拦截均留痕（trace_id 串联）',
    '规则 / 报价 / 知识一律版本链，修订不覆盖已批准版本',
    '历史文档（PRD V1.5 / PDP V1.0 时代正文）保留旧编号，V2.1 版本文档顶部附新旧编号对照表',
  ]),
];

// ── 5. 组装并写文件 ────────────────────────────────────────────────────────────
el.title = el.title.replace('V2.0', 'V2.1');
el.children = [sys, fm, arch, gov];
for (const c of el.children) {
  c.parent = 'root';
  c.lineStyle = c.lineStyle && Object.keys(c.lineStyle).length ? c.lineStyle : { randomLineColor: '#729B8D' };
  if (!c.style || !Object.keys(c.style).length) c.style = S_BRANCH;
}
base.meta.diagramInfo.title = 'ICAP系统设计思维导图V2.1';
writeFileSync(OUT, JSON.stringify(base), 'utf8');

// ── 6. 校验：编号全覆盖 + 手写说明零丢失 ───────────────────────────────────────
const newRows = flatten(JSON.parse(readFileSync(OUT, 'utf8')).diagram.elements);
const seen = new Map();
for (const r of newRows) {
  const c = codeOf(r.t);
  if (c && !seen.has(c)) seen.set(c, r.t);
}
const wantCodes = new Set([...modules.map((m) => m.key), ...leaves.map((l) => l.code), ...feats.map((f) => f.code)]);
const missing = [...wantCodes].filter((c) => !seen.has(c));
const extra = [...seen.keys()].filter((c) => !wantCodes.has(c));
const newTexts = new Map();
for (const r of newRows) newTexts.set(r.t, (newTexts.get(r.t) || 0) + 1);
const lostNotes = [];
const replacedWording = [];
for (const r of baseRows) {
  if (r.d === 0) continue;
  if (!isStruct(r.t)) {
    if (!newTexts.has(r.t)) lostNotes.push(r.t);
  } else if (!newTexts.has(r.t)) {
    replacedWording.push(`${codeOf(r.t)} ${r.t.slice(codeOf(r.t).length).trim()}`);
  }
}
say('');
say(`输出：一级分支 ${el.children.length} 个 / 文本节点 ${newRows.length} 个 / 带编号节点 ${seen.size} 个（期望 ${wantCodes.size}）`);
say(`编号缺失 ${missing.length}${missing.length ? ' -> ' + missing.join(' ') : ''}`);
say(`编号多余 ${extra.length}${extra.length ? ' -> ' + extra.join(' ') : ''}`);
say(`保留的手写说明节点 ${notesKept} 个；基线已取消页面 ${orphanPageNotes.length} 个 -> ${orphanPageNotes.join(' | ') || '无'}`);
say(`手写说明丢失（应为 0）：${lostNotes.length}${lostNotes.length ? '\n  ' + lostNotes.join('\n  ') : ''}`);
say(`被 V2.1 口径替换的基线编号措辞 ${replacedWording.length} 条：`);
for (const w of replacedWording) say(`  ${w}`);
writeFileSync(RPT, R.join('\n') + '\n', 'utf8');
writeFileSync(
  TREE,
  `ICAP系统设计思维导图V2.1 节点树（文本节点 ${newRows.length} / 带编号 ${seen.size}）\n` +
    newRows.map((r) => `${'  '.repeat(r.d)}${r.t}`).join('\n') +
    '\n',
  'utf8',
);
console.log(`nodes=${newRows.length} codes=${seen.size} missing=${missing.length} extra=${extra.length} lostNotes=${lostNotes.length} replaced=${replacedWording.length}`);
if (missing.length || extra.length || lostNotes.length) process.exit(1);

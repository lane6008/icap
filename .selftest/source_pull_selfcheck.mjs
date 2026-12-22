// 自测：M2-03 页面级「手动全量拉取 / 手动选择渠道拉取」改造（纯静态门，不真发拉取，避免产生询盘与改健康度）。
// 口径来源：apps/web/src/nav/specs/inquiry.ts（页面动作）+ pages/ops/SourcePullModal.tsx（组件）+ OpsPage/types（框架接线）。
// 运行：node .selftest/source_pull_selfcheck.mjs
import { readFileSync } from 'node:fs';

const R = 'e:/0-Qoder/0-ICAP';
const read = (p) => readFileSync(`${R}/${p}`, 'utf8');

let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) console.log(`  [ok] ${name}`);
  else {
    fail += 1;
    console.log(`  [FAIL] ${name} ${extra}`);
  }
};

const inq = read('apps/web/src/nav/specs/inquiry.ts');
const types = read('apps/web/src/pages/ops/types.ts');
const ops = read('apps/web/src/pages/ops/OpsPage.tsx');
const modal = read('apps/web/src/pages/ops/SourcePullModal.tsx');

// ── P. 页面规格 ────────────────────────────────────────────────
check('P1 全量拉取动作存在（key=pullall + component=source-pull）',
  /const ACT_PULL_ALL_SOURCES: ActionDef = \{[\s\S]*?key: 'pullall'[\s\S]*?component: 'source-pull'/.test(inq));
check('P2 选择渠道拉取动作存在（key=pullselect + component=source-pull）',
  /const ACT_PULL_SELECTED_SOURCES: ActionDef = \{[\s\S]*?key: 'pullselect'[\s\S]*?component: 'source-pull'/.test(inq));
check('P3 两动作均标注结果提示（拉取 成功/失败/降级 + 新增询盘线索）',
  /拉取成功 \/ 失败 \/ 降级[\s\S]*新增询盘线索/.test(inq));
check('P4 M2/sources 页面级动作 = 全量 + 选择两个（不再挂旧 ACT_PULL_CHANNEL）',
  /'M2\/sources':\s*\{\s*actions:\s*\[ACT_PULL_ALL_SOURCES,\s*ACT_PULL_SELECTED_SOURCES\],/.test(inq));
check('P4b 旧「主动拉取渠道」已从 M2/sources 移除，但 M2/ledger 仍保留 ACT_PULL_CHANNEL',
  !/'M2\/sources':\s*\{[^}]*ACT_PULL_CHANNEL/.test(inq) && /'M2\/ledger':\s*\{[^}]*ACT_PULL_CHANNEL/.test(inq));

// ── Q. 框架接线 ────────────────────────────────────────────────
check('Q1 types.ts component 联合已含 source-pull',
  types.includes("'source-pull'"));
check('Q2 OpsPage 已 import 并渲染 SourcePullModal（传 mode/onDone）',
  ops.includes("import { SourcePullModal }") && ops.includes('<SourcePullModal') &&
  ops.includes('mode={sourcePull?.mode') && ops.includes("invalidateQueries({ queryKey: ['ops'] })"));
check('Q3 OpsPage 按 action.key 分模式（pullall→all，其余→select）',
  ops.includes("a.component === 'source-pull'") && ops.includes("a.key === 'pullall' ? 'all' : 'select'"));

// ── R. 组件行为口径 ─────────────────────────────────────────────
check('R1 读已启用可拉取源：GET /ingest/sources?scenario=inquiry_collect',
  modal.includes("apiGet<Record<string, unknown>[]>('/ingest/sources', { scenario: 'inquiry_collect' })"));
check('R2 过滤口径与行内拉取一致（排除未启用 / card / gemini_search）',
  modal.includes('r.enabled !== false') && modal.includes("r.channel_type !== 'card'") && modal.includes("r.channel_type !== 'gemini_search'"));
check('R3 复用行内既有拉取端点 POST /ingest/pull/:channel_type?sourceId=（不新增后端）',
  modal.includes('/ingest/pull/') && modal.includes('?sourceId='));
check('R4 结果三态映射：degraded→failed、有 errors→degraded、否则 success',
  modal.includes("degraded === true ? 'failed'") && modal.includes("errors.length > 0 ? 'degraded'") && modal.includes("'success'"));
check('R5 逐源提示文案含「拉取成功/降级/失败」与「新增询盘线索 …条」',
  modal.includes('拉取成功') && modal.includes('拉取降级') && modal.includes('拉取失败') && modal.includes('新增询盘线索'));
check('R6 select 模式给多选 Select、all 模式直接列全部（无二次确认弹窗，点按钮即拉）',
  modal.includes('mode="multiple"') && modal.includes("mode === 'all' ? '开始全量拉取'"));
check('R7 弹窗主体内部滚动（maxHeight 72vh + centered，遵守弹窗纪律）',
  modal.includes("maxHeight: '72vh'") && modal.includes('overflowY: ' + "'auto'") && modal.includes('centered'));

console.log(`source_pull_selfcheck: fails=${fail}`);
process.exit(fail === 0 ? 0 : 1);

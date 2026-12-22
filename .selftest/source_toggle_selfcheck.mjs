// 自测：M2-03 采集数据源改造 —— 取消页面级「数据源选择」、改行内「停用 / 启用」切换、去掉「业务场景」「启用」两列。
// 口径来源：apps/web/src/nav/specs/inquiry.ts（前端规格）+ IngestService（业务口写路径与列表读路径）。
// 纪律：运行时部分只在服务层做一次 开→关→开 往返并复原 enabled，不走 HTTP（不影响已登录会话）、不留审计行。
// 运行：node --env-file=.env .selftest/source_toggle_selfcheck.mjs（需 icap-api 已 build）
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

// ── A. 前端规格（静态）────────────────────────────────────────────
const inq = read('apps/web/src/nav/specs/inquiry.ts');
const shared = read('apps/web/src/nav/specs/shared.ts');
const sys = read('apps/web/src/nav/specs/system.ts');
const types = read('apps/web/src/pages/ops/types.ts');
const ops = read('apps/web/src/pages/ops/OpsPage.tsx');

check('A1 页面级「数据源选择」动作已删除（无 label/常量/批量端点残留）',
  !inq.includes("label: '数据源选择'") && !inq.includes('ACT_SELECT_SOURCE') && !inq.includes('/ingest/sources/plan'));
check('A2 M2/sources 页面级已换为手动全量 / 选择渠道两个拉取按钮',
  /'M2\/sources':\s*\{\s*actions:\s*\[ACT_PULL_ALL_SOURCES,\s*ACT_PULL_SELECTED_SOURCES\],/.test(inq));

const toggle = /const ACT_TOGGLE_SOURCE_ROW: ActionDef = \{[\s\S]*?\n\};/.exec(inq)?.[0] ?? '';
check('A3 行内启停按钮存在且为 direct（点击即执行，不弹窗）',
  toggle.includes("key: 'togglesource'") && toggle.includes('direct: true'), toggle.slice(0, 60));
check('A4 走业务口单条采集计划端点 PATCH /ingest/sources/:id/plan',
  toggle.includes("path: '/ingest/sources/:id/plan'") && toggle.includes("method: 'PATCH'"));
check('A5 圆形启停形态三字段齐备（形态/当前态/钮内字）',
  toggle.includes("directControl: 'toggle'") && toggle.includes('toggleOn:') && toggle.includes("toggleText:") &&
  toggle.includes("'启'") && toggle.includes("'停'"));
check('A5b 旧的按钮动态文案与拨动开关字段不残留（已改圆形启停钮）',
  !inq.includes('directLabel') && !inq.includes('directConfirm') && !inq.includes('switchState') && !inq.includes('switchText') &&
  !types.includes('directLabel') && !types.includes('directConfirm') && !types.includes('switchState') && !types.includes('switchText'));
check('A6 请求体只提交 enabled（不夹带其它计划/配置字段）',
  /directBody:\s*\(row\)\s*=>\s*\(\{\s*enabled:\s*row\.enabled === false\s*\}\)/.test(toggle));
check('A7 按钮可见性按 channel:plan 授权角色收窄',
  /roles:\s*\[\s*'marketing_manager',\s*'ops_supervisor'\s*\]/.test(toggle));
check('A8 行操作把「启 / 停」圆钮排在最前', /rowActions:\s*\[\s*ACT_TOGGLE_SOURCE_ROW,/.test(inq));

const m2cols = /const M2_LIST_SOURCES: ListDef = \{[\s\S]*?\n\};/.exec(inq)?.[0] ?? '';
check('A9 M2 列表去掉「业务场景」「启用」两列',
  m2cols.includes("c.key !== 'scenario_labels'") && m2cols.includes("c.key !== 'enabled'"));
check('A10 M9-01 仍用全量 LIST_SOURCES，两列不受影响',
  sys.includes('lists: [LIST_SOURCES]') && shared.includes("key: 'scenario_labels'") && shared.includes("key: 'enabled', label: '启用'"));

check('A11 规格层新增的 direct 扩展字段已声明',
  types.includes("directControl?: 'button' | 'toggle'") && types.includes('toggleOn?:') &&
  types.includes('toggleText?:') && types.includes('directBody?:'));
check('A12 OpsPage 已按圆形启停钮渲染（circle + 当前态 + 钮内字 + 随行请求体）',
  ops.includes('shape="circle"') && ops.includes('a.toggleOn?.(row)') && ops.includes('a.toggleText?.(row)') && ops.includes('a.directBody?.(row)'));
check('A12b 配色口径：启用=浅红底、停用=浅灰底',
  ops.includes("background: '#ffccc7'") && ops.includes("background: '#f2f3f5'"));
// 口径守卫：pullChannel 不校验 enabled，所以停用文案不得声称“手动拉取也不再取”；
// 若日后给 pullChannel 加上 enabled 硬门，本条会红，需同步改掉文案与调度器口径。
check('A13 停用文案不夸大（明示手动拉取仍可补拉）',
  toggle.includes('定时采集不再取该源') && toggle.includes('仍可临时补拉') && !toggle.includes('与手动拉取都不再'),
  toggle.slice(0, 200));

// ── B. 写路径与列表读路径（服务层，真实库）──────────────────────────
const { appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { IngestService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/ingest/ingest.service.js');
const svc = new IngestService();

const pick = await appPool.query(
  `SELECT id, label, enabled FROM collection_source
    WHERE deleted_at IS NULL AND scenarios @> ARRAY['inquiry_collect']::varchar(32)[]
    ORDER BY id LIMIT 1`,
);
const src = pick.rows[0];
check('B1 取到一条可参与询盘采集的数据源', !!src, JSON.stringify(pick.rows));

if (src) {
  const before = src.enabled === true;
  await svc.updateSource(Number(src.id), { enabled: !before });
  const listed = (await svc.listSources({ scenario: 'inquiry_collect' })).find((r) => Number(r.id) === Number(src.id));
  check('B2 停用/启用后列表读路径即时反映新状态', listed && listed.enabled === !before,
    `db=${before} listed=${listed?.enabled}`);
  check('B3 本页列表仍不含背调取证专用源（gemini_search）',
    !(await svc.listSources({ scenario: 'inquiry_collect' })).some((r) => r.channel_type === 'gemini_search'));
  check('B4 保留列「自动采集间隔」仍由列表返回（本页只读展示）',
    listed && 'pull_interval_min' in listed, Object.keys(listed ?? {}).join(','));

  await svc.updateSource(Number(src.id), { enabled: before }); // 复原
  const back = await appPool.query(`SELECT enabled FROM collection_source WHERE id=$1`, [src.id]);
  check('B5 已复原为初始启用态（自测不改动演示数据）', back.rows[0]?.enabled === before,
    `expect=${before} got=${back.rows[0]?.enabled}`);
}

await appPool.end();
console.log(`source_toggle_selfcheck: fails=${fail}`);
process.exit(fail === 0 ? 0 : 1);

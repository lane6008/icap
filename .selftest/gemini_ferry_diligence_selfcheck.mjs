// Gemini 联网搜索（背调新增数据源）+ 业务场景维度 + 摆渡场景化 端到端自测。
// 覆盖：
//  A) M9 数据源列表：gemini_search 行回显、排在末尾、场景列中文、敏感项 apiKey 不回显
//  B) 场景视图：/ingest/sources?scenario= 过滤 与 /ingest/sources/scenario/background_check（不含 config）
//  C) Gemini 配置硬校验（非法模型/关闭联网检索即拒）+ 留空即不改 + 非敏感项覆盖
//  D) registerSource upsert：重复登记不丢已录 apiKey、可改场景关联
//  E) 场景×触发兼容性纯函数：背调采集禁止定时自动
//  F) 摆渡：系统内部采集入队（scenario/trigger_mode/source_id/prefix）+ 分钟窗幂等 + 场景不匹配即拒 + 境内源不得出境 + M9「测试摆渡」空清单自测任务
//  G) 摆渡列表按业务场景过滤
//  H) M3 选源发起背调 → Agent 汇总（sources 快照落库、证据层归因、境外源联动入队、失败留痕）
//  I) 现场还原（自测产物全部清理）
// 前提：API 已启动（127.0.0.1:3001）、0037 迁移已 apply、demo 账号 admin/Demo@2026。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { appPool, ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const domain = await import('file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js');

const BASE = 'http://127.0.0.1:3001/api';
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
if (!login.ok) throw new Error(`login failed: ${login.status}`);
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const H = { 'content-type': 'application/json', cookie };

let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail += 1;
  console.log(`   ${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
};
const call = async (method, path, body) => {
  const res = await fetch(`${BASE}${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
};

const RUN = `selftest-gemini-${Date.now()}`;
const GEMINI_LABEL = 'Gemini 联网搜索';
const TMP_LABEL = `${GEMINI_LABEL}（自测临时行）`;

// 现场快照（收尾还原）
const geminiRow = async () =>
  (await appPool.query(`SELECT id, scenarios, config FROM collection_source WHERE channel_type='gemini_search' AND label=$1 AND deleted_at IS NULL`, [GEMINI_LABEL])).rows[0];
const g0 = await geminiRow();
if (!g0) throw new Error('未找到 Gemini 联网搜索数据源（0037 是否已 apply / demo_seed 是否已灌）');
const GID = Number(g0.id);
const GCFG0 = JSON.stringify(g0.config ?? {});
const GSCN0 = g0.scenarios;

// —— A) M9 数据源列表
console.log('A) M9 采集数据源列表 · Gemini 行与场景列');
const listRes = await call('GET', '/ingest/sources');
const list = listRes.data ?? [];
const gm = list.find((r) => r.channel_type === 'gemini_search');
check('gemini_search 出现在数据源列表', !!gm, `status=${listRes.status}`);
check('渠道码值已进入 domain 枚举', domain.isChannel('gemini_search'));
check('排在业务主线末尾（背调专用源）', list.map((r) => r.channel_type).lastIndexOf('gemini_search') === list.length - 1, list.map((r) => r.channel_type).join(','));
check('scenarios 只含 background_check（不参与询盘采集）', JSON.stringify(gm?.scenarios) === JSON.stringify(['background_check']), JSON.stringify(gm?.scenarios));
check('scenario_labels 给中文', gm?.scenario_labels === domain.SCENARIO_LABELS.background_check, String(gm?.scenario_labels));
check('region=sg（新加坡前置区执行检索）', gm?.region === 'sg', String(gm?.region));
check('config 回显非敏感项', gm?.config?.model === 'gemini-2.5-pro' && gm?.config?.searchGrounding === true, JSON.stringify(gm?.config));
check('apiKey 属敏感项不回显', !('apiKey' in (gm?.config ?? {})));

// —— B) 场景视图
console.log('B) 场景视图（列表过滤 + 背调可选源接口）');
const bgList = (await call('GET', '/ingest/sources/scenario/background_check')).data ?? [];
const icList = (await call('GET', '/ingest/sources?scenario=inquiry_collect')).data ?? [];
check('背调场景源含 Gemini', bgList.some((s) => Number(s.id) === GID), `n=${bgList.length} ids=${bgList.map((s) => s.id).join(',')}`);
check('背调场景源不吐 config（凭据不出接口）', bgList.every((s) => !('config' in s)));
check('背调场景源含 configured/health 扁平字段', bgList.every((s) => 'configured' in s && 'health' in s));
check('询盘采集场景过滤掉 Gemini', !icList.some((s) => s.channel_type === 'gemini_search'), `n=${icList.length}`);
check('未知场景参数不报错（回落全量）', (await call('GET', '/ingest/sources?scenario=nope')).status === 200);

// —— C) Gemini 配置硬校验 + 留空即不改
console.log('C) Gemini 配置弹窗提交口径');
const badModel = await call('PATCH', `/ingest/sources/${GID}`, { config: { model: 'gemini-1.0-ultra' } });
check('非法模型被拒（GEMINI_CONFIG_INVALID）', badModel.status === 400 && badModel.data?.code === 'GEMINI_CONFIG_INVALID', `${badModel.status} ${JSON.stringify(badModel.data?.message ?? badModel.data?.code)}`);
const noGround = await call('PATCH', `/ingest/sources/${GID}`, { config: { searchGrounding: false } });
check('关闭联网检索接地被拒', noGround.status === 400 && /联网|grounding|检索/.test(JSON.stringify(noGround.data)), `${noGround.status}`);
const badTimeout = await call('PATCH', `/ingest/sources/${GID}`, { config: { timeoutSec: 9999 } });
check('超时越界被拒', badTimeout.status === 400, String(badTimeout.status));
const setKey = await call('PATCH', `/ingest/sources/${GID}`, { config: { apiKey: `${RUN}-apikey`, timeoutSec: 90, maxOutputTokens: 4096 } });
check('合法配置保存成功', setKey.status === 201 || setKey.status === 200, String(setKey.status));
const rawAfterKey = (await geminiRow()).config;
check('apiKey 原值落库', rawAfterKey.apiKey === `${RUN}-apikey`, String(rawAfterKey.apiKey));
const blank = await call('PATCH', `/ingest/sources/${GID}`, { config: { apiKey: '', timeoutSec: 45 } });
check('再次提交（apiKey 留空）不报错', blank.status === 200 || blank.status === 201, String(blank.status));
const rawAfterBlank = (await geminiRow()).config;
check('留空即不改：apiKey 仍在', rawAfterBlank.apiKey === `${RUN}-apikey`, String(rawAfterBlank.apiKey));
check('非敏感项按本次覆盖', rawAfterBlank.timeoutSec === 45 && rawAfterBlank.maxOutputTokens === 4096, `timeout=${rawAfterBlank.timeoutSec}`);
const badScn = await call('PATCH', `/ingest/sources/${GID}`, { scenarios: ['nope'] });
check('全非法场景回落缺省并回 warnings', (badScn.status === 200 || badScn.status === 201) && Array.isArray(badScn.data?.warnings) && badScn.data.warnings.length > 0, JSON.stringify(badScn.data));
// 场景回落会把 Gemini 变成 inquiry_collect，须立刻改回，否则后续用例失真
await call('PATCH', `/ingest/sources/${GID}`, { scenarios: ['background_check'] });
check('场景改回背调采集', JSON.stringify((await geminiRow()).scenarios) === JSON.stringify(['background_check']));

// —— D) registerSource upsert
console.log('D) 登记接口（upsert 不丢已录密钥 + 场景关联）');
const reg1 = await call('POST', '/ingest/sources', {
  channelType: 'gemini_search',
  label: TMP_LABEL,
  region: 'sg',
  accessMode: 'api',
  scenarios: ['background_check'],
  config: { apiKey: `${RUN}-regkey`, model: 'gemini-2.5-flash' },
});
check('新增背调源登记成功', reg1.status === 201 || reg1.status === 200, `${reg1.status} ${JSON.stringify(reg1.data?.message ?? '')}`);
const tmpRow = async () => (await appPool.query(`SELECT id, scenarios, config FROM collection_source WHERE label=$1`, [TMP_LABEL])).rows[0];
const t1 = await tmpRow();
check('临时行场景与密钥落库', JSON.stringify(t1?.scenarios) === JSON.stringify(['background_check']) && t1?.config?.apiKey === `${RUN}-regkey`, JSON.stringify(t1?.config));
const reg2 = await call('POST', '/ingest/sources', {
  channelType: 'gemini_search',
  label: TMP_LABEL,
  region: 'sg',
  accessMode: 'api',
  scenarios: ['inquiry_collect', 'background_check'],
  config: { model: 'gemini-2.5-pro' },
});
const t2 = await tmpRow();
check('重复登记（upsert）不丢 apiKey', reg2.status === 200 || reg2.status === 201, String(reg2.status));
check('upsert 后 apiKey 保留、非敏感项更新', t2?.config?.apiKey === `${RUN}-regkey` && t2?.config?.model === 'gemini-2.5-pro', JSON.stringify(t2?.config));
check('upsert 可改双场景关联', JSON.stringify(t2?.scenarios) === JSON.stringify(['inquiry_collect', 'background_check']), JSON.stringify(t2?.scenarios));

// —— E) 场景×触发兼容性
console.log('E) 场景与触发方式兼容性（domain 纯函数）');
check('背调采集 + auto 非法', domain.validateScenarioTrigger('background_check', 'auto').length > 0);
check('背调采集 + manual 合法', domain.validateScenarioTrigger('background_check', 'manual').length === 0);
check('询盘采集 + auto 合法', domain.validateScenarioTrigger('inquiry_collect', 'auto').length === 0);
check('scenarioAllowsAuto 只对询盘采集为真', domain.scenarioAllowsAuto('inquiry_collect') === true && domain.scenarioAllowsAuto('background_check') === false);
check('去程前缀按场景分道', domain.FERRY_SCENARIO_PREFIX.inquiry_collect === 'tasks/collect/' && domain.FERRY_SCENARIO_PREFIX.background_check === 'tasks/diligence/');
check('任务编号形如 <场景>.<scope>.<分钟戳>', domain.buildFerryTaskId('inquiry_collect', 7, '202612121330') === 'inquiry_collect.7.202612121330');
check('背调源渠道方案为深调', domain.resolveDiligencePlan('gemini_search').plan === 'deep');

// —— F) 采集入队硬口径（调度器/背调联动复用同一方法）与 M9-02「测试摆渡」
console.log('F) 摆渡入队硬口径 + 测试摆渡（通道自测）');
const sgSrc = (await appPool.query(`SELECT id, label, scenarios FROM collection_source WHERE region='sg' AND enabled=true AND deleted_at IS NULL AND scenarios @> ARRAY['inquiry_collect']::varchar(32)[] ORDER BY id LIMIT 1`)).rows[0];
check('存在可测的境外询盘采集源', !!sgSrc, sgSrc?.label);
const beforeCnt = (await appPool.query(`SELECT count(*)::int AS n FROM ferry_task WHERE scenario='inquiry_collect' AND source_id=$1`, [sgSrc.id])).rows[0].n;
const c1 = await call('POST', `/ferry/collect/${sgSrc.id}`, {});
check('入队返回 taskId/allowed/blocked/dedup', (c1.status === 201 || c1.status === 200) && !!c1.data?.taskId, `${c1.status} ${JSON.stringify(c1.data?.message ?? c1.data)}`);
check('任务编号带场景前缀 inquiry_collect.', String(c1.data?.taskId ?? '').startsWith('inquiry_collect.'), String(c1.data?.taskId));
const task1 = (await appPool.query(`SELECT id, task_id, direction, prefix, scenario, trigger_mode, source_id, target_count, status FROM ferry_task WHERE task_id=$1`, [c1.data.taskId])).rows[0];
check('去程任务落库（outbound + tasks/collect/）', task1?.direction === 'outbound' && task1?.prefix === 'tasks/collect/', `${task1?.direction}/${task1?.prefix}`);
check('任务记录场景=询盘采集、触发=手动', task1?.scenario === 'inquiry_collect' && task1?.trigger_mode === 'manual', `${task1?.scenario}/${task1?.trigger_mode}`);
check('任务关联数据源编号', Number(task1?.source_id) === Number(sgSrc.id), String(task1?.source_id));
const c2 = await call('POST', `/ferry/collect/${sgSrc.id}`, {});
check('同分钟重复发起命中幂等（dedup）', c2.data?.dedup === true && c2.data?.taskId === c1.data?.taskId, JSON.stringify(c2.data));
const afterCnt = (await appPool.query(`SELECT count(*)::int AS n FROM ferry_task WHERE scenario='inquiry_collect' AND source_id=$1`, [sgSrc.id])).rows[0].n;
check('重复发起未新增任务行', afterCnt === beforeCnt + 1, `${beforeCnt}→${afterCnt}`);
const c3 = await call('POST', `/ferry/collect/${GID}`, {});
check('未关联询盘场景的源被拒（SOURCE_SCENARIO_MISMATCH）', c3.status === 400 && c3.data?.code === 'SOURCE_SCENARIO_MISMATCH', `${c3.status} ${JSON.stringify(c3.data?.message ?? '')}`);
check('拒绝文案点明场景', /背调|场景/.test(JSON.stringify(c3.data?.message ?? '')), JSON.stringify(c3.data?.message ?? c3.data?.error));
const c4 = await call('POST', `/ferry/collect/${GID}`, { scenario: 'background_check', triggerMode: 'auto' });
check('背调场景禁止定时自动触发（入队即拒）', c4.status === 400, String(c4.status));
const c5 = await call('POST', '/ferry/collect/999999999', {});
check('不存在的数据源被拒（SOURCE_NOT_FOUND）', c5.status === 400 && c5.data?.code === 'SOURCE_NOT_FOUND', String(c5.status));
// 地域收口：境内（cn）源本地直连、数据直接落广州，即便关联了询盘采集场景也不得入队摆渡（前端隐入口，此处验后端硬拦）
const cnSrc = (await appPool.query(`SELECT id, label FROM collection_source WHERE region='cn' AND enabled=true AND deleted_at IS NULL AND scenarios @> ARRAY['inquiry_collect']::varchar(32)[] ORDER BY id LIMIT 1`)).rows[0];
check('存在可测的境内采集源（负例）', !!cnSrc, cnSrc?.label);
const c6 = await call('POST', `/ferry/collect/${cnSrc.id}`, {});
check('境内源入队被拒（SOURCE_REGION_MISMATCH）', c6.status === 400 && c6.data?.code === 'SOURCE_REGION_MISMATCH', `${c6.status} ${JSON.stringify(c6.data?.code ?? c6.data)}`);
check('拒绝文案点明不涉及跨境摆渡', /跨境摆渡/.test(String(c6.data?.message ?? '')), String(c6.data?.message));
const cnCnt = (await appPool.query(`SELECT count(*)::int AS n FROM ferry_task WHERE source_id=$1`, [cnSrc.id])).rows[0].n;
check('境内源未产生任何摆渡任务行', cnCnt === 0, String(cnCnt));

// 测试摆渡：界面不再提供人工入队，只保留配置完通道后的自测（空清单、targetCount=0、不出境真实数据）
const p1 = await call('POST', `/ferry/probe/${sgSrc.id}`);
const pOk = p1.status === 201 || p1.status === 200;
check('境外源发起自测成功（或通道硬口径不合法时明确拒绝）', pOk || (p1.status === 400 && p1.data?.code === 'FERRY_CHANNEL_INVALID'), `${p1.status} ${JSON.stringify(p1.data?.code ?? p1.data?.message ?? '')}`);
if (pOk) {
  check('自测回显 taskId/ready/warnings', !!p1.data?.taskId && typeof p1.data?.ready === 'boolean' && Array.isArray(p1.data?.warnings), JSON.stringify(p1.data));
  check('自测任务号形如 probe.<sourceId>.<戳>', String(p1.data.taskId).startsWith(`probe.${sgSrc.id}.`), String(p1.data.taskId));
  const probeTask = (await appPool.query(`SELECT id, direction, prefix, scenario, trigger_mode, target_count, manifest, source_id FROM ferry_task WHERE task_id=$1`, [p1.data.taskId])).rows[0];
  check('自测任务落库 tasks/probe/ 去程', probeTask?.direction === 'outbound' && probeTask?.prefix === 'tasks/probe/', `${probeTask?.direction}/${probeTask?.prefix}`);
  const probeManifest = typeof probeTask?.manifest === 'string' ? JSON.parse(probeTask.manifest) : probeTask?.manifest;
  check('自测任务不出境任何字段（清单为空、目标数 0）', Array.isArray(probeManifest) && probeManifest.length === 0 && Number(probeTask?.target_count) === 0, `${JSON.stringify(probeManifest)}/${probeTask?.target_count}`);
  const p2 = await call('POST', `/ferry/probe/${cnSrc.id}`);
  check('境内源无需自测（SOURCE_REGION_MISMATCH）', p2.status === 400 && p2.data?.code === 'SOURCE_REGION_MISMATCH', `${p2.status} ${JSON.stringify(p2.data?.code ?? '')}`);
} else {
  console.log('   SKIP 通道硬口径未通过，未发起自测任务（上面一项已验明确拒绝）');
}

// —— G) 列表按场景过滤（只验过滤语义；背调场景的存量行数取决于 demo 数据是否已重灌，不在此断言）
console.log('G) 摆渡任务列表场景过滤与新列');
const tasksAll = (await call('GET', '/ferry/tasks')).data ?? [];
const tasksIc = (await call('GET', '/ferry/tasks?scenario=inquiry_collect')).data ?? [];
check('按询盘场景过滤生效', tasksIc.length > 0 && tasksIc.every((t) => t.scenario === 'inquiry_collect'), `all=${tasksAll.length} ic=${tasksIc.length}`);
check('全量列表不少于询盘过滤', tasksAll.length >= tasksIc.length, `${tasksAll.length}>=${tasksIc.length}`);
check('列表含 scenario/trigger_mode/source_id/target_count', tasksAll.every((t) => 'scenario' in t && 'trigger_mode' in t && 'source_id' in t && 'target_count' in t));
check('非法场景参数不报错（回落全量）', (await call('GET', '/ferry/tasks?scenario=nope')).status === 200);

// —— H) M3 选源发起背调 → Agent 汇总
console.log('H) M3 选源发起背调 + Agent 汇总 + 跨境联动');
const inq = (await appPool.query(`SELECT id, channel FROM inquiry WHERE deleted_at IS NULL ORDER BY id LIMIT 1`)).rows[0];
const d1 = await call('POST', '/diligence/run', {
  inquiryId: inq.id,
  channel: inq.channel,
  company: { name: `${RUN} CO`, domain: 'selftest-gemini.example.com' },
  paymentType: 'lc_usance',
  isNewCustomer: true,
  sourceIds: [GID],
});
check('选源发起背调成功', d1.status === 201 || d1.status === 200, `${d1.status} ${JSON.stringify(d1.data?.message ?? '')}`);
check('返回本次选用的数据源快照', d1.data?.sources?.[0]?.id === GID && d1.data?.sources?.[0]?.channel === 'gemini_search', JSON.stringify(d1.data?.sources));
check('快照带 8 个检索角度', (d1.data?.sources?.[0]?.angles ?? []).length === 8, JSON.stringify(d1.data?.sources?.[0]?.angles));
check('快照带分渠道背调方案数据源', Array.isArray(d1.data?.sources?.[0]?.dataSources) && d1.data.sources[0].dataSources.includes('gemini_web_search'), JSON.stringify(d1.data?.sources?.[0]?.dataSources));
check('境外源联动入队去程摆渡任务', (d1.data?.ferryTasks ?? []).length === 1 && String(d1.data.ferryTasks[0].taskId).startsWith('background_check.'), JSON.stringify(d1.data?.ferryTasks));
check('联动失败原因数组存在（无失败即为空）', Array.isArray(d1.data?.ferryErrors));
const rep = (await call('GET', `/diligence/${d1.data.id}`)).data ?? {};
check('报告落库 sources 快照', JSON.stringify((rep.sources ?? []).map((s) => s.id)) === JSON.stringify([GID]), JSON.stringify(rep.sources));
const ev = rep.evidence ?? [];
check('8 层证据链齐备', ev.length === 8, `n=${ev.length}`);
check('未取证层归因到 Gemini 检索角度', ev.filter((e) => !e.verified).every((e) => String(e.source).startsWith('gemini_web_search:')), JSON.stringify(ev.slice(0, 2).map((e) => [e.layer, e.source])));
check('归因不伪造已验证', ev.every((e) => (String(e.source).startsWith('gemini_web_search:') ? e.verified !== true : true)));
check('背调任务落库场景=背调采集', (await appPool.query(`SELECT scenario, trigger_mode FROM ferry_task WHERE task_id=$1`, [d1.data.ferryTasks[0].taskId])).rows[0]?.scenario === 'background_check');
// 背调场景的列表过滤（此时库里确定有一条刚入队的背调任务）
const tasksBg = (await call('GET', '/ferry/tasks?scenario=background_check')).data ?? [];
check('按背调场景过滤只回背调任务且含联动新任务', tasksBg.length > 0 && tasksBg.every((t) => t.scenario === 'background_check') && tasksBg.some((t) => t.task_id === d1.data.ferryTasks[0].taskId), `n=${tasksBg.length}`);
const d2 = await call('POST', '/diligence/run', { inquiryId: inq.id, company: { name: `${RUN}-NOsrc CO` } });
check('不选源仍可用（向后兼容）', (d2.status === 201 || d2.status === 200) && (d2.data?.sources ?? []).length === 0 && (d2.data?.ferryTasks ?? []).length === 0, `${d2.status}`);
// 用 D 段的临时源改造成「只关联询盘采集」的负例（demo 既有源均已回填双场景，不能拿来当反例）
await call('PATCH', `/ingest/sources/${t2.id}`, { scenarios: ['inquiry_collect'] });
const d3 = await call('POST', '/diligence/run', { inquiryId: inq.id, company: { name: `${RUN}-NOsrc CO` }, sourceIds: [Number(t2.id)] });
check('未关联背调场景的源被拒（DILIGENCE_SOURCE_UNAVAILABLE）', d3.status === 400 && d3.data?.code === 'DILIGENCE_SOURCE_UNAVAILABLE', `${d3.status} ${JSON.stringify(d3.data?.message ?? '')}`);
const d4 = await call('POST', '/diligence/run', { inquiryId: inq.id, company: { name: `${RUN}-BADsrc CO` }, sourceIds: [999999999] });
check('不存在的源同样被拒（不静默降级）', d4.status === 400 && d4.data?.code === 'DILIGENCE_SOURCE_UNAVAILABLE', `${d4.status}`);
const audit = (await appPool.query(`SELECT payload FROM agent_audit_event WHERE output_ref=$1 ORDER BY id DESC LIMIT 1`, [String(d1.data.id)])).rows[0];
check('审计留痕含 sourceIds/ferryTasks', JSON.stringify(audit?.payload ?? {}).includes('sourceIds') && JSON.stringify(audit?.payload ?? {}).includes('ferryTasks'), JSON.stringify(audit?.payload ?? {}).slice(0, 120));

// —— I) 现场还原
console.log('I) 清理自测产物');
const oc = await ownerPool.connect();
try {
  await oc.query(`SET session_replication_role = replica`);
  const reportIds = [d1.data?.id, d2.data?.id].filter(Boolean);
  if (reportIds.length > 0) {
    await oc.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND actor_type='agent' AND output_ref = ANY($1::text[])`, [reportIds.map(String)]);
    await oc.query(`DELETE FROM review_queue WHERE org_id=1 AND queue_type='diligence_review' AND ref_type='inquiry' AND ref_id=$1`, [inq.id]);
    await oc.query(`DELETE FROM background_report WHERE org_id=1 AND id = ANY($1::bigint[])`, [reportIds]);
  }
  await oc.query(`DELETE FROM ferry_task WHERE org_id=1 AND task_id IN ($1,$2)`, [c1.data.taskId, d1.data?.ferryTasks?.[0]?.taskId ?? '-']);
  await oc.query(`DELETE FROM ferry_task WHERE org_id=1 AND task_id LIKE $1`, [`inquiry_collect.${sgSrc.id}.%`]);
  await oc.query(`DELETE FROM ferry_task WHERE org_id=1 AND task_id LIKE $1`, [`probe.${sgSrc.id}.%`]);
  await oc.query(`DELETE FROM collection_source WHERE org_id=1 AND label=$1`, [TMP_LABEL]);
  await oc.query(`UPDATE collection_source SET config=$1::jsonb, scenarios=$2::varchar(32)[] WHERE id=$3`, [GCFG0, GSCN0, GID]);
  await oc.query(`RESET session_replication_role`);
} finally {
  oc.release();
}
const gBack = await geminiRow();
check('Gemini 源配置与场景已还原', JSON.stringify(gBack?.config) === JSON.stringify(JSON.parse(GCFG0)) && JSON.stringify(gBack?.scenarios) === JSON.stringify(GSCN0), JSON.stringify(gBack?.config));
check('临时源已删除', (await appPool.query(`SELECT count(*)::int AS n FROM collection_source WHERE label=$1`, [TMP_LABEL])).rows[0].n === 0);
check('自测摆渡任务已清理', (await appPool.query(`SELECT count(*)::int AS n FROM ferry_task WHERE task_id LIKE '%selftest%' OR task_id=$1 OR task_id LIKE $2`, [c1.data.taskId, `probe.${sgSrc.id}.%`])).rows[0].n === 0);
check('自测背调报告已清理', (await appPool.query(`SELECT count(*)::int AS n FROM background_report WHERE id = ANY($1::bigint[])`, [[d1.data?.id, d2.data?.id].filter(Boolean)])).rows[0].n === 0);

console.log(fail === 0 ? `\n全部通过 ✅` : `\n存在 ${fail} 项失败 ❌`);
process.exit(fail === 0 ? 0 : 1);

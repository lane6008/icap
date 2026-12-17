// 事件时间轴（GET /funnel/events/:id）展示口径自检：
// ① 不输出「原/新跟进环节」「链路追踪号」「操作人编号」「事件编号」；
// ② 跟进环节变动并入「原因」文本，且 manual:/auto: 前缀转中文；
// ③「操作人」：人工经办为真实姓名（person.real_name），自动行为（Agent 留痕 / 无操作人 / auto 前缀）为「AI」。
// 临时询盘与事件由本脚本自建（属主连接 + session_replication_role=replica 绕仅追加守卫），结束即清理。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const RUN = `selftest-timeline-${Date.now()}`;
const lines = [];
const out = (s) => {
  console.log(s);
  lines.push(s);
};

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
});
await owner.connect();

async function api(path, { cookie } = {}) {
  const res = await fetch(`${BASE}${path}`, { headers: { connection: 'close', ...(cookie ? { cookie } : {}) } });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 保留原文 */
  }
  return { status: res.status, json, text };
}

async function login(username) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { cookie, status: res.status };
}

let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail++;
  out(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` | ${extra}` : ''}`);
};

let inqId = 0;
// 张三（sales_manager，person.real_name 有值）的用户编号必须动态取：
// demo_seed 每次重跑都会重建 icap_user，identity 只增不减，硬编码 id 会在重跑后失效（失效即回落成「AI」）。
const { rows: ar } = await owner.query(`SELECT u.id FROM icap_user u WHERE u.username='zhangsan' AND u.deleted_at IS NULL`);
const ACTOR_ZHANGSAN = Number(ar[0]?.id ?? 0);

try {
  const { rows: ir } = await owner.query(
    `INSERT INTO inquiry (org_id, channel, external_ref, status, funnel_stage, funnel_sub_stage, source)
     VALUES (1, 'website', $1, 'active', 'S5', 'S5-1', 'manual') RETURNING id`,
    [RUN],
  );
  inqId = Number(ir[0].id);
  out(`临时询盘 id=${inqId}`);

  const evs = [
    // 进入 S5：只有新跟进环节；人工触发
    ['S4', 'S5', null, 'S5-1', 'move', ACTOR_ZHANGSAN, 'manual: 背调放行，进入商机跟进', null],
    // S5 内推进：原/新跟进环节都有；auto 前缀（带经办人仍算自动）
    ['S5', 'S5', 'S5-1', 'S5-2', 'advance', ACTOR_ZHANGSAN, 'auto: 首响已发出', null],
    // 无操作人（系统触发）+ 无前缀历史中文原因
    ['S5', 'S5', 'S5-2', 'S5-3', 'advance', null, '二次跟进已发出，进入三次跟进', null],
    // 离开 S5：只有原跟进环节；无前缀人工原因
    ['S5', 'S6', 'S5-3', null, 'advance', ACTOR_ZHANGSAN, '报价审批通过', null],
    // Agent 留痕：即使带了 actor_user_id（种子数据同此口径）也算 AI
    ['S1', 'S2', null, null, 'auto', ACTOR_ZHANGSAN, '三道关通过，有效询盘入库（S1）', 'triage_agent'],
  ];
  for (const [from, to, fromSub, toSub, type, actor, reason, agent] of evs) {
    await owner.query(
      `INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, from_sub_stage, to_sub_stage, event_type, actor_user_id, actor_agent, reason, trace_id)
       VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [inqId, from, to, fromSub, toSub, type, actor, agent, reason, `${RUN}-${from}-${to}`],
    );
  }

  const ses = await login('zhangsan');
  out(`zhangsan login=${ses.status}`);
  const r = await api(`/funnel/events/${inqId}`, { cookie: ses.cookie });
  out(`GET /funnel/events/${inqId} => ${r.status}`);
  const rows = Array.isArray(r.json) ? r.json : [];
  check('接口返回 5 条事件', rows.length === 5, `status=${r.status} len=${rows.length}`);
  out(rows.map((x) => JSON.stringify(x)).join('\n'));

  const keys = Object.keys(rows[0] ?? {});
  out(`列键=${keys.join(',')}`);
  for (const banned of ['from_sub_stage', 'to_sub_stage', 'trace_id', 'actor_user_id', 'id']) {
    check(`已取消「${banned}」列`, rows.every((x) => !(banned in x)));
  }
  check(
    '只剩业务列',
    keys.join(',') === 'from_stage,to_stage,event_type,actor_name,reason,created_at',
    `keys=${keys.join(',')}`,
  );
  check('列顺序含 操作人/原因', keys.includes('actor_name') && keys.includes('reason'));
  check('人工经办为真实姓名（张三）', rows[0].actor_name === '张三', `actor_name=${rows[0].actor_name}`);
  check('无操作人的自动行为→AI', rows[2].actor_name === 'AI', `actor_name=${rows[2].actor_name}`);
  check('auto 前缀自动行为→AI（即便带经办人）', rows[1].actor_name === 'AI', `actor_name=${rows[1].actor_name}`);
  check('Agent 留痕→AI', rows[4].actor_name === 'AI', `actor_name=${rows[4].actor_name}`);
  check('无前缀人工原因仍为姓名', rows[3].actor_name === '张三', `actor_name=${rows[3].actor_name}`);
  check(
    '跟进环节并入原因（原→新）',
    String(rows[1].reason).includes('跟进环节：S5-1 首响 → S5-2 二次跟进'),
    `reason=${rows[1].reason}`,
  );
  check('manual 前缀转中文', String(rows[0].reason).startsWith('人工操作：'), `reason=${rows[0].reason}`);
  check('auto 前缀转中文', String(rows[1].reason).startsWith('系统自动：'), `reason=${rows[1].reason}`);
  check('落档表述（仅新环节）', String(rows[0].reason).includes('（跟进环节：落 S5-1 首响）'), `reason=${rows[0].reason}`);
  check('离开表述（仅原环节）', String(rows[3].reason).includes('（跟进环节：离开 S5-3 三次跟进）'), `reason=${rows[3].reason}`);
  check('历史无前缀原因原样透出', rows[2].reason === '二次跟进已发出，进入三次跟进（跟进环节：S5-2 二次跟进 → S5-3 三次跟进）', `reason=${rows[2].reason}`);

  // 既有种子数据核对：取一条已推进到 S5 且带跟进环节事件的演示询盘（DEMO-4014：首响→二次→三次）。
  // 同样不硬编码 inquiry.id（重跑种子后 id 会变）。
  const { rows: sr } = await owner.query(`SELECT id FROM inquiry WHERE external_ref='DEMO-4014' AND deleted_at IS NULL`);
  const seededId = Number(sr[0]?.id ?? 0);
  const seeded = await api(`/funnel/events/${seededId}`, { cookie: ses.cookie });
  const srows = Array.isArray(seeded.json) ? seeded.json : [];
  out(`种子询盘 DEMO-4014（id=${seededId}）=> ${seeded.status} 事件数=${srows.length}`);
  check(
    '种子数据无环节/追踪号/事件编号列，且操作人只为姓名或 AI',
    srows.length > 0 &&
      srows.every(
        (x) =>
          !('trace_id' in x) &&
          !('from_sub_stage' in x) &&
          !('id' in x) &&
          (x.actor_name === 'AI' || /^[\u4e00-\u9fa5]{2,}/.test(String(x.actor_name))),
      ),
    srows.map((x) => x.actor_name).join('/'),
  );
} catch (e) {
  fail++;
  out(`EXCEPTION ${(e && e.message) || e}`);
} finally {
  try {
    await owner.query(`SET session_replication_role = replica`);
    await owner.query(`DELETE FROM funnel_event WHERE org_id=1 AND inquiry_id=$1`, [inqId]);
    await owner.query(`DELETE FROM inquiry WHERE org_id=1 AND id=$1`, [inqId]);
    await owner.query(`RESET session_replication_role`);
    out(`cleanup done (inq=${inqId})`);
  } catch (e) {
    out(`CLEANUP-FAIL ${(e && e.message) || e}`);
  }
  await owner.end();
  out(`=== fail=${fail} ===`);
  writeFileSync('e:/0-Qoder/0-ICAP/.selftest/timeline_selfcheck.out.txt', lines.join('\n'));
}

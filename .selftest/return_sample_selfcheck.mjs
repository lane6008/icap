// 退单（POST /assign/return/:id）+ 寄样（/sample）接口实测。
// 临时数据由本脚本自建、结束即清理（属主连接 + session_replication_role=replica 绕过仅追加/投影守卫）。
// 覆盖：① S4 已派单可退（阶段回 S3 + 归属释放 + 事件留痕）；② S8 不可退（409 且归属不释放）；
//       ③ 寄样登记 / 列表 / 凭证读取。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const RUN = `selftest-ret-${Date.now()}`;
const lines = [];
const out = (s) => {
  console.log(s);
  lines.push(s);
};

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
});
await owner.connect();

async function api(path, { method = 'GET', body, cookie } = {}) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', connection: 'close', ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* 非 JSON 响应保留原文 */
      }
      return { status: res.status, json, text };
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  return { status: 0, json: null, text: '' };
}

// ── 登录（HttpOnly 会话 cookie）──────────────────────────────────────────
const loginRes = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', connection: 'close' },
  body: JSON.stringify({ username: 'demo', password: 'Demo@2026' }),
});
const cookie = (loginRes.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
out(`login status=${loginRes.status} cookie=${cookie ? 'ok' : 'MISSING'}`);
if (!cookie) {
  out('登录失败，终止');
  writeFileSync('.selftest/return_sample_selfcheck.out.txt', lines.join('\n'));
  process.exit(1);
}

const me = await owner.query(`SELECT id, person_id FROM icap_user WHERE username='demo'`);
out(`demo userId=${me.rows[0]?.id} personId=${me.rows[0]?.person_id ?? 'null'}`);
// 归属人用一位真实存在的销售人员（person 编号）：demo 账号未关联 person，认领/归属投影以 person 为准
const ownerRow = await owner.query(
  `SELECT u.person_id FROM icap_user u JOIN icap_user_role r ON r.user_id = u.id
    WHERE r.role_code='sales_rep' AND u.person_id IS NOT NULL ORDER BY u.id LIMIT 1`,
);
const personId = ownerRow.rows[0]?.person_id == null ? null : Number(ownerRow.rows[0].person_id);
out(`seed owner personId=${personId}`);

const created = [];
async function seedInquiry(stage) {
  const r = await owner.query(
    `INSERT INTO inquiry (org_id, customer_id, channel, external_ref, level, status, funnel_stage, source, owner_person_id)
     VALUES (1, NULL, 'website', $1, 'B', 'active', $2, 'auto', $3) RETURNING id`,
    [`${RUN}-${stage}`, stage, personId],
  );
  const id = Number(r.rows[0].id);
  created.push(id);
  return id;
}

let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail++;
  out(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` | ${extra}` : ''}`);
};

try {
  // ── ① S4 已派单 → 退单 ────────────────────────────────────────────────
  const inq1 = await seedInquiry('S4');
  const r1 = await api(`/assign/return/${inq1}`, {
    method: 'POST',
    body: { reason: '自检：归属人长期无响应' },
    cookie,
  });
  out(`return(S4) status=${r1.status} body=${JSON.stringify(r1.json ?? r1.text).slice(0, 300)}`);
  check('退单接口成功（200/201）', r1.status === 200 || r1.status === 201, `status=${r1.status}`);
  check('写入退单事件', r1.json?.stageEvent?.eventWritten === true, `from=${r1.json?.stageEvent?.fromStage} to=${r1.json?.stageEvent?.toStage}`);
  const st1 = await owner.query(`SELECT funnel_stage, funnel_sub_stage, owner_person_id FROM inquiry WHERE id=$1`, [inq1]);
  check('阶段回 S3', st1.rows[0]?.funnel_stage === 'S3', `stage=${st1.rows[0]?.funnel_stage}`);
  check('归属已释放', st1.rows[0]?.owner_person_id == null, `owner=${st1.rows[0]?.owner_person_id}`);
  const ev1 = await owner.query(`SELECT event_type, from_stage, to_stage, reason FROM funnel_event WHERE inquiry_id=$1 ORDER BY id`, [inq1]);
  check('事件流留痕 return', ev1.rows.some((e) => e.event_type === 'return' && e.to_stage === 'S3'), JSON.stringify(ev1.rows));

  // ── ② S8 终态不可退 ──────────────────────────────────────────────────
  const inq2 = await seedInquiry('S8');
  const r2 = await api(`/assign/return/${inq2}`, { method: 'POST', body: { reason: '自检：终态不应可退' }, cookie });
  out(`return(S8) status=${r2.status} body=${JSON.stringify(r2.json ?? r2.text).slice(0, 300)}`);
  check('S8 退单被拒 409', r2.status === 409);
  const st2 = await owner.query(`SELECT funnel_stage, owner_person_id FROM inquiry WHERE id=$1`, [inq2]);
  check('S8 归属未被释放', st2.rows[0]?.owner_person_id != null && st2.rows[0]?.funnel_stage === 'S8');

  // ── ③ 寄样登记 / 列表 / 凭证 ─────────────────────────────────────────
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const s1 = await api('/sample', {
    method: 'POST',
    body: { inquiryId: inq1, note: '自检：寄 2 套 30ml 玻璃瓶样品', voucher: { name: 'voucher.png', mime: 'image/png', data: png } },
    cookie,
  });
  out(`sample create status=${s1.status} body=${JSON.stringify(s1.json ?? s1.text).slice(0, 300)}`);
  check('寄样登记 201/200', s1.status === 200 || s1.status === 201, `id=${s1.json?.id}`);
  const sampleId = s1.json?.id;

  const s2 = await api(`/sample?inquiryId=${inq1}&limit=10`, { cookie });
  const rows = Array.isArray(s2.json) ? s2.json : [];
  out(`sample list status=${s2.status} rows=${rows.length} first=${JSON.stringify(rows[0] ?? null).slice(0, 300)}`);
  check('寄样列表可查', s2.status === 200 && rows.some((r) => Number(r.id) === Number(sampleId)));
  check('列表不回传凭证内容', rows.every((r) => r.voucher_data === undefined));

  const s3 = await api(`/sample/${sampleId}/voucher`, { cookie });
  check('凭证可读且内容一致', s3.status === 200 && s3.json?.data === png, `mime=${s3.json?.mime} size=${s3.json?.size}`);

  // 无理由退单应被拦
  const r3 = await api(`/assign/return/${inq2}`, { method: 'POST', body: { reason: '   ' }, cookie });
  check('空理由退单被拦 400', r3.status === 400, `status=${r3.status}`);
} catch (e) {
  fail++;
  out(`EXCEPTION ${(e && e.message) || e}`);
} finally {
  // ── 清理 ─────────────────────────────────────────────────────────────
  try {
    await owner.query(`SET session_replication_role = replica`);
    await owner.query(`DELETE FROM sample_record WHERE org_id=1 AND inquiry_id = ANY($1::bigint[])`, [created]);
    await owner.query(`DELETE FROM funnel_event WHERE org_id=1 AND inquiry_id = ANY($1::bigint[])`, [created]);
    await owner.query(
      `DELETE FROM ownership WHERE org_id=1 AND ((entity_type='inquiry' AND entity_id = ANY($1::bigint[])) OR (entity_type='customer' AND entity_id IN (SELECT customer_id FROM inquiry WHERE id = ANY($1::bigint[]) AND customer_id IS NOT NULL)))`,
      [created],
    );
    await owner.query(`DELETE FROM outbox_event WHERE org_id=1 AND payload->>'entityId' = ANY($1::text[])`, [created.map(String)]);
    await owner.query(`DELETE FROM inquiry WHERE org_id=1 AND id = ANY($1::bigint[])`, [created]);
    await owner.query(`RESET session_replication_role`);
    out(`cleanup done (${created.length} 条临时询盘)`);
  } catch (e) {
    out(`CLEANUP-FAIL ${(e && e.message) || e}`);
  }
  await owner.end();
  out(`=== fail=${fail} ===`);
  writeFileSync('.selftest/return_sample_selfcheck.out.txt', lines.join('\n'));
}

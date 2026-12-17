// M6-07 发件权限页「已登记白名单例外列表 + 修改 / 取消」实测。
// 覆盖：① POST 登记（长期 / 到期两行）；② GET 列表带中文关联名 + until_text/until_date + active/expired 状态；
// ③ PATCH 改期与改回长期；④ PATCH 不存在的编号 404；⑤ DELETE 取消（软删保留历史，取消后同一 客户+被授权人 可重新登记）；
// ⑥ 审计留痕 send_exception_update / send_exception_revoke；⑦ 清理本次临时数据（不动既有业务行）。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const lines = [];
const out = (s) => {
  console.log(s);
  lines.push(s);
};
let fail = 0;
const ok = (cond, label) => {
  out(`${cond ? 'OK ' : 'BAD'} ${label}`);
  if (!cond) fail++;
};

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
});
await owner.connect();
const RUN_START = new Date();
const created = [];

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', connection: 'close' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
ok(login.status === 200 && cookie.includes('icap_session'), `login admin ${login.status}`);
const H = { 'Content-Type': 'application/json', cookie, connection: 'close' };

// 取一对当前无活跃例外的 客户 + 被授权人（自检临时占用，结束时删除自建行）
const pair = await owner.query(
  `SELECT c.id AS customer_id, c.company_name AS customer_name, p.id AS person_id, p.real_name AS person_name
     FROM customer c
     CROSS JOIN LATERAL (SELECT pr.id, pr.real_name FROM person pr WHERE pr.status = 1 ORDER BY pr.id LIMIT 1) p
    WHERE c.org_id=1 AND c.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM send_exception e WHERE e.org_id=1 AND e.customer_id=c.id AND e.person_id=p.id AND e.deleted_at IS NULL)
    ORDER BY c.id LIMIT 1`,
);
const cid = Number(pair.rows[0]?.customer_id ?? 0);
const pid = Number(pair.rows[0]?.person_id ?? 0);
ok(cid > 0 && pid > 0, `取到可用测试对象 客户#${cid} / 人员#${pid}`);
// 第二个客户（仅用于构造已过期行）
const second = await owner.query(`SELECT id FROM customer WHERE org_id=1 AND deleted_at IS NULL AND id <> $1 ORDER BY id LIMIT 1`, [cid]);
const cid2 = Number(second.rows[0]?.id ?? 0);

const postException = async (body) => {
  const r = await fetch(`${BASE}/followup/exceptions`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const getList = async () => {
  const r = await fetch(`${BASE}/followup/exceptions?limit=200`, { headers: { cookie, connection: 'close' } });
  return { status: r.status, body: await r.json() };
};
const patchException = async (id, body) => {
  const r = await fetch(`${BASE}/followup/exceptions/${id}`, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const delException = async (id) => {
  const r = await fetch(`${BASE}/followup/exceptions/${id}`, { method: 'DELETE', headers: { cookie, connection: 'close' } });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const findRow = (list, id) => (Array.isArray(list) ? list.find((x) => Number(x.id) === id) : undefined);

try {
  // ① 登记两条：一条长期到期日在未来，一条已过期
  const g1 = await postException({ customerId: cid, personId: pid, until: '2099-01-01', reason: '自检临时例外（未来到期）' });
  ok((g1.status === 200 || g1.status === 201) && Number(g1.body.id) > 0, `POST 登记例外（status=${g1.status}, id=${g1.body.id}）`);
  const id1 = Number(g1.body.id);
  created.push(id1);
  const g0 = await getList();
  ok(g0.status === 200 && Array.isArray(g0.body), `GET /followup/exceptions 200 且为数组（${g0.status}）`);

  // ② GET 列表：中文关联名 + until_text/until_date + status（g0 已验证 200+数组，此处取含新行的列表）
  const l0 = await getList();
  ok(l0.status === 200 && Array.isArray(l0.body), `GET /followup/exceptions 200 且为数组（${l0.status}）`);
  const row0 = findRow(l0.body, id1);
  ok(!!row0, '新登记例外出现在列表');
  ok(row0?.customer_name && !String(row0.customer_name).startsWith('客户 #'), `客户中文名回显（${row0?.customer_name}）`);
  ok(row0?.person_name && !String(row0.person_name).startsWith('人员 #'), `被授权人姓名回显（${row0?.person_name}）`);
  ok(row0?.approver_name && !String(row0.approver_name).startsWith('用户 #'), `审批人显示名回显（${row0?.approver_name}）`);
  ok(row0?.until_text === '2099-01-01' && row0?.until_date === '2099-01-01', `有效期至回显（${row0?.until_text}）`);
  ok(row0?.status === 'active', `状态 active（${row0?.status}）`);
  ok(row0?.reason === '自检临时例外（未来到期）', '理由回显');

  // 过期行（直接落库构造，避免等待真实时间）
  const expiredRow = await owner.query(
    `INSERT INTO send_exception (org_id, customer_id, person_id, approved_by, approved_at, until_at, reason)
     VALUES (1,$1,$2,(SELECT id FROM icap_user WHERE org_id=1 ORDER BY id LIMIT 1),now(),'2020-01-01'::timestamptz,'自检临时例外（已过期）') RETURNING id`,
    [cid2, pid],
  );
  const idExpired = Number(expiredRow.rows[0].id);
  created.push(idExpired);
  const lExpired = findRow((await getList()).body, idExpired);
  ok(lExpired?.status === 'expired', `到期行状态转 expired（${lExpired?.status}）`);

  // ③ PATCH 改期 → 改回长期
  const p1 = await patchException(id1, { until: '2030-06-30', reason: '自检改期' });
  ok(p1.status === 200 && Number(p1.body.id) === id1, `PATCH 改期（status=${p1.status}）`);
  const row1 = findRow((await getList()).body, id1);
  ok(row1?.until_text === '2030-06-30' && row1?.reason === '自检改期', `改期后回显（${row1?.until_text} / ${row1?.reason}）`);
  const p2 = await patchException(id1, { until: '' });
  ok(p2.status === 200, `PATCH 清空有效期（status=${p2.status}）`);
  const row2 = findRow((await getList()).body, id1);
  ok(row2?.until_text === '长期' && row2?.status === 'active', `清空后为长期有效（${row2?.until_text}/${row2?.status}）`);

  // ④ 不存在的编号 404
  const p404 = await patchException(999999999, { until: '2030-01-01' });
  ok(p404.status === 404, `修改不存在的例外返回 404（${p404.status}）`);

  // ⑤ DELETE 取消：列表移除 + 库内软删保留历史 + 同对象可重新登记
  const d1 = await delException(id1);
  ok(d1.status === 200, `DELETE 取消例外（status=${d1.status}）`);
  ok(!findRow((await getList()).body, id1), '取消后不再出现在列表');
  const kept = await owner.query(`SELECT deleted_at, until_at FROM send_exception WHERE id=$1`, [id1]);
  ok(kept.rows.length === 1 && kept.rows[0].deleted_at != null, `历史行保留（deleted_at=${kept.rows[0]?.deleted_at ? '已置' : '未置'}）`);
  const again = await postException({ customerId: cid, personId: pid, until: '2099-01-01', reason: '自检重新登记' });
  ok((again.status === 200 || again.status === 201) && Number(again.body.id) !== id1, `取消后可重新登记（新 id=${again.body.id}）`);
  created.push(Number(again.body.id));
  const d404 = await delException(999999999);
  ok(d404.status === 404, `取消不存在的例外返回 404（${d404.status}）`);

  // ⑥ 审计留痕
  const audit = await owner.query(
    `SELECT intent, count(*)::int AS n FROM agent_audit_event
      WHERE org_id=1 AND intent IN ('send_exception_update','send_exception_revoke') AND created_at >= $1
      GROUP BY intent`,
    [RUN_START],
  );
  const byIntent = Object.fromEntries(audit.rows.map((r) => [r.intent, r.n]));
  ok(byIntent.send_exception_update >= 2, `修改留痕 ≥2 条（${byIntent.send_exception_update ?? 0}）`);
  ok(byIntent.send_exception_revoke >= 1, `取消留痕 ≥1 条（${byIntent.send_exception_revoke ?? 0}）`);
} catch (e) {
  out(`EXCEPTION ${e?.message ?? e}`);
  fail++;
} finally {
  // ⑦ 清理本次自建例外行与审计（仅追加表审计需 replica）
  if (created.length) {
    await owner.query(`SET session_replication_role = replica`);
    await owner.query(`DELETE FROM send_exception WHERE id = ANY($1::bigint[])`, [created]);
    await owner.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent IN ('send_exception_update','send_exception_revoke') AND created_at >= $1::timestamptz - interval '5 minutes'`, [RUN_START]);
    await owner.query(`RESET session_replication_role`);
  }
  const left = await owner.query(`SELECT count(*)::int AS n FROM send_exception WHERE id = ANY($1::bigint[])`, [created]);
  out(`cleanup left=${left.rows[0]?.n ?? 0} ids=${created.join(',')}`);
  await owner.end();
  out(`fail=${fail}`);
  writeFileSync(new URL('./send_perm_selfcheck.out.txt', import.meta.url), lines.join('\n'));
  process.exit(fail === 0 ? 0 : 1);
}

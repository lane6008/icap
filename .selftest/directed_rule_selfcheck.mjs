// M6-05-03 定向规则在线维护自检（PATCH /rules/assign/directed + assign_rule.min_seniority）。
// 覆盖：① GET 回显带 min_seniority；② 市场部经理写 → 403 且留 deny 审计；③ 销售经理整份重放基线 → 200 无告警且行数不变；
// ④ 全非法行 → 400 且不清空生产规则；⑤ 新增带资深门槛行（含字符串/越界值归一）→ 200 回显 + 落库；
// ⑥ GET /assign/candidates 可取画像（页面「固定目标」下拉依赖）；⑦ 还原基线并物理清掉本次新增行。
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

const norm = (rows) =>
  [...rows]
    .sort((a, b) => a.id - b.id)
    .map((r) => `${r.id}|${r.rule_type}|${r.match_key}|${r.target_person_id ?? ''}|${r.group_tag ?? ''}|${r.min_seniority ?? ''}|${r.priority}|${r.enabled}`);

const loginAs = async (username) => {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', connection: 'close' },
        body: JSON.stringify({ username, password: 'Demo@2026' }),
      });
      const cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
      if (r.status === 200 && cookie.includes('icap_session')) return cookie;
      out(`login ${username} 异常 status=${r.status}`);
    } catch (e) {
      out(`login ${username} 重试（${e?.message ?? e}）`);
    }
  }
  return null;
};

let createdIds = [];

// agent_audit_event 为仅追加表（触发器拦 DELETE），清理走 replica 旁路（与 assign_rule_selfcheck 同法）
const cleanAudit = async () => {
  await owner.query(`SET session_replication_role = replica`);
  await owner.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent='assign_directed_rule_update'`);
  await owner.query(`RESET session_replication_role`);
};

try {
  const ckAdmin = await loginAs('admin');
  const ckSales = await loginAs('zhangsan'); // sales_manager
  const ckMkt = await loginAs('ailing'); // marketing_manager
  ok(!!ckAdmin && !!ckSales && !!ckMkt, `三账号登录（admin=${!!ckAdmin} zhangsan=${!!ckSales} ailing=${!!ckMkt}）`);

  const H = (cookie) => ({ 'Content-Type': 'application/json', cookie, connection: 'close' });
  const getRules = async (cookie) => {
    const r = await fetch(`${BASE}/rules/assign`, { headers: { cookie, connection: 'close' } });
    return { status: r.status, body: await r.json() };
  };
  const patchDirected = async (cookie, rows) => {
    const r = await fetch(`${BASE}/rules/assign/directed`, { method: 'PATCH', headers: H(cookie), body: JSON.stringify(rows) });
    return { status: r.status, body: await r.json() };
  };
  const toPayload = (rows) =>
    rows.map((r) => ({
      id: r.id,
      rule_type: r.rule_type,
      match_key: r.match_key,
      target_person_id: r.target_person_id,
      group_tag: r.group_tag,
      min_seniority: r.min_seniority,
      priority: r.priority,
      enabled: r.enabled,
    }));

  // ① GET 回显含 min_seniority
  const g0 = await getRules(ckAdmin);
  ok(g0.status === 200, `GET /rules/assign 200（${g0.status}）`);
  const baseline = g0.body.directedRules ?? [];
  ok(Array.isArray(baseline) && baseline.length > 0, `定向规则列表非空（${baseline.length} 条，含停用行）`);
  ok(baseline.every((r) => 'min_seniority' in r), '每行均回显 min_seniority 字段');
  const withGate = baseline.filter((r) => r.min_seniority != null);
  ok(withGate.length > 0, `演示数据已含资深门槛行（${withGate.map((r) => `${r.match_key}≥${r.min_seniority}`).join(', ')}）`);
  ok(baseline.some((r) => r.enabled === false), '停用行也在编辑表内（不因 enabled 被过滤掉）');
  const baselineNorm = norm(baseline);

  // ② 市场部经理写 → 403
  const p403 = await patchDirected(ckMkt, toPayload(baseline));
  ok(p403.status === 403, `市场部经理 PATCH /rules/assign/directed → 403（${p403.status}）`);
  ok(String(p403.body?.message ?? '').includes('销售部经理'), `403 文案写明口径（${p403.body?.message}）`);
  const gMkt = await getRules(ckMkt);
  ok(gMkt.status === 200, '市场部经理仍可读本页（rule:view 未收口）');
  const pMktThreshold = await fetch(`${BASE}/rules/assign`, {
    method: 'PATCH',
    headers: H(ckMkt),
    body: JSON.stringify(g0.body.rule),
  });
  ok(pMktThreshold.status === 200, `市场部经理可保存 01/02 节阈值（${pMktThreshold.status}）`);

  // ③ 销售经理整份重放基线 → 200 无告警、行数与内容不变
  const p200 = await patchDirected(ckSales, toPayload(baseline));
  ok(p200.status === 200, `销售经理重放基线 200（${p200.status}）`);
  ok((p200.body.warnings ?? []).length === 0, `重放无告警（${JSON.stringify(p200.body.warnings)}）`);
  ok(norm(p200.body.directedRules ?? []).join('#') === baselineNorm.join('#'), '重放后规则表逐行与基线一致（未误删误改）');

  // ④ 全非法行 → 400，且生产规则不被清空
  const pBad = await patchDirected(ckSales, [{ rule_type: 'age', match_key: 'EMEA' }, { rule_type: 'territory', match_key: '  ' }]);
  ok(pBad.status === 400, `全非法提交 → 400（${pBad.status}）`);
  ok(String(pBad.body?.message ?? '').includes('本次未保存'), `400 文案写明未保存（${String(pBad.body?.message).slice(0, 60)}）`);
  const gAfterBad = await getRules(ckAdmin);
  ok(norm(gAfterBad.body.directedRules ?? []).join('#') === baselineNorm.join('#'), '非法提交后既有规则未被清空');

  // ⑤ 新增带门槛行（字符串值归一 + 越界回落）；命中值故意避开基线已有组合（完全重复行会被剔除）
  const extra = [
    { rule_type: 'channel', match_key: 'website', target_person_id: null, group_tag: null, min_seniority: '4', priority: 91, enabled: false },
    { rule_type: 'language', match_key: 'ko', target_person_id: null, group_tag: 'senior', min_seniority: 9, priority: 92, enabled: false },
  ];
  const pAdd = await patchDirected(ckSales, [...toPayload(baseline), ...extra]);
  ok(pAdd.status === 200, `新增两行 → 200（${pAdd.status}）`);
  const rowsAdd = pAdd.body.directedRules ?? [];
  createdIds = rowsAdd.filter((r) => !baseline.some((b) => b.id === r.id)).map((r) => r.id);
  ok(rowsAdd.length === baseline.length + 2, `行数 +2（${baseline.length} → ${rowsAdd.length}）`);
  const gGate = rowsAdd.find((r) => r.rule_type === 'channel' && r.match_key === 'website');
  ok(gGate?.min_seniority === 4, `字符串 "4" 归一为门槛 4（${gGate?.min_seniority}）`);
  const gClamp = rowsAdd.find((r) => r.rule_type === 'language' && r.match_key === 'ko');
  ok(gClamp?.min_seniority === null, `门槛越界 9 回落为不限（${gClamp?.min_seniority}）`);
  ok((pAdd.body.warnings ?? []).some((w) => w.includes('资深组别门槛') && w.includes('1~5')), `越界门槛逐条告警（${JSON.stringify(pAdd.body.warnings)}）`);
  ok((pAdd.body.warnings ?? []).length === 1, `只报越界一条告警（${(pAdd.body.warnings ?? []).length} 条）`);

  const dbNew = await owner.query(
    `SELECT id, rule_type, match_key, min_seniority, priority, enabled, deleted_at FROM assign_rule WHERE org_id=1 AND id = ANY($1::int[])`,
    [createdIds],
  );
  ok(dbNew.rows.length === 2, `新增行已落库（${dbNew.rows.length} 条）`);
  ok(dbNew.rows.every((r) => r.deleted_at === null), '新增行未软删');
  const colCmt = await owner.query(
    `SELECT col_description(attrelid, attnum) AS cm FROM pg_attribute WHERE attrelid='public.assign_rule'::regclass AND attname='min_seniority' AND attnum>0`,
  );
  ok(typeof colCmt.rows[0]?.cm === 'string' && colCmt.rows[0].cm.includes('M6-05-03'), `列注释就位并标注 M6-05-03（${String(colCmt.rows[0]?.cm).slice(0, 40)}…）`);

  // ⑥ 页面「固定目标」下拉依赖的候选画像
  const cand = await fetch(`${BASE}/assign/candidates`, { headers: { cookie: ckSales, connection: 'close' } });
  const candBody = await cand.json();
  ok(cand.status === 200 && Array.isArray(candBody) && candBody.length > 0, `GET /assign/candidates 200 且非空（${cand.status}, ${Array.isArray(candBody) ? candBody.length : '-'})`);
  ok((candBody ?? []).every((c) => typeof c.seniority === 'number'), '候选画像带 seniority（资深门槛在页面对照）');

  // ⑦ 审计留痕：deny（市场部经理被拒 + 全非法被拒）与 allow
  const audit = await owner.query(
    `SELECT authz, count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND intent='assign_directed_rule_update' AND created_at >= $1 GROUP BY authz`,
    [RUN_START],
  );
  const deny = Number(audit.rows.find((r) => r.authz === 'deny')?.n ?? 0);
  const allow = Number(audit.rows.find((r) => r.authz === 'allow')?.n ?? 0);
  ok(deny >= 2 && allow >= 2, `审计留痕 deny≥2 且 allow≥2（deny=${deny} allow=${allow}）`);

  // ⑧ 还原：重放基线（新增行被软删）后物理删除本次新增行
  const pRestore = await patchDirected(ckSales, toPayload(baseline));
  ok(pRestore.status === 200 && norm(pRestore.body.directedRules ?? []).join('#') === baselineNorm.join('#'), '还原重放后与基线逐行一致');
  await cleanAudit();
  if (createdIds.length > 0) {
    await owner.query(`DELETE FROM assign_rule WHERE org_id=1 AND id = ANY($1::int[]) AND deleted_at IS NOT NULL`, [createdIds]);
  }
  const finalRows = await owner.query(`SELECT id, rule_type, match_key, target_person_id, group_tag, min_seniority, priority, enabled FROM assign_rule WHERE org_id=1 AND deleted_at IS NULL`);
  ok(norm(finalRows.rows).join('#') === baselineNorm.join('#'), `收尾后 assign_rule 与初始基线一致（${finalRows.rows.length} 条）`);
} catch (e) {
  out(`EXCEPTION ${e?.message ?? e}`);
  fail++;
} finally {
  if (createdIds.length > 0) {
    try {
      await owner.query(`DELETE FROM assign_rule WHERE org_id=1 AND id = ANY($1::int[])`, [createdIds]);
    } catch {
      // 清理失败不掩盖主结论
    }
  }
  try {
    await cleanAudit();
  } catch {
    // 同上
  }
  await owner.end();
  out(`fail=${fail}`);
  writeFileSync(new URL('./directed_rule_selfcheck.out.txt', import.meta.url), lines.join('\n'));
  process.exit(fail === 0 ? 0 : 1);
}

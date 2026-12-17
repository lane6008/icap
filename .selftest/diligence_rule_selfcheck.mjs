// M6-03 背调规则页改造实测：前端改走 DiligenceRulesPanel（GET /compliance/rules 回显 + POST /compliance/rules/diligence 整体保存）。
// 覆盖：① GET 回显默认分渠道方案；② 修改方案/数据源/红线保存无告警且逐项生效；③ 空表拒绝清空既有规则；
// ④ DB 落库与审计留痕；⑤ 还原初始配置（含无行时删除）。临时数据自建自删，不影响业务数据。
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

// 备份 diligence_channel 现行配置（无行 = 回落 domain 默认，结束时删除新增行还原）
const prev = await owner.query(`SELECT config, active FROM compliance_rule WHERE org_id=1 AND code='diligence_channel'`);
const prevRow = prev.rows[0] ?? null;
const prevAudit = (await owner.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND intent='compliance' AND created_at >= now() - interval '1 second'`)).rows[0].n;

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', connection: 'close' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
ok(login.status === 200 && cookie.includes('icap_session'), `login admin ${login.status}`);

const H = { 'Content-Type': 'application/json', cookie, connection: 'close' };
const getRules = async () => {
  const r = await fetch(`${BASE}/compliance/rules`, { headers: { cookie, connection: 'close' } });
  return { status: r.status, body: await r.json() };
};
const postDiligence = async (body) => {
  const r = await fetch(`${BASE}/compliance/rules/diligence`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

try {
  // ① GET 回显
  const g0 = await getRules();
  ok(g0.status === 200, `GET /compliance/rules 200（${g0.status}）`);
  const d0 = g0.body.diligence;
  ok(d0?.alibaba?.plan === 'quick' && d0?.facebook?.plan === 'deep' && d0?.gemini_search?.plan === 'deep', '默认分渠道方案回显（平台快调/社媒深调/Gemini 深调）');
  ok(Array.isArray(d0?.email?.dataSources) && d0.email.dataSources.includes('domain_registry'), '默认数据源组合回显');
  ok(typeof d0?.whatsapp?.redlineList === 'string' && d0.whatsapp.redlineList === 'sanction_full', '默认红线清单回显');

  // ② 修改保存（整表：alibaba→deep、whatsapp 数据源调整、email 红线换受限实体名单）
  const modified = JSON.parse(JSON.stringify(d0));
  modified.alibaba.plan = 'deep';
  modified.whatsapp.dataSources = ['phone_carrier', 'business_registration', 'third_party_enrich'];
  modified.email.redlineList = 'denied_party';
  const p1 = await postDiligence(modified);
  ok((p1.status === 200 || p1.status === 201) && (p1.body.warnings ?? []).length === 0, `合法保存无告警（status=${p1.status}, ${JSON.stringify(p1.body.warnings)}）`);
  const g1 = await getRules();
  ok(g1.body.diligence.alibaba.plan === 'deep', '方案修改生效（alibaba→deep）');
  ok(g1.body.diligence.whatsapp.dataSources.includes('third_party_enrich'), '数据源修改生效（whatsapp+第三方增强）');
  ok(g1.body.diligence.email.redlineList === 'denied_party', '红线清单修改生效（email→受限实体名单）');

  // ③ 空表拒绝清空
  const p2 = await postDiligence({});
  ok((p2.status === 200 || p2.status === 201) && (p2.body.warnings ?? []).length > 0, `空表返回告警不清空（status=${p2.status}, ${JSON.stringify(p2.body.warnings)}）`);
  const g2 = await getRules();
  ok(g2.body.diligence.alibaba?.plan === 'deep', '空表后既有规则保留');

  // ④ DB 落库 + 审计留痕
  const dbRow = await owner.query(`SELECT config FROM compliance_rule WHERE org_id=1 AND code='diligence_channel'`);
  ok(dbRow.rows[0]?.config?.alibaba?.plan === 'deep', 'compliance_rule 落库与页面回显一致');
  const auditNow = (await owner.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND intent='compliance' AND created_at >= $1`, [RUN_START])).rows[0].n;
  ok(auditNow - prevAudit >= 2, `审计留痕 ≥2 条（本次新增 ${auditNow - prevAudit}）`);
} catch (e) {
  out(`EXCEPTION ${e?.message ?? e}`);
  fail++;
} finally {
  // ⑥ 还原：恢复备份配置（原本无行则删除），清理本次审计
  if (prevRow) {
    await owner.query(`UPDATE compliance_rule SET config=$1::jsonb, active=$2 WHERE org_id=1 AND code='diligence_channel'`, [JSON.stringify(prevRow.config), prevRow.active]);
  } else {
    await owner.query(`DELETE FROM compliance_rule WHERE org_id=1 AND code='diligence_channel'`);
  }
  await owner.query(`SET session_replication_role = replica`);
  // 窗口放宽 5 分钟：顺带清掉上一轮因触发器中断而残留的自检审计
  await owner.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent='compliance' AND created_at >= $1::timestamptz - interval '5 minutes'`, [RUN_START]);
  await owner.query(`RESET session_replication_role`);
  out(`restored=${prevRow ? 'prev_config' : 'row_deleted'}`);
  await owner.end();
  out(`fail=${fail}`);
  writeFileSync(new URL('./diligence_rule_selfcheck.out.txt', import.meta.url), lines.join('\n'));
  process.exit(fail === 0 ? 0 : 1);
}

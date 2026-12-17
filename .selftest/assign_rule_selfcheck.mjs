// M6-04 + M6-05 合并「分派规则」页实测：前端改走 AssignRulesPanel（GET /rules/assign 回显 + PATCH /rules/assign 整体保存）。
// 覆盖：① GET 回显默认六项参数与定向规则列表；② 合法修改保存无告警且逐项生效；③ 越界/矛盾项回落并告警（含提醒提前量必须短于释放窗口）；
// ④ icap_setting 落库 + agent_audit_event 留痕；⑤ 工作台规则总览显示生效值、深链已改指合并页；⑥ 还原初始配置。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const SETTING_KEY = 'assign.rule';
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

// 备份 icap_setting 的 assign.rule 行（无行 = 回落领域默认，结束时删除本次新增行还原）
const prev = await owner.query(`SELECT value FROM icap_setting WHERE org_id=1 AND key=$1`, [SETTING_KEY]);
const prevValue = prev.rows[0]?.value ?? null;

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', connection: 'close' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
ok(login.status === 200 && cookie.includes('icap_session'), `login admin ${login.status}`);

const H = { 'Content-Type': 'application/json', cookie, connection: 'close' };
const getView = async () => {
  const r = await fetch(`${BASE}/rules/assign`, { headers: { cookie, connection: 'close' } });
  return { status: r.status, body: await r.json() };
};
const patchView = async (body) => {
  const r = await fetch(`${BASE}/rules/assign`, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

const CUSTOM = {
  defaultClaimCap: 30,
  protectionNewDays: 5,
  protectionContactedDays: 20,
  protectionOpportunityDays: 45,
  claimFirstTouchHours: 36,
  recycleReminderHours: 12,
};
const sameRule = (a, b) => a && Object.keys(b).every((k) => a[k] === b[k]);

try {
  // ① GET 回显
  const g0 = await getView();
  ok(g0.status === 200, `GET /rules/assign 200（${g0.status}）`);
  const r0 = g0.body.rule ?? {};
  ok(
    typeof r0.defaultClaimCap === 'number' && typeof r0.protectionNewDays === 'number' && typeof r0.protectionContactedDays === 'number' &&
      typeof r0.protectionOpportunityDays === 'number' && typeof r0.claimFirstTouchHours === 'number' && typeof r0.recycleReminderHours === 'number',
    `六项参数齐备回显（${JSON.stringify(r0)}）`,
  );
  ok(sameRule(g0.body.defaults, { defaultClaimCap: 50, protectionNewDays: 7, protectionContactedDays: 30, protectionOpportunityDays: 60, claimFirstTouchHours: 48, recycleReminderHours: 24 }), 'defaults 与领域默认一致');
  ok(Array.isArray(g0.body.directedRules), '定向规则只读列表为数组');
  ok(Array.isArray(g0.body.warnings) && g0.body.warnings.length === 0, `当前生效规则无告警（${JSON.stringify(g0.body.warnings)}）`);

  // ② 合法修改保存
  const p1 = await patchView(CUSTOM);
  ok(p1.status === 200 && (p1.body.warnings ?? []).length === 0, `合法保存无告警（status=${p1.status}, ${JSON.stringify(p1.body.warnings)}）`);
  ok(sameRule(p1.body.rule, CUSTOM), `保存返回值即自定义值（${JSON.stringify(p1.body.rule)}）`);
  const g1 = await getView();
  ok(sameRule(g1.body.rule, CUSTOM), '重新 GET 回显自定义值');
  ok(g1.body.is_default === false, 'is_default=false（已自定义）');

  // ③ 越界 / 矛盾项回落 + 告警
  const bad = { defaultClaimCap: 9999, protectionNewDays: 0, protectionContactedDays: 10, protectionOpportunityDays: 'x', claimFirstTouchHours: 24, recycleReminderHours: 48 };
  const p2 = await patchView(bad);
  ok(p2.status === 200 && (p2.body.warnings ?? []).length >= 4, `越界/矛盾项逐条告警（${JSON.stringify(p2.body.warnings)}）`);
  const rb = p2.body.rule ?? {};
  ok(rb.defaultClaimCap === 50, `上限越界回落 50（${rb.defaultClaimCap}）`);
  ok(rb.protectionNewDays === 7, `新分配保护期非法回落 7（${rb.protectionNewDays}）`);
  ok(rb.protectionContactedDays === 10, `已沟通保护期合法值保留 10（${rb.protectionContactedDays}）`);
  ok(rb.protectionOpportunityDays === 60, `非数字有商机保护期回落 60（${rb.protectionOpportunityDays}）`);
  ok(rb.claimFirstTouchHours === 24 && rb.recycleReminderHours === 23, `提醒提前量回落为严格短于释放窗口（${rb.claimFirstTouchHours}/${rb.recycleReminderHours}）`);

  // ④ DB 落库 + 审计留痕
  const dbRow = await owner.query(`SELECT value, updated_by FROM icap_setting WHERE org_id=1 AND key=$1`, [SETTING_KEY]);
  ok(sameRule(dbRow.rows[0]?.value, rb), `icap_setting 落库与页面回显一致（${JSON.stringify(dbRow.rows[0]?.value)}）`);
  ok(Number(dbRow.rows[0]?.updated_by) > 0, `updated_by 记录操作人（${dbRow.rows[0]?.updated_by}）`);
  const audit = await owner.query(
    `SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND intent='assign_rule_update' AND created_at >= $1`,
    [RUN_START],
  );
  ok(audit.rows[0].n >= 2, `审计留痕 ≥2 条（本次 ${audit.rows[0].n}）`);

  // ⑤ 工作台规则总览：显示生效值 + 深链指向合并页；旧 sea-rule 路由不再出现
  const wb = await fetch(`${BASE}/workbench/today?view=sales`, { headers: { cookie, connection: 'close' } });
  const wbBody = await wb.json();
  const wbText = JSON.stringify(wbBody);
  ok(wb.status === 200, `GET /workbench/today?view=sales 200（${wb.status}）`);
  ok(wbText.includes('/app/M6/assign-rule'), '规则总览深链指向「分派规则」合并页');
  ok(!wbText.includes('/app/M6/sea-rule'), '工作台不再出现已删除的 /app/M6/sea-rule 路由');
  ok(wbText.includes('24 自然小时未首触自动释放，回收前 23 小时提醒'), '销售工作台规则行回显当前生效阈值');
  const taskRoutes = await owner.query(`SELECT count(*)::int AS n FROM workbench_task_config WHERE target_route='/app/M6/sea-rule'`);
  ok(taskRoutes.rows[0].n === 0, `workbench_task_config 无残留 /app/M6/sea-rule 深链（0055 已迁移，剩 ${taskRoutes.rows[0].n} 条）`);
} catch (e) {
  out(`EXCEPTION ${e?.message ?? e}`);
  fail++;
} finally {
  // ⑥ 还原：恢复备份值（原本无行则删除），清理本次审计（仅追加表需 replica）
  if (prevValue != null) {
    await owner.query(`UPDATE icap_setting SET value=$2::jsonb, updated_at=now() WHERE org_id=1 AND key=$1`, [SETTING_KEY, JSON.stringify(prevValue)]);
  } else {
    await owner.query(`DELETE FROM icap_setting WHERE org_id=1 AND key=$1`, [SETTING_KEY]);
  }
  await owner.query(`SET session_replication_role = replica`);
  await owner.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent='assign_rule_update' AND created_at >= $1::timestamptz - interval '5 minutes'`, [RUN_START]);
  await owner.query(`RESET session_replication_role`);
  const after = await owner.query(`SELECT value FROM icap_setting WHERE org_id=1 AND key=$1`, [SETTING_KEY]);
  out(`restored=${prevValue != null ? 'prev_value' : 'row_deleted'} rowExists=${after.rows.length > 0}`);
  await owner.end();
  out(`fail=${fail}`);
  writeFileSync(new URL('./assign_rule_selfcheck.out.txt', import.meta.url), lines.join('\n'));
  process.exit(fail === 0 ? 0 : 1);
}

// 只验 demo_seed.sql §19（ferry_task 场景化六行）能否落库：同事务断言后 ROLLBACK，现网数据不动。
// 用途：本轮改了 seed 的列清单（新增 scenario/trigger_mode/source_id/target_count）与前缀口径，
//       但不打算替用户重跑整份演示数据，故用回滚事务做一次可执行性 + 断言校验。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const sql = readFileSync('e:/0-Qoder/0-ICAP/packages/db/sql/demo_seed.sql', 'utf8').split(/\r?\n/);
const start = sql.findIndex((l) => l.startsWith('INSERT INTO ferry_task'));
let end = start;
while (end < sql.length && !sql[end].trim().endsWith(';')) end += 1;
const insert = sql.slice(start, end + 1).join('\n');
console.log(`已抽取 §19：${insert.split('\n').length} 行（起于原文件第 ${start + 1} 行）`);

const c = await ownerPool.connect();
let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail += 1;
  console.log(`   ${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
};
try {
  await c.query('BEGIN');
  await c.query(`SET session_replication_role = replica`);
  await c.query(`DELETE FROM ferry_task`);
  await c.query(insert);
  const r = await c.query(
    `SELECT scenario, trigger_mode, count(*)::int AS n,
            array_agg(prefix ORDER BY prefix) AS prefixes,
            count(*) FILTER (WHERE source_id IS NULL)::int AS null_source
       FROM ferry_task GROUP BY scenario, trigger_mode ORDER BY scenario, trigger_mode`,
  );
  console.log('   落库分布：' + JSON.stringify(r.rows));
  const total = r.rows.reduce((s, x) => s + x.n, 0);
  check('六行全部落库', total === 6, `n=${total}`);
  const bg = r.rows.find((x) => x.scenario === 'background_check');
  const ic = r.rows.find((x) => x.scenario === 'inquiry_collect');
  check('背调场景 3 行且全为 manual', bg?.n === 3 && bg.trigger_mode === 'manual', JSON.stringify(bg));
  check('询盘场景 3 行且全为 auto', ic?.n === 3 && ic.trigger_mode === 'auto', JSON.stringify(ic));
  check('每行都关联到数据源', r.rows.every((x) => x.null_source === 0));
  const bad = await c.query(
    `SELECT task_id, direction, prefix FROM ferry_task
      WHERE (direction='outbound' AND prefix NOT LIKE 'tasks/%')
         OR (direction='inbound' AND prefix NOT IN ('results/','meta/','shots/'))`,
  );
  check('前缀与方向逐行合法（防环口径）', bad.rowCount === 0, JSON.stringify(bad.rows));
  const pii = await c.query(
    `SELECT task_id FROM ferry_task
      WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(manifest) m
                     WHERE m->>'field' NOT IN ('domain','publicCompanyName','publicProfileUrl'))`,
  );
  check('出境清单只含白名单检索键（无 PII）', pii.rowCount === 0, JSON.stringify(pii.rows));
  check('target_count 均为正', (await c.query(`SELECT count(*)::int AS n FROM ferry_task WHERE target_count < 1`)).rows[0].n === 0);
  await c.query('ROLLBACK');
  console.log('   （已 ROLLBACK，现网 ferry_task 行数：' + (await c.query(`SELECT count(*)::int AS n FROM ferry_task`)).rows[0].n + '）');
} catch (e) {
  await c.query('ROLLBACK');
  console.log('   ERROR ' + (e instanceof Error ? e.message : String(e)));
  fail += 1;
} finally {
  c.release();
  await ownerPool.end();
}
console.log(fail === 0 ? '\n§19 可执行性通过 ✅' : `\n存在 ${fail} 项失败 ❌`);
process.exit(fail === 0 ? 0 : 1);

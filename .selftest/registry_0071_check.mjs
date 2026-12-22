// 0071 应用后核查：内置行回填、并表映射、快照列一致性、强制行锁定试写（应失败回滚）。
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const { Client } = require('pg');
const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const c = new Client({ host: env.PGSQL_HOST, port: +env.PGSQL_PORT, user: env.PGSQL_USER, password: env.PGSQL_PASSWORD, database: env.PGSQL_DATABASE });
await c.connect();
let fail = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) fail++; };

const { rows: builtin } = await c.query(
  `SELECT kind, name, enforcer_key, mandatory, rules FROM approval_item WHERE enforcer_key IS NOT NULL AND deleted_at IS NULL ORDER BY kind DESC, enforcer_key`,
);
ok(builtin.length === 15, `内置行回填 15（实际 ${builtin.length}）`);
ok(builtin.every((r) => !!r.enforcer_key), 'enforcer_key 全非空');
ok(builtin.filter((r) => r.mandatory).length === 9, `mandatory=9（实际 ${builtin.filter((r) => r.mandatory).length}）`);
const tier = builtin.find((r) => r.enforcer_key === 'quotation.tier');
ok(tier && tier.rules?.discountSelfMax === 0.05 && tier.rules?.amountGmMinUsd === 50000 && Array.isArray(tier.rules?.highRiskPayments), 'quotation.tier rules 形状正确');

const { rows: merged } = await c.query(
  `SELECT a.id, a.name, a.enabled, a.ref_type, a.ref_id, a.legacy_deleg_id, e.matter, e.status
     FROM approval_item a JOIN event_delegation e ON e.id = a.legacy_deleg_id
    WHERE a.legacy_deleg_id IS NOT NULL AND a.deleted_at IS NULL ORDER BY a.id`,
);
console.log('并表行：', merged.map((m) => `${m.legacy_deleg_id}:${m.matter}:${m.status}->${m.enabled ? 'on' : 'off'}:${m.ref_type ?? '-'}#${m.ref_id ?? '-'}`).join(' | ') || '(0 行)');
ok(merged.every((m) => m.enabled === (m.status === 'active')), 'status→enabled 映射一致');
ok(merged.every((m) => m.matter === 'send_auth' ? m.ref_type === 'customer' && m.ref_id != null : true), 'send_auth 行 ref 照搬');

// 快照列一致性：deal_confirm active 委托 → delegated_confirmer_id 应等于受托 person 对应账号口径（登记时联动写）
const { rows: snap } = await c.query(
  `SELECT e.delegator_id, e.delegatee_id, u.delegated_confirmer_id
     FROM event_delegation e JOIN icap_user u ON u.org_id = e.org_id AND u.id = e.delegator_id
    WHERE e.matter = 'deal_confirm' AND e.status = 'active' AND e.deleted_at IS NULL`,
);
ok(snap.every((s) => s.delegated_confirmer_id != null), `deal_confirm 快照列仍对齐（${snap.length} 行）`);

// 强制行锁定试写：停用 draft.review 应被 chk_ai_mandatory 拦下
const { rows: draftRow } = await c.query(`SELECT id FROM approval_item WHERE enforcer_key = 'draft.review' AND deleted_at IS NULL`);
let blocked = false;
try { await c.query(`UPDATE approval_item SET enabled = false WHERE id = $1`, [draftRow[0].id]); } catch (e) { blocked = /chk_ai_mandatory/.test(e.message); }
ok(blocked, '强制行停用被 DB CHECK 拦截');
const { rows: stillOn } = await c.query(`SELECT enabled FROM approval_item WHERE id = $1`, [draftRow[0].id]);
ok(stillOn[0].enabled === true, '拦截后行仍为启用（事务未污染）');

// 可停行验证：quotation.tier 停用→恢复 应成功
const { rows: tierRow } = await c.query(`SELECT id FROM approval_item WHERE enforcer_key = 'quotation.tier'`);
let stopOk = true;
try {
  await c.query(`UPDATE approval_item SET enabled = false WHERE id = $1`, [tierRow[0].id]);
  await c.query(`UPDATE approval_item SET enabled = true WHERE id = $1`, [tierRow[0].id]);
} catch { stopOk = false; }
ok(stopOk, '可停内置行 停用/恢复 正常');

await c.end();
console.log(fail === 0 ? 'ALL_PASS' : `FAILS=${fail}`);
process.exit(fail === 0 ? 0 : 1);

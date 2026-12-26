const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const r = await ownerPool.query(`SELECT stage, count(*)::int n FROM approval_item WHERE kind<>'delegation' AND deleted_at IS NULL GROUP BY stage ORDER BY stage`);
console.log('stage分布:', JSON.stringify(r.rows));
const n = await ownerPool.query(`SELECT enforcer_key, name, kind, stage FROM approval_item WHERE enforcer_key IN ('restricted.release.approval','price.term.countersign','quote.extend.approval','sample.cost.approval','sample.fail.review','contract.countersign','credit.grant.approval') AND deleted_at IS NULL ORDER BY stage, enforcer_key`);
console.log('新增7项:', n.rows.length);
for (const x of n.rows) console.log('  ', x.stage, x.kind, x.enforcer_key, x.name);
const miss = await ownerPool.query(`SELECT count(*)::int n FROM approval_item WHERE kind<>'delegation' AND stage IS NULL AND deleted_at IS NULL`);
console.log('缺stage非委托行:', miss.rows[0].n);

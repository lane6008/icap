// 自测盘点：逐表行数 + 关键链路完整性，用于定位「功能跑不通」的数据缺口。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const show = async (label, sql, params = []) => {
  const r = await ownerPool.query(sql, params);
  console.log('##', label);
  for (const row of r.rows) console.log('   ', JSON.stringify(row));
};

const t = await ownerPool.query(
  `SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m') ORDER BY c.relname`,
);
console.log('## row_counts (' + t.rows.length + ' objects)');
for (const { relname, relkind } of t.rows) {
  if (relkind === 'v') { console.log(`   ${relname} (view) skip`); continue; }
  const c = await ownerPool.query(`SELECT count(*)::int n FROM public."${relname}"`);
  console.log(`   ${relname}=${c.rows[0].n}`);
}

await show('inquiry_links', `SELECT count(*) AS total,
    count(*) FILTER (WHERE raw_id IS NULL) AS no_raw,
    count(*) FILTER (WHERE customer_id IS NULL) AS no_customer,
    count(*) FILTER (WHERE owner_person_id IS NULL) AS no_owner,
    count(*) FILTER (WHERE triage IS NULL) AS no_triage,
    count(*) FILTER (WHERE elements IS NULL OR elements='{}'::jsonb) AS no_elements
  FROM inquiry WHERE deleted_at IS NULL`);
await show('funnel_event_cover', `SELECT count(DISTINCT inquiry_id)::int AS inq_with_event, count(*)::int AS events FROM funnel_event`);
await show('stage_dist', `SELECT funnel_stage, count(*)::int n FROM inquiry WHERE deleted_at IS NULL GROUP BY 1 ORDER BY 1`);
await show('ownership_cover', `SELECT count(*)::int AS rows, count(DISTINCT entity_id)::int AS entities FROM ownership WHERE deleted_at IS NULL`);
await show('channel_dist', `SELECT channel, count(*)::int n FROM inquiry WHERE deleted_at IS NULL GROUP BY 1 ORDER BY 2 DESC`);
await ownerPool.end();

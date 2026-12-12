// 自测盘点：FK 依赖 + 表行数 + 关键列约束，供补写演示数据。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const dep = await ownerPool.query(
  `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
          a.attname AS col
     FROM pg_constraint c
     JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS u(attnum, ord) ON true
     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
    WHERE c.contype = 'f'
      AND c.confrelid IN ('public.inquiry_raw'::regclass, 'public.inquiry'::regclass,
                          'public.customer'::regclass, 'public.knowledge_entry'::regclass,
                          'public.quotation'::regclass, 'public.icap_user'::regclass)
    ORDER BY 2, 1`);
console.log('--- referencing key tables ---');
for (const r of dep.rows) console.log(`  ${r.parent} <- ${r.child}.${r.col}`);

const tables = await ownerPool.query(
  `SELECT relname AS t, n_live_tup AS n FROM pg_stat_user_tables ORDER BY relname`);
console.log('--- row estimates ---');
console.log(tables.rows.map((r) => `${r.t}=${r.n}`).join('  '));

const cols = await ownerPool.query(
  `SELECT conrelid::regclass AS t, pg_get_constraintdef(oid) AS def FROM pg_constraint
    WHERE contype='c' AND conrelid IN ('ownership'::regclass,'contact'::regclass,'collection_source'::regclass,
      'outbox_event'::regclass,'funnel_event'::regclass,'review_queue'::regclass,'compliance_gate'::regclass)
    ORDER BY 1`);
console.log('--- checks ---');
for (const r of cols.rows) console.log(`  ${r.t}: ${r.def}`);

const raw = await ownerPool.query(`SELECT count(*) AS n, max(id) AS mx FROM inquiry_raw`);
console.log('inquiry_raw actual', JSON.stringify(raw.rows[0]));
const inq = await ownerPool.query(`SELECT count(*) AS n FROM inquiry`);
console.log('inquiry actual', JSON.stringify(inq.rows[0]));
await ownerPool.end();

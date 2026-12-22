// 探针：编号重排影响面 + 数据字典体量核对（只读）。
// 运行：node .selftest/renumber_probe.mjs  （需 .env 中 PGSQL_* 注入）
import { readFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const out = [];
const say = (s) => { out.push(s); };

const t = await ownerPool.query(
  `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`,
);
say(`BASE_TABLES=${t.rows.length}`);

const c = await ownerPool.query(
  `SELECT count(*)::int total, count(col_description(a.attrelid, a.attnum))::int commented
     FROM pg_attribute a
     JOIN pg_class cl ON cl.oid = a.attrelid AND cl.relkind = 'r'
     JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
    WHERE a.attnum > 0 AND NOT a.attisdropped`,
);
say(`COLUMNS total=${c.rows[0].total} commented=${c.rows[0].commented}`);

const v = await ownerPool.query(
  `SELECT table_name FROM information_schema.views WHERE table_schema='public' ORDER BY table_name`,
);
say(`VIEWS=${v.rows.length} :: ${v.rows.map((r) => r.table_name).join(', ')}`);

const e = await ownerPool.query(
  `SELECT t.typname, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) labels FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid GROUP BY t.typname ORDER BY t.typname`,
);
say(`ENUM_TYPES=${e.rows.length} :: ${e.rows.map((r) => r.typname).join(', ')}`);

const fk = await ownerPool.query(
  `SELECT count(*)::int n FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace`,
);
say(`FOREIGN_KEYS=${fk.rows[0].n}`);

const idx = await ownerPool.query(
  `SELECT count(*)::int n FROM pg_indexes WHERE schemaname='public'`,
);
say(`INDEXES=${idx.rows[0].n}`);

const trg = await ownerPool.query(
  `SELECT count(*)::int n FROM pg_trigger t
     JOIN pg_class cl ON cl.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
    WHERE NOT t.tgisinternal`,
);
say(`TRIGGERS=${trg.rows[0].n}`);

// 1) 存储的路由 / 页面键（编号重排需要迁移改写）
const s = await ownerPool.query(`SELECT key, left(value::text, 400) value FROM icap_setting ORDER BY key`);
say('\n== icap_setting ==');
for (const r of s.rows) say(`  ${r.key} :: ${r.value}`);

const w = await ownerPool.query(
  `SELECT id, code, name, view, entry_page, entry_path, enabled FROM workbench_task_config ORDER BY id`,
).catch(() => ({ rows: [] }));
say(`\n== workbench_task_config(${w.rows.length}) ==`);
for (const r of w.rows) say(`  ${r.id} ${r.code} ${r.name ?? ''} view=${r.view ?? ''} page=${r.entry_page ?? ''} path=${r.entry_path ?? ''} on=${r.enabled}`);

// 2) 全库扫描含 '/app/M' 的 text/jsonb 值（找深链残留）
const scan = await ownerPool.query(`
  SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    JOIN information_schema.tables t2 ON t2.table_name=c.table_name AND t2.table_schema=c.table_schema
   WHERE c.table_schema='public' AND c.data_type IN ('text','character varying','jsonb','json') AND t2.table_type='BASE TABLE'
   ORDER BY c.table_name, c.column_name`);
say(`\n== scan /app/M and "M<digit>." occurrences in text-ish columns ==`);
for (const r of scan.rows) {
  let q;
  try {
    q = await ownerPool.query(
      `SELECT count(*)::int n FROM ${JSON.stringify(r.table_name).replace(/"/g, '""').replace(/^"|"$/g, '')} WHERE "${r.column_name}"::text LIKE '%/app/M%'`,
    );
  } catch { continue; }
  if (Number(q.rows[0].n) > 0) say(`  HIT ${r.table_name}.${r.column_name} n=${q.rows[0].n}`);
}

// 3) 能力点清单（SDD 权限章节用）
const cap = await ownerPool.query(
  `SELECT capability, count(*)::int roles FROM icap_role_permission_default GROUP BY capability ORDER BY capability`,
);
say(`\n== capabilities(${cap.rows.length}) ==`);
say('  ' + cap.rows.map((r) => `${r.capability}(${r.roles})`).join(' '));

const role = await ownerPool.query(
  `SELECT role_code, count(*) FILTER (WHERE effect='allow')::int allow, count(*) FILTER (WHERE effect='deny')::int deny FROM icap_role_permission GROUP BY role_code ORDER BY role_code`,
);
say('\n== live grants by role ==');
for (const r of role.rows) say(`  ${r.role_code} allow=${r.allow} deny=${r.deny}`);

console.log(out.join('\n'));
await ownerPool.end();

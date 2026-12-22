const fs = require('node:fs');
const { Client } = require('e:/0-Qoder/0-ICAP/packages/db/node_modules/pg');
const env = fs.readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8');
const get = (k) => (env.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1]?.trim();
(async () => {
  const url = get('ICAP_DATABASE_URL');
  const client = new Client(url ? { connectionString: url } : {
    host: get('PGSQL_HOST') || '127.0.0.1',
    port: Number(get('PGSQL_PORT') || 5432),
    database: get('PGSQL_DATABASE') || 'ICAP_pg',
    user: 'postgres',
    password: get('PGSQL_PASSWORD') || '',
  });
  await client.connect();
  const qs = {
    profile_region: `SELECT DISTINCT region FROM assign_profile`,
    profile_pl: `SELECT DISTINCT product_lines FROM assign_profile`,
    profile_lang: `SELECT DISTINCT languages FROM assign_profile`,
    profile_tags: `SELECT DISTINCT group_tags FROM assign_profile`,
    inq_product: `SELECT DISTINCT elements->>'product' AS p FROM inquiry WHERE elements ? 'product' LIMIT 20`,
    inq_lang: `SELECT DISTINCT lang FROM inquiry_raw WHERE lang IS NOT NULL LIMIT 30`,
    wtc: `SELECT source_kind, source_ref, handler_roles, target_route, action_key FROM workbench_task_config WHERE deleted_at IS NULL`,
    review_q: `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%review%'`,
    rules_group: `SELECT DISTINCT group_tag, match_key, rule_type FROM assign_rule WHERE deleted_at IS NULL`,
    rules_keys: `SELECT DISTINCT jsonb_object_keys(elements) AS k FROM inquiry LIMIT 40`,
    review_types: `SELECT DISTINCT review_type FROM review_queue`,
  };
  const out = {};
  for (const [k, sql] of Object.entries(qs)) {
    try { out[k] = (await client.query(sql)).rows; } catch (e) { out[k] = 'ERR ' + e.message; }
  }
  await client.end();
  fs.writeFileSync('e:/0-Qoder/0-ICAP/.selftest/modal_db_probe.out.json', JSON.stringify(out, null, 2), 'utf8');
  console.log('done');
})().catch((e) => { console.error(e.message); process.exit(1); });

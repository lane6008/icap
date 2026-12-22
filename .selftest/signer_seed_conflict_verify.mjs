// 核验 demo_seed.sql 改造后的 quotation_signer ON CONFLICT 表达式目标能否命中 0060 重建的表达式唯一索引。
// 事务内执行 seed 风格 INSERT..ON CONFLICT..DO NOTHING，然后 ROLLBACK，绝不写库。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

let pass = 0;
let fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } };

// 1) 0060 已落库
const mig = await ownerPool.query(`SELECT version FROM icap_schema_migrations WHERE version LIKE '0060%'`);
ok(mig.rows.length === 1, 'migration 0060 recorded');

// 2) uq_qsig 现为表达式索引（indexdef 含 COALESCE / ext:）
const idx = await ownerPool.query(`SELECT indexdef FROM pg_indexes WHERE tablename='quotation_signer' AND indexname='uq_qsig'`);
const def = idx.rows[0]?.indexdef ?? '';
ok(/COALESCE/i.test(def) && /ext:/i.test(def), `uq_qsig is expression index: ${def}`);

const client = await ownerPool.connect();
try {
  await client.query('BEGIN');

  // 3) 新式表达式 ON CONFLICT 目标应可推断仲裁索引（不报 42P10）
  let newOk = false;
  try {
    await client.query(
      `INSERT INTO quotation_signer (org_id, "function", user_id, note)
       SELECT 1, 'finance', u.id, 'SELFTEST-QSIG-VERIFY'
         FROM icap_user u WHERE u.org_id = 1 AND u.username = 'wangwu' AND u.deleted_at IS NULL
       ON CONFLICT (org_id, "function", COALESCE(user_id::text, 'ext:' || lower(feishu_account))) WHERE deleted_at IS NULL DO NOTHING`,
    );
    newOk = true;
  } catch (e) {
    console.log('    new-style error:', e.code, e.message);
  }
  ok(newOk, 'new expression ON CONFLICT target resolves (no 42P10)');

  // 4) 旧式列级 ON CONFLICT 目标应失配（报 42P10），佐证改造必要性
  let oldFailed = false;
  try {
    await client.query(
      `INSERT INTO quotation_signer (org_id, "function", user_id, note)
       SELECT 1, 'finance', u.id, 'SELFTEST-QSIG-VERIFY'
         FROM icap_user u WHERE u.org_id = 1 AND u.username = 'wangwu' AND u.deleted_at IS NULL
       ON CONFLICT (org_id, "function", user_id) WHERE deleted_at IS NULL DO NOTHING`,
    );
  } catch (e) {
    oldFailed = e.code === '42P10';
  }
  ok(oldFailed, 'old column-level ON CONFLICT target no longer inferable (42P10)');

  await client.query('ROLLBACK');
} finally {
  client.release();
}

await ownerPool.end();
console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);

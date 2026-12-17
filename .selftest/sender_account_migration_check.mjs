// 迁移 0054 落库核验：sender_account 列存在 / 类型 / 注释已落 / 索引就位 / 演示基线未被自测脚本污染。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const col = await ownerPool.query(
  `SELECT column_name, data_type, character_maximum_length, is_nullable
     FROM information_schema.columns WHERE table_name='inquiry_draft' AND column_name='sender_account'`,
);
console.log('列定义:', JSON.stringify(col.rows));

const cmt = await ownerPool.query(
  `SELECT d.description FROM pg_description d
     JOIN pg_class c ON c.oid = d.objoid
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid
    WHERE c.relname='inquiry_draft' AND a.attname='sender_account'`,
);
console.log('注释长度:', (cmt.rows[0]?.description ?? '').length, '| 摘要:', (cmt.rows[0]?.description ?? '').slice(0, 60));

const idx = await ownerPool.query(`SELECT indexname FROM pg_indexes WHERE tablename='inquiry_draft' AND indexname='idx_draft_sender'`);
console.log('索引:', JSON.stringify(idx.rows.map((r) => r.indexname)));

const mig = await ownerPool.query(`SELECT version FROM icap_schema_migrations WHERE version LIKE '005%' ORDER BY version`);
console.log('已应用迁移:', mig.rows.map((r) => r.version).join(', '));

const dirty = await ownerPool.query(
  `SELECT COUNT(*)::int AS n FROM inquiry_draft WHERE sender_account IS NOT NULL`,
);
const srcCnt = await ownerPool.query(`SELECT COUNT(*)::int AS n FROM collection_source WHERE deleted_at IS NULL AND enabled = true`);
const boxCnt = await ownerPool.query(
  `SELECT jsonb_array_length(config->'mailboxes') AS n FROM collection_source WHERE channel_type='email' AND deleted_at IS NULL`,
);
console.log(`基线: 带发件账号的草稿行=${dirty.rows[0].n}（seed 后应为 0）、启用数据源=${srcCnt.rows[0].n}、邮箱源 mailboxes=${boxCnt.rows.map((r) => r.n).join('/')}`);

await ownerPool.end();

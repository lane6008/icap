// 现状核查：person 表列 / inquiry.triage 的 adjudication 覆盖率 / ownership.owner_source 取值分布。
import { writeFileSync } from 'node:fs';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const out = [];

const cols = await ownerPool.query(
  `SELECT column_name, data_type FROM information_schema.columns
    WHERE table_schema='public' AND table_name='person' ORDER BY ordinal_position`,
);
out.push('=== person columns ===\n' + cols.rows.map((c) => `  ${c.column_name} ${c.data_type}`).join('\n'));

const nm = await ownerPool.query(`SELECT id, name FROM person ORDER BY id LIMIT 6`).catch((e) => ({ rows: [], err: e.message }));
out.push('=== person sample ===\n' + JSON.stringify(nm.rows ?? nm.err));

const tri = await ownerPool.query(
  `SELECT count(*)::int total,
          count(*) FILTER (WHERE triage ? 'adjudication')::int adjudicated,
          count(*) FILTER (WHERE source='manual')::int manual_source,
          count(*) FILTER (WHERE owner_person_id IS NOT NULL)::int owned
     FROM inquiry WHERE org_id=1 AND deleted_at IS NULL AND status='active'`,
);
out.push('=== inquiry(active) ===\n' + JSON.stringify(tri.rows[0]));

const adj = await ownerPool.query(
  `SELECT id, level, source, owner_person_id, triage->'adjudication' AS adjudication
     FROM inquiry WHERE org_id=1 AND deleted_at IS NULL AND triage ? 'adjudication' LIMIT 5`,
);
out.push('=== adjudication rows ===\n' + JSON.stringify(adj.rows, null, 1));

const os = await ownerPool.query(
  `SELECT owner_source, sea, count(*)::int n, count(*) FILTER (WHERE owner_person_id IS NOT NULL)::int with_owner
     FROM ownership WHERE org_id=1 AND deleted_at IS NULL GROUP BY owner_source, sea ORDER BY n DESC`,
);
out.push('=== ownership.owner_source ===\n' + JSON.stringify(os.rows));

const tr = await ownerPool.query(`SELECT DISTINCT jsonb_object_keys(triage) k FROM inquiry WHERE org_id=1 AND triage <> '{}'::jsonb`);
out.push('=== triage keys ===\n' + tr.rows.map((r) => r.k).join(', '));

writeFileSync('e:/0-Qoder/0-ICAP/.selftest/triagerecon.out.txt', out.join('\n\n') + '\n', 'utf8');
console.log(out.join('\n\n'));
await ownerPool.end();

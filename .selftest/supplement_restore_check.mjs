// seed 重跑后基线核验：自测新增的背调报告/摆渡任务应已清除，演示分布恢复。
import { readFileSync } from 'node:fs';
for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const dist = await ownerPool.query(
  `SELECT review_status, count(*)::int AS n FROM background_report WHERE org_id=1 GROUP BY review_status ORDER BY review_status`,
);
console.table(dist.rows);
const left = await ownerPool.query(
  `SELECT count(*)::int AS n FROM background_report WHERE org_id=1 AND sources::text LIKE '%manual_supplement_url%'`,
);
console.log('残留含补充网址的报告 =', left.rows[0].n, '（应为 0）');
const src = await ownerPool.query(`SELECT count(*)::int AS n FROM collection_source WHERE org_id=1`);
console.log('collection_source 行数 =', src.rows[0].n);
const ferry = await ownerPool.query(
  `SELECT count(*)::int AS n FROM ferry_task WHERE org_id=1 AND manifest::text LIKE '%supplement-selfcheck%'`,
);
console.log('自测摆渡任务残留 =', ferry.rows[0].n, '（应为 0）');
await ownerPool.end();

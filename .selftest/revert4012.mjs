// 回滚 inquirycheck 实测对 DEMO-4012（inquiry 918）的改判：恢复待复核演示状态。
import { writeFileSync } from 'node:fs';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const out = [];
const a = await ownerPool.query(
  `UPDATE inquiry SET status='review', triage=triage - 'adjudication', updated_at=now()
    WHERE org_id=1 AND id=918 AND external_ref='DEMO-4012' RETURNING id, status, (triage ? 'adjudication') AS has_adj`,
);
out.push('inquiry 918 revert: ' + JSON.stringify(a.rows));
const b = await ownerPool.query(
  `UPDATE review_queue SET closed_at=NULL, outcome=NULL
    WHERE org_id=1 AND ref_type='inquiry' AND ref_id=918 AND closed_at >= '2026-12-11T02:22:00Z' AND outcome ? 'adjudicated'
    RETURNING id, queue_type`,
);
out.push('review_queue reopened: ' + JSON.stringify(b.rows));
await ownerPool.end();
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/revert4012.out.txt', out.join('\n') + '\n', 'utf8');
console.log('done');

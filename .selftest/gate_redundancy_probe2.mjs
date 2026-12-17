// 取证第二轮：定位 rejected 却不处于 S4 的询盘；并验证 overridden（红线人工放行）会进待跟进列表但门仍不放行。
import { readFileSync } from 'node:fs';
for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const dm = await import('file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js');

const a = await ownerPool.query(
  `SELECT i.id, i.external_ref, i.funnel_stage, i.funnel_sub_stage, b.review_status, b.light, b.redline
     FROM inquiry i JOIN background_report b ON b.inquiry_id=i.id
    WHERE i.org_id=1 AND i.deleted_at IS NULL AND b.review_status IN ('rejected','overridden')
    ORDER BY i.funnel_stage, i.id`,
);
console.log('== rejected / overridden 报告的询盘所处阶段 ==');
console.table(a.rows.map((r) => ({ ref: r.external_ref, stage: r.funnel_stage, sub: r.funnel_sub_stage, review: r.review_status, light: r.light })));

// 直接用 domain 纯函数复算：这类行会不会进「待跟进列表」，以及门判什么
console.log('\n== domain 复算（进列表? / 门放行?） ==');
for (const r of a.rows) {
  const pending = dm.resolvePendingStageKey({
    stage: r.funnel_stage,
    subStage: r.funnel_sub_stage,
    inquiryStatus: 'active',
    assigned: true,
    diligenceReviewStatus: r.review_status,
    diligenceRedline: r.redline,
  });
  const kind = dm.followupKindFromPendingStage(pending);
  const gate = dm.evaluateOutreach({ light: r.light, reviewStatus: r.review_status });
  console.log(
    `   ${r.external_ref} ${r.funnel_stage}/${r.sub ?? '-'} review=${r.review_status} light=${r.light}` +
      ` → 进待跟进=${kind !== null}(${pending ?? '—'}) 门放行=${gate.canOutreach} ｜ ${gate.reason}`,
  );
}
await ownerPool.end();

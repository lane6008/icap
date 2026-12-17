// 取证：待跟进列表（S5 三档）里是否存在背调未放行（非 approved / 红线）的询盘 —— 决定「触达测试」是否冗余。
import { readFileSync } from 'node:fs';
for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

// 与 listFollowups 同款 LATERAL：每条询盘取其"最新一份"报告
const q = await ownerPool.query(
  `SELECT i.id, i.external_ref, i.funnel_stage, i.funnel_sub_stage, i.status,
          b.light, b.review_status, b.redline
     FROM inquiry i
     LEFT JOIN LATERAL (
       SELECT br.light, br.review_status, br.redline FROM background_report br
        WHERE br.org_id=i.org_id
          AND (br.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND br.customer_id=i.customer_id))
        ORDER BY (br.inquiry_id=i.id)::int DESC, br.created_at DESC, br.id DESC LIMIT 1
     ) b ON true
    WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.funnel_stage='S5'
    ORDER BY i.id`,
);
const risky = q.rows.filter((r) => r.review_status !== 'approved');
console.log('S5 询盘总数 =', q.rows.length, '；其中背调非「已通过」= ', risky.length);
console.table(risky.slice(0, 15).map((r) => ({ ref: r.external_ref, sub: r.funnel_sub_stage, light: r.light, review: r.review_status, redline: r.redline })));

// 反向：S4 且背调 rejected / 红线 —— 这类会被 resolvePendingStageKey 排除（用户的直觉在这条上成立）
const s4 = await ownerPool.query(
  `SELECT i.id, i.external_ref, b.review_status, b.light
     FROM inquiry i
     LEFT JOIN LATERAL (
       SELECT br.review_status, br.light FROM background_report br
        WHERE br.org_id=i.org_id AND (br.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND br.customer_id=i.customer_id))
        ORDER BY (br.inquiry_id=i.id)::int DESC, br.created_at DESC, br.id DESC LIMIT 1
     ) b ON true
    WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.funnel_stage='S4' AND (b.review_status='rejected' OR b.light='red')`,
);
console.log('\nS4 且背调不通过/红线（列表已排除，不进待跟进）= ', s4.rows.length);

// 阶段是否会因改判而回退？看 reviewed_at 与 funnel 变更事件
const moved = await ownerPool.query(
  `SELECT count(*)::int AS n FROM inquiry i JOIN background_report b ON b.inquiry_id=i.id
    WHERE i.org_id=1 AND b.review_status='rejected' AND i.funnel_stage <> 'S4'`,
);
console.log('背调 rejected 但阶段已不在 S4 的询盘 = ', moved.rows[0].n, '（>0 即证明改判不回退阶段）');
await ownerPool.end();

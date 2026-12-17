// 临时核对：Agent 自动补分派作业会命中多少条（只读，查完即删）。
import { ownerPool } from 'file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js';

const { rows } = await ownerPool.query(
  `SELECT count(*)::int AS total,
          count(*) FILTER (WHERE owner_person_id IS NULL)::int AS unassigned
     FROM inquiry
    WHERE org_id=1 AND deleted_at IS NULL AND status='active'`,
);
console.log('有效询盘：', JSON.stringify(rows[0]));

const { rows: sweep } = await ownerPool.query(
  `SELECT count(*)::int AS n
     FROM inquiry i
    WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.status='active' AND i.owner_person_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM ownership o
         WHERE o.org_id=i.org_id AND o.deleted_at IS NULL
           AND ((i.customer_id IS NOT NULL AND o.entity_type='customer' AND o.entity_id=i.customer_id)
             OR (i.customer_id IS NULL     AND o.entity_type='inquiry'  AND o.entity_id=i.id))
      )`,
);
console.log('待自动补分派（无任何归属记录）：', JSON.stringify(sweep[0]));

const { rows: cand } = await ownerPool.query(
  `SELECT count(*)::int AS profiles,
          count(*) FILTER (WHERE enabled)::int AS enabled
     FROM assign_profile WHERE org_id=1 AND deleted_at IS NULL`,
);
console.log('销售画像候选：', JSON.stringify(cand[0]));

await ownerPool.end();

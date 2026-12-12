// 核对：icap_user.person_id 与 inquiry.owner_person_id 的对应有多少（验证 workStats 换算后应返回非 0）。
import { writeFileSync } from 'node:fs';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { rows } = await ownerPool.query(
  `SELECT u.id AS user_id, u.username, u.person_id,
          (SELECT count(*) FROM inquiry i WHERE i.org_id=u.org_id AND i.owner_person_id=u.person_id AND i.deleted_at IS NULL)::int AS owned,
          (SELECT count(*) FROM inquiry i WHERE i.org_id=u.org_id AND i.owner_person_id=u.id AND i.deleted_at IS NULL)::int AS wrong_id_match,
          (SELECT count(*) FROM review_queue r WHERE r.org_id=u.org_id AND r.assigned_user_id=u.id AND r.closed_at IS NOT NULL)::int AS reviews_closed
     FROM icap_user u WHERE u.org_id=1 AND u.deleted_at IS NULL ORDER BY owned DESC, u.id`,
);
const out = rows.map((r) => `#${r.user_id} ${r.username} person_id=${r.person_id} owned=${r.owned} wrong_id_match=${r.wrong_id_match} reviews_closed=${r.reviews_closed}`);
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/statsdb.out.txt', out.join('\n') + '\n', 'utf8');
console.log(out.join('\n'));
await ownerPool.end();

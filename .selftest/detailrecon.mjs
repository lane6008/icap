// 需求④现状核查：台账原文/三关字段是否有值、person↔icap_user 姓名来源、ownership 是否已有操作人列。
import { writeFileSync } from 'node:fs';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const out = [];
const q = async (label, sql, params) => {
  try {
    const r = await ownerPool.query(sql, params);
    out.push(`=== ${label} ===\n${JSON.stringify(r.rows, null, 1)}`);
  } catch (e) {
    out.push(`=== ${label} ERROR ===\n${e.message}`);
  }
};

await q(
  'raw sample',
  `SELECT id, channel, external_ref, raw_subject, left(raw_body, 60) AS body60, lang, received_at,
          triage_filter, triage_extract, triage_dedup, confidence
     FROM inquiry_raw ORDER BY id LIMIT 4`,
);
await q(
  'inquiry+raw joined sample',
  `SELECT i.id, i.status, i.level, i.score, i.source, i.raw_id, i.customer_id, i.owner_person_id,
          i.elements, i.triage
     FROM inquiry i WHERE i.org_id=1 AND i.deleted_at IS NULL ORDER BY i.id LIMIT 3`,
);
await q(
  'icap_user cols',
  `SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='icap_user' ORDER BY ordinal_position`,
);
await q(
  'ownership cols',
  `SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='ownership' ORDER BY ordinal_position`,
);
await q(
  'users+person names',
  `SELECT u.id AS user_id, u.username, u.display_name, u.person_id, p.real_name
     FROM icap_user u LEFT JOIN person p ON p.id = u.person_id
    WHERE u.org_id=1 AND u.deleted_at IS NULL ORDER BY u.id LIMIT 20`,
);
await q(
  'active inquiry owner/ownership',
  `SELECT i.id, i.customer_id, i.owner_person_id, p.real_name, o.owner_source, o.note
     FROM inquiry i
     LEFT JOIN ownership o ON o.org_id=i.org_id AND o.deleted_at IS NULL
       AND ((i.customer_id IS NOT NULL AND o.entity_type='customer' AND o.entity_id=i.customer_id)
         OR (i.customer_id IS NULL AND o.entity_type='inquiry' AND o.entity_id=i.id))
     LEFT JOIN person p ON p.id = i.owner_person_id
    WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.status='active' ORDER BY i.id LIMIT 20`,
);

writeFileSync('e:/0-Qoder/0-ICAP/.selftest/detailrecon.out.txt', out.join('\n\n') + '\n', 'utf8');
console.log(out.join('\n\n'));
await ownerPool.end();

// 遗留缺陷核查：assign_rule.target_person_id / assign_profile.person_id 实库取值口径。
import { writeFileSync } from 'node:fs';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const out = [];
const a = await ownerPool.query(
  `SELECT r.id, r.rule_type, r.match_key, r.target_person_id,
          u.username AS as_user, u.person_id AS user_person_id, p_user.real_name AS name_if_user, p_per.real_name AS name_if_person
     FROM assign_rule r
     LEFT JOIN icap_user u ON u.id = r.target_person_id
     LEFT JOIN person p_user ON p_user.id = u.person_id
     LEFT JOIN person p_per ON p_per.id = r.target_person_id
    WHERE r.org_id=1 ORDER BY r.id`,
);
out.push('=== assign_rule ===\n' + JSON.stringify(a.rows, null, 1));
const b = await ownerPool.query(
  `SELECT p.id, p.person_id, p.region, p.group_tags, u.username AS user_with_same_id, pu.real_name AS person_name
     FROM assign_profile p
     LEFT JOIN icap_user u ON u.id = p.person_id
     LEFT JOIN person pu ON pu.id = p.person_id
    WHERE p.org_id=1 ORDER BY p.id`,
);
out.push('=== assign_profile ===\n' + JSON.stringify(b.rows, null, 1));
await ownerPool.end();
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/fixrecon.out.txt', out.join('\n\n') + '\n', 'utf8');
console.log('written');

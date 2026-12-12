// 实库修复：assign_rule.target_person_id 由 icap_user.id 换算为 person.id（与 assign_profile 同体系）。
// 守卫 u.id>=100 保证幂等（person.id 均 <100，换算后不会再命中 join 条件）。
import { writeFileSync } from 'node:fs';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const out = [];
const a = await ownerPool.query(
  `UPDATE assign_rule r SET target_person_id = u.person_id, updated_at = now()
     FROM icap_user u
    WHERE u.id = r.target_person_id AND u.person_id IS NOT NULL AND u.id >= 100 AND r.org_id = 1
    RETURNING r.id, r.match_key, u.username AS was_user, u.person_id AS now_person`,
);
out.push('converted: ' + JSON.stringify(a.rows));
const v = await ownerPool.query(
  `SELECT r.id, r.rule_type, r.match_key, r.target_person_id, p.person_id IS NOT NULL AS in_profile, pr.real_name
     FROM assign_rule r
     LEFT JOIN assign_profile p ON p.org_id = 1 AND p.person_id = r.target_person_id AND p.deleted_at IS NULL
     LEFT JOIN person pr ON pr.id = r.target_person_id
    WHERE r.org_id = 1 ORDER BY r.id`,
);
out.push('verify: \n' + v.rows.map((x) => `${x.id} ${x.rule_type}=${x.match_key} → ${x.target_person_id}(${x.real_name}) in_profile=${x.in_profile}`).join('\n'));
await ownerPool.end();
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/fixseed.out.txt', out.join('\n\n') + '\n', 'utf8');
console.log('done');

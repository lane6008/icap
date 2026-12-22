// 数据变更：M5-02 销售部花名册新增 1 条「未入系统（待添加）」人员 —— 只写只读 person 表，不建 icap_user/不写 assign_profile。
// 口径对齐现有人工编号（person.id 无序列，现最大 16 → 取 17）、class=4 一线业务岗、dept_id=10 销售1组、super_id=13 刘十（销售主管）。
// 幂等：按 id 与 username 双重避让，重复执行不产生第二行。
import { writeFileSync } from 'node:fs';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const out = [];
const log = (s) => out.push(s);

const NEW = {
  id: 17,
  username: 'chenshisi',
  real_name: '陈十四',
  class: 4,
  job: '销售业务',
  dept_id: 10,
  super_id: 13,
  phone: '13800000017',
  email: 'chenshisi@company.com',
  status: 1,
};

const dup = await ownerPool.query(
  `SELECT id, username, real_name FROM person WHERE id = $1 OR username = $2 OR real_name = $3`,
  [NEW.id, NEW.username, NEW.real_name],
);
if (dup.rowCount) {
  log(`SKIP：已存在 ${JSON.stringify(dup.rows)}`);
} else {
  const ins = await ownerPool.query(
    `INSERT INTO person (id, username, real_name, class, job, dept_id, super_id, phone, email, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now(), now()) RETURNING id`,
    [NEW.id, NEW.username, NEW.real_name, NEW.class, NEW.job, NEW.dept_id, NEW.super_id, NEW.phone, NEW.email, NEW.status],
  );
  log(`INSERT ok person.id=${ins.rows[0].id}`);
}

// 复核：销售部子树花名册（与 identity-admin.listPersons 同口径）应出现 1 行 enrolled=false
const verify = await ownerPool.query(`
WITH RECURSIVE sub AS (
  SELECT id FROM department WHERE name = '销售部'
  UNION ALL SELECT d.id FROM department d JOIN sub s ON d.parent_id = s.id
)
SELECT p.id, p.real_name, p.username, p.job, d.name AS dept,
       u.id AS account_user_id,
       (SELECT array_agg(role_code) FROM icap_user_role ur WHERE ur.org_id = u.org_id AND ur.user_id = u.id) AS roles
  FROM person p
  LEFT JOIN department d ON d.id = p.dept_id
  LEFT JOIN icap_user u ON u.org_id = 1 AND u.person_id = p.id AND u.deleted_at IS NULL
 WHERE p.status = 1 AND p.dept_id = ANY((SELECT array_agg(id) FROM sub)::int[])
 ORDER BY p.dept_id, p.id`);
log(`\n--- M5-02 销售部花名册 ${verify.rowCount} 行 ---`);
for (const r of verify.rows) {
  log(`  person=${r.id} ${r.real_name}(${r.username}) job=${r.job} dept=${r.dept} => ` +
    (r.account_user_id != null ? `已入系统 user=${r.account_user_id} roles=${(r.roles ?? []).join(',')}` : '待添加（未入系统）'));
}
log(`未入系统条数 = ${verify.rows.filter((r) => r.account_user_id == null).length}`);

// 确认没有误建账号/画像
const chk = await ownerPool.query(
  `SELECT (SELECT count(*) FROM icap_user WHERE person_id = 17) AS users,
          (SELECT count(*) FROM assign_profile WHERE person_id = 17) AS profiles`,
);
log(`副作用检查：icap_user(17)=${chk.rows[0].users} assign_profile(17)=${chk.rows[0].profiles}（应为 0/0）`);

writeFileSync('e:/0-Qoder/0-ICAP/.selftest/person_add_pending_enroll.out.txt', out.join('\n'), 'utf8');
console.log('done, lines =', out.length);
await ownerPool.end();

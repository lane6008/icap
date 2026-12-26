// 迁移 0080 外部登记转换路径实测：植入临时 external 行 → 重跑 0080 → 校验转成系统账号 → 清理
import fs from 'node:fs';
import path from 'node:path';
for (const line of fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const pg = await import('../packages/db/node_modules/pg/lib/index.js');
const url =
  process.env.DATABASE_URL_OWNER ||
  `postgresql://${process.env.PGSQL_USER}:${process.env.PGSQL_PASSWORD}@${process.env.PGSQL_HOST}:${process.env.PGSQL_PORT}/${process.env.PGSQL_DATABASE}`;
const c = new pg.default.Client({ connectionString: url });
await c.connect();
const q = async (s, p) => (await c.query(s, p)).rows;
const sql = fs.readFileSync(path.resolve('packages/db/migrations/0080_signer_role_internal.sql'), 'utf8');

try {
  // 全程单事务 + READ UNCOMMITTED：种子行与迁移效果可见，最后整体 ROLLBACK 不留痕
  await c.query('BEGIN ISOLATION LEVEL READ UNCOMMITTED');
  // 用例 A：有 person 且该 person 已有启用账号 → 应复用
  const [p1] = await q('select id from person where id not in (select coalesce(person_id,-1) from icap_user where person_id is not null) limit 1');
  const [reuse] = await q('select u.id, u.person_id, p.real_name from icap_user u join person p on p.id=u.person_id where u.status=$1 and u.deleted_at is null limit 1', ['active']);
  console.log('reuse base user:', JSON.stringify(reuse));

  const rowsA = await q(
    `INSERT INTO quotation_signer (org_id, "function", signer_kind, user_id, feishu_account, person_id, approval_item_id, signer_name, note)
     VALUES (1, 'legal', 'external', NULL, 'ou_probe_legal_ext', $1, $3, $2, 'probe-A 有person有账号')
     RETURNING id`,
    [reuse.person_id, reuse.real_name, 13],
  );
  console.log('insert A rows:', JSON.stringify(rowsA));
  const a = rowsA[0];
  // 用例 B：person 无关联账号 → 应新建
  const noAcct = await q('select p.id from person p where not exists (select 1 from icap_user u where u.person_id = p.id) limit 1');
  const bRows = noAcct[0]
    ? await q(
        `INSERT INTO quotation_signer (org_id, "function", signer_kind, user_id, feishu_account, person_id, approval_item_id, signer_name, note)
         VALUES (1, 'legal', 'external', NULL, 'ou_probe_legal_new', $1, 13, '探针乙', 'probe-B 有person无账号')
         RETURNING id`,
        [noAcct[0].id],
      )
    : [];
  const b = bRows[0];
  // 用例 C：无 person，仅飞书号 → 应新建（md5 用户名）
  const [cc] = await q(
    `INSERT INTO quotation_signer (org_id, "function", signer_kind, user_id, feishu_account, approval_item_id, signer_name, note)
     VALUES (1, 'legal', 'external', NULL, 'ou_probe_legal_noperson', 13, '探针丙', 'probe-C 无person')
     RETURNING id`,
  );
  console.log('seeded ids:', a && a.id, b && b.id, cc && cc.id);

  await c.query(sql);
  console.log('apply 0080 (1st): OK');
  await c.query(sql);
  console.log('apply 0080 (2nd, idempotency): OK');

  const seedIds = [a, b, cc].filter(Boolean).map((r) => r.id);
  const after = await q(
    `SELECT s.id, s."function", s.signer_kind, s.user_id, s.person_id, u.username, u.hash_algo, u.must_change_password, u.status,
            (SELECT count(*) FROM icap_user_role ur WHERE ur.user_id = s.user_id AND ur.role_code = 'signer') AS signer_roles
       FROM quotation_signer s LEFT JOIN icap_user u ON u.id = s.user_id
      WHERE s.id = ANY($1) ORDER BY s.id`,
    [seedIds],
  );
  for (const r of after) console.log(JSON.stringify(r));

  const ids = after.map((r) => Number(r.user_id)).filter((n) => n !== Number(reuse.id));
  console.log('new user ids (exclude reused):', JSON.stringify(ids));
  await c.query('ROLLBACK');
  console.log('rolled back; remaining external:', JSON.stringify(await q("select count(*) as n from quotation_signer where signer_kind='external'")));
  console.log('remaining probe users:', JSON.stringify(await q("select count(*) as n from icap_user where username like 'signer_%'")));
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  console.log('FAIL ->', e.message);
  process.exitCode = 1;
}
await c.end();

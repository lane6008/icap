// 初始账号创建 CLI（首登强制改密）。口令 Argon2id 哈希由应用层生成，明文仅一次性输出。
// 用法: node --experimental-strip-types src/auth/bootstrap.ts <username> <displayName> <roleCode> [password]
import { appPool } from '@icap/db';
import { hashPassword, generateTempPassword } from './password.js';

async function main() {
  const [, , username, displayName, roleCode, passwordArg] = process.argv;
  if (!username || !displayName || !roleCode) {
    console.error('用法: bootstrap.ts <username> <displayName> <roleCode> [password]');
    process.exit(1);
  }
  const plain = passwordArg && passwordArg.length ? passwordArg : generateTempPassword(12);
  const { hash, algo } = await hashPassword(plain);
  const exists = (
    await appPool.query('SELECT id FROM icap_user WHERE username=$1', [username])
  ).rows[0];

  let userId: number;
  if (exists) {
    await appPool.query(
      'UPDATE icap_user SET password_hash=$2, hash_algo=$3, must_change_password=true WHERE id=$1',
      [exists.id, hash, algo],
    );
    userId = exists.id as number;
    console.log(`已存在用户 ${username}（id=${userId}），已重置口令并置首登强制改密。`);
  } else {
    const r = await appPool.query(
      `INSERT INTO icap_user (username, display_name, password_hash, hash_algo, must_change_password)
       VALUES ($1,$2,$3,$4,true) RETURNING id`,
      [username, displayName, hash, algo],
    );
    userId = r.rows[0].id as number;
    await appPool.query('INSERT INTO icap_user_role (user_id, role_code) VALUES ($1,$2)', [userId, roleCode]);
    console.log(`已创建用户 ${username}（id=${userId}，角色=${roleCode}，首登强制改密）。`);
  }
  if (!passwordArg) {
    console.log(`临时密码（仅本次展示，请立即妥善转交）：${plain}`);
  }
  await appPool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

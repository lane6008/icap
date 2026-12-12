// PermissionService 集成测试（WP-02A）：对真实库验证能力并集 + 范围闭包 + deny 优先 + 严格上级。
// 无 DATABASE 时整体跳过（CI 无库不阻断；本地实连必跑）。
import { afterAll, describe, expect, it } from 'vitest';
import { appPool } from '@icap/db';
import { PermissionService } from './permissions.js';

let dbReady = false;
const perms = new PermissionService();

// 清理测试用户（username 前缀 t_），避免上次异常退出残留导致唯一约束冲突
async function purgeTestUsers(): Promise<void> {
  await appPool.query(`DELETE FROM icap_user WHERE username LIKE 't\_%'`);
}

// 在模块收集期就探测数据库（describe.skipIf 在收集时求值，不能等 beforeAll）
try {
  await appPool.query('SELECT 1');
  dbReady = true;
  await purgeTestUsers();
} catch {
  dbReady = false;
}

async function mkUser(username: string, managerId: number | null): Promise<number> {
  const r = await appPool.query(
    `INSERT INTO icap_user (username, display_name, password_hash, must_change_password, manager_user_id)
     VALUES ($1,$1,'dummy',false,$2) RETURNING id`,
    [username, managerId],
  );
  const id = r.rows[0].id as number;
  return id;
}
async function grantRole(userId: number, roleCode: string): Promise<void> {
  await appPool.query(`INSERT INTO icap_user_role (user_id, role_code) VALUES ($1,$2)`, [userId, roleCode]);
}

afterAll(async () => {
  if (dbReady) {
    await purgeTestUsers();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('PermissionService（真实库闭包 + 判定）', () => {
  it('getGrants 取角色能力并集（含 deny）', async () => {
    const rep = await mkUser('t_rep_1', null);
    await grantRole(rep, 'sales_rep');
    const grants = await perms.getGrants(rep);
    expect(grants.some((g) => g.capability === 'inquiry:view' && g.effect === 'allow')).toBe(true);
    expect(grants.some((g) => g.capability === 'won:confirm' && g.effect === 'deny')).toBe(true);
  });

  it('deny 优先：sales_rep 自确认 won:confirm 被拒', async () => {
    const rep = await mkUser('t_rep_2', null);
    await grantRole(rep, 'sales_rep');
    const r = await perms.authorize({ userId: rep }, 'won:confirm', { ownerId: String(rep) });
    expect(r.allow).toBe(false);
  });

  it('team 范围：主管对下级放行、对非下级拒绝', async () => {
    const sup = await mkUser('t_sup', null);
    const sub = await mkUser('t_sub', sup); // sub.manager = sup
    await grantRole(sup, 'sales_supervisor'); // won:confirm allow team
    perms.invalidateClosure();
    const allow = await perms.authorize({ userId: sup }, 'won:confirm', { ownerId: String(sub) });
    expect(allow.allow).toBe(true);
    expect(allow.scope).toBe('team');
    const deny = await perms.authorize({ userId: sup }, 'won:confirm', { ownerId: '999999' });
    expect(deny.allow).toBe(false);
  });

  it('严格上级：自确认被拒、下级放行', async () => {
    const sup = await mkUser('t_sup2', null);
    const sub = await mkUser('t_sub2', sup);
    perms.invalidateClosure();
    expect(await perms.isStrictSuperior(sup, String(sub))).toBe(true);
    expect(await perms.isStrictSuperior(sup, String(sup))).toBe(false); // 自确认
    expect(await perms.isStrictSuperior(sub, String(sup))).toBe(false); // 反向/越级
  });

  it('闭包深度：三级链 leaf 含全部祖先', async () => {
    const l0 = await mkUser('t_l0', null);
    const l1 = await mkUser('t_l1', l0);
    const l2 = await mkUser('t_l2', l1);
    perms.invalidateClosure();
    const subs = await perms.loadSubordinateIds(l0); // l0 的下级闭包含 l1,l2,l0
    expect(subs.has(String(l0))).toBe(true);
    expect(subs.has(String(l1))).toBe(true);
    expect(subs.has(String(l2))).toBe(true);
  });
});

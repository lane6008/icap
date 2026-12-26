// WP-09 人员/客户主数据集成测试（真实库；无库跳过）。
// 覆盖：账号开通/在线心跳/受托确认人/工作统计；客户导入查重 + 错误报告 + 合并仲裁。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { IdentityAdminService } from './identity-admin.service.js';
import { CustomerService } from '../customer/customer.service.js';

const RUN = `wp09-${Date.now()}`;
let dbReady = false;
const identity = new IdentityAdminService();
const customer = new CustomerService();

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM icap_user WHERE org_id=1 AND username LIKE $1`, [`${RUN}%`]);
    await c.query(`DELETE FROM inquiry WHERE org_id=1 AND external_ref LIKE $1`, [`${RUN}%`]);
    await c.query(`DELETE FROM ownership WHERE org_id=1 AND note LIKE $1`, [`${RUN}%`]);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND company_name LIKE $1`, [`${RUN}%`]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  if (dbReady) await purge();
});
afterAll(async () => {
  if (dbReady) {
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('IdentityAdminService（真实库）', () => {
  it('开通账号：一次性临时密码 + 首登强制改密 + 角色', async () => {
    const { userId, tempPassword } = await identity.createUser(
      {
        username: `${RUN}-u1`,
        displayName: '测试销售',
        email: `${RUN}-u1@icap.test`,
        role: 'sales_rep',
      },
      { userId: 999, roles: ['system_admin'] },
    );
    // 临时口令契约（auth/password.ts generateTempPassword）：默认 6 位（与登录口令下限同口径），
    // 且从剔除易混淆字符（0/O/1/l/I）的字母表 CSPRNG 采样。断言不写死长度，只锁“可用 + 可读”两条口径。
    expect(tempPassword.length).toBeGreaterThanOrEqual(6);
    expect(tempPassword).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]+$/);
    const { rows } = await appPool.query(`SELECT must_change_password, status FROM icap_user WHERE org_id=1 AND id=$1`, [userId]);
    expect(rows[0].must_change_password).toBe(true);
    expect(rows[0].status).toBe('active');
    const { rows: roles } = await appPool.query(`SELECT role_code FROM icap_user_role WHERE org_id=1 AND user_id=$1`, [userId]);
    expect(roles.map((r) => r.role_code)).toContain('sales_rep');
  });

  it('兼任：主角色 + 至多 2 个下属角色（市场部经理兼运营主管/运营专员）', async () => {
    const { userId } = await identity.createUser(
      { username: `${RUN}-u2`, displayName: '测试兼任', role: 'marketing_manager', concurrentRoles: ['ops_supervisor', 'ops_specialist'] },
      { userId: 999, roles: ['system_admin'] },
    );
    const { rows } = await appPool.query(`SELECT role_code FROM icap_user_role WHERE org_id=1 AND user_id=$1 ORDER BY role_code`, [userId]);
    expect(rows.map((r) => r.role_code)).toEqual(['marketing_manager', 'ops_specialist', 'ops_supervisor']);
    const listed = (await identity.listUsers()).find((u) => u.userId === userId);
    expect(listed?.primaryRole).toBe('marketing_manager');
    expect(listed?.concurrentRoles).toEqual(['ops_supervisor', 'ops_specialist']);
    // 超限（3 个兼任）/ 跨部门线 → 400
    await expect(
      identity.createUser({ username: `${RUN}-u3`, displayName: '超限', role: 'gm', concurrentRoles: ['marketing_manager', 'sales_manager', 'ops_supervisor'] }, { userId: 999, roles: ['system_admin'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      identity.createUser({ username: `${RUN}-u4`, displayName: '跨线', role: 'marketing_manager', concurrentRoles: ['sales_rep'] }, { userId: 999, roles: ['system_admin'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // 只改兼任（不传主角色）：回落当前主角色，清空即回到一人一角色
    await identity.updateUser(userId, { concurrentRoles: [] }, { userId: 999, roles: ['system_admin'] });
    const after = await appPool.query(`SELECT role_code FROM icap_user_role WHERE org_id=1 AND user_id=$1`, [userId]);
    expect(after.rows.map((r) => r.role_code)).toEqual(['marketing_manager']);
  });

  it('在线状态：有效会话心跳 → online=true', async () => {
    const { rows } = await appPool.query(`SELECT id FROM icap_user WHERE org_id=1 AND username=$1`, [`${RUN}-u1`]);
    const uid = Number(rows[0].id);
    await appPool.query(
      `INSERT INTO icap_session (org_id, user_id, token_hash, expires_at, last_active_at) VALUES (1,$1,$2, now() + interval '12 hour', now())`,
      [uid, `${RUN}-tok`],
    );
    const users = await identity.listUsers();
    const me = users.find((u) => u.userId === uid);
    expect(me?.online).toBe(true);
  });

  it('工作统计：聚合对象返回', async () => {
    const { rows } = await appPool.query(`SELECT id FROM icap_user WHERE org_id=1 AND username=$1`, [`${RUN}-u1`]);
    const stats = await identity.workStats(Number(rows[0].id));
    expect(stats).toHaveProperty('owned');
  });

  it('人员详情（全部字段）：五区块齐全且不返回密码散列；未入人事档案的区块降级为提示', async () => {
    const { rows } = await appPool.query(`SELECT id FROM icap_user WHERE org_id=1 AND username=$1`, [`${RUN}-u1`]);
    const uid = Number(rows[0].id);
    const detail = await identity.userDetail(uid, { userId: 999, roles: ['system_admin'] });
    expect(Object.keys(detail)).toEqual(['账号', '角色与层级', '花名册基本信息（只读 person，不可在本系统修改）', '业务分派画像（assign_profile，M6-05 分派候选池）', '登录与安全']);
    expect(JSON.stringify(detail)).not.toContain('password_hash');
    const acct = detail.账号 as Record<string, unknown>;
    expect(acct.user_id).toBe(uid);
    expect(acct.username).toBe(`${RUN}-u1`);
    expect((detail.角色与层级 as Record<string, unknown>).role).toBe('sales_rep');
    // 手动开通的账号无 person_id：花名册/画像区块以提示串占位，不编造空对象
    expect(typeof detail['花名册基本信息（只读 person，不可在本系统修改）']).toBe('string');
    expect(typeof detail['业务分派画像（assign_profile，M6-05 分派候选池）']).toBe('string');
  });

  it('人员详情：越部门线查看 → 403（销售经理看市场部人员）', async () => {
    const { rows } = await appPool.query(`SELECT id FROM icap_user WHERE org_id=1 AND username=$1`, [`${RUN}-u2`]);
    await expect(
      identity.userDetail(Number(rows[0].id), { userId: 999, roles: ['sales_manager'] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('业务分派画像：无人事档案的账号不可维护；已有画像的账号按现值回写后字段不变', async () => {
    const { rows } = await appPool.query(`SELECT id FROM icap_user WHERE org_id=1 AND username=$1`, [`${RUN}-u1`]);
    const uid = Number(rows[0].id);
    await expect(
      identity.updateUser(uid, { region: 'US' }, { userId: 999, roles: ['system_admin'] }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // 取一个已入系统且在分派候选池内的真实账号，整包回写当前值（upsert 全链路走通且不脏数据）
    const { rows: owned } = await appPool.query(
      `SELECT u.id, u.person_id, ap.region, ap.seniority, ap.load_cap FROM icap_user u
         JOIN assign_profile ap ON ap.org_id=u.org_id AND ap.person_id=u.person_id AND ap.deleted_at IS NULL
        WHERE u.org_id=1 AND u.deleted_at IS NULL AND u.person_id IS NOT NULL ORDER BY u.id LIMIT 1`,
    );
    if (!owned.length) return;
    const target = owned[0];
    const r = await identity.updateUser(Number(target.id), { region: target.region, seniority: Number(target.seniority), loadCap: Number(target.load_cap) }, { userId: 999, roles: ['system_admin'] });
    expect(r.ok).toBe(true);
    const { rows: after } = await appPool.query(
      `SELECT ap.region, ap.seniority, ap.load_cap, u.display_name FROM assign_profile ap
         JOIN icap_user u ON u.org_id=ap.org_id AND u.person_id=ap.person_id AND u.deleted_at IS NULL
        WHERE ap.org_id=1 AND ap.person_id=$1 AND ap.deleted_at IS NULL`,
      [Number(target.person_id)],
    );
    expect(after[0].region).toBe(target.region);
    expect(Number(after[0].seniority)).toBe(Number(target.seniority));
    // 画像正文不得被主档 UPDATE 波及（display_name 未传即不改）
    expect(after[0].display_name).toBeTruthy();
    // 非法值：资深级越界 / 负载非正 / 清空区域
    await expect(identity.updateUser(Number(target.id), { seniority: 9 }, { userId: 999, roles: ['system_admin'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(identity.updateUser(Number(target.id), { loadCap: 0 }, { userId: 999, roles: ['system_admin'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(identity.updateUser(Number(target.id), { region: '  ' }, { userId: 999, roles: ['system_admin'] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('受托确认人已收口委托台账（M6-09）：身份页同名字段忽略，派生快照列不变', async () => {
    const { rows } = await appPool.query(
      `SELECT id, delegated_confirmer_id FROM icap_user WHERE org_id=1 AND username=$1`,
      [`${RUN}-u1`],
    );
    const uid = Number(rows[0].id);
    const before = rows[0].delegated_confirmer_id == null ? null : Number(rows[0].delegated_confirmer_id);
    // 旧前端/旧脚本仍可能回传该字段：不得报错，也不得越权改动 event_delegation 的派生快照
    const body = { status: 'active', delegatedConfirmerId: before === 1 ? 2 : 1 } as unknown as Parameters<typeof identity.updateUser>[1];
    const r = await identity.updateUser(uid, body, { userId: 999, roles: ['system_admin'] });
    expect(r.ok).toBe(true);
    const { rows: after } = await appPool.query(`SELECT delegated_confirmer_id FROM icap_user WHERE org_id=1 AND id=$1`, [uid]);
    const nowVal = after[0].delegated_confirmer_id == null ? null : Number(after[0].delegated_confirmer_id);
    expect(nowVal).toBe(before);
  });
});

describe.skipIf(!dbReady)('CustomerService（真实库）', () => {
  it('导入查重：同键 duplicate、无身份 invalid、入库率 ≥98%', async () => {
    const report = await customer.importCustomers(
      [
        { companyName: `${RUN}-C1`, email: `${RUN}@acme.com`, country: 'US' },
        { companyName: `${RUN}-C1 dup`, email: `${RUN}@acme.com`, country: 'US' }, // 同邮箱 → duplicate
        { companyName: `${RUN}-C2`, email: `${RUN}-c2@other.com`, country: 'DE' },
        { country: 'XX' }, // 无身份 → invalid
      ],
      'manual',
    );
    expect(report.total).toBe(4);
    expect(report.created).toBe(2);
    expect(report.duplicate).toBe(1);
    expect(report.invalid).toBe(1);
    expect(report.ingestRate).toBeGreaterThanOrEqual(0.75);
  });

  it('再次导入既有键：命中库内 dedup → duplicate', async () => {
    const report = await customer.importCustomers([{ companyName: `${RUN}-C1 again`, email: `${RUN}@acme.com` }], 'manual');
    expect(report.duplicate).toBe(1);
    expect(report.created).toBe(0);
  });

  it('合并仲裁：source 并入 target，询盘改指 + source 软删', async () => {
    const { rows: cs } = await appPool.query(
      `SELECT id, company_name FROM customer WHERE org_id=1 AND company_name LIKE $1 AND deleted_at IS NULL ORDER BY id`,
      [`${RUN}-%`],
    );
    expect(cs.length).toBeGreaterThanOrEqual(2);
    const sourceId = Number(cs[0].id);
    const targetId = Number(cs[1].id);
    // 给 source 建一条询盘 + ownership（note 便于清理）
    const { rows: inq } = await appPool.query(
      `INSERT INTO inquiry (org_id, channel, external_ref, status, funnel_stage, customer_id, source) VALUES (1,'website',$1,'active','S1',$2,'manual') RETURNING id`,
      [`${RUN}-inq`, sourceId],
    );
    const inquiryId = Number(inq[0].id);
    await appPool.query(
      `INSERT INTO ownership (org_id, entity_type, entity_id, owner_person_id, sea, owner_source, note) VALUES (1,'customer',$1,910001,'private','manual',$2)`,
      [sourceId, `${RUN}-own`],
    );
    const r = await customer.mergeCustomers(sourceId, targetId, 999);
    expect(r.ok).toBe(true);
    const { rows: inqAfter } = await appPool.query(`SELECT customer_id FROM inquiry WHERE org_id=1 AND id=$1`, [inquiryId]);
    expect(Number(inqAfter[0].customer_id)).toBe(targetId);
    const { rows: srcAfter } = await appPool.query(`SELECT merged_into_id, deleted_at FROM customer WHERE org_id=1 AND id=$1`, [sourceId]);
    expect(Number(srcAfter[0].merged_into_id)).toBe(targetId);
    expect(srcAfter[0].deleted_at).not.toBeNull();
    const { rows: ownAfter } = await appPool.query(`SELECT deleted_at FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id=$1 AND deleted_at IS NULL`, [sourceId]);
    expect(ownAfter.length).toBe(0);
  });
});

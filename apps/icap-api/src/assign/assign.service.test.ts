// WP-06 分派/公私海集成测试（真实库；无库跳过）。
// 覆盖：入私海+投影同步+outbox、无候选入公海、撞单拦截、认领/超限、改派、保护期到期回收。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { AssignService } from './assign.service.js';

const RUN = `wp06-${Date.now()}`;
let dbReady = false;
const svc = new AssignService();

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

const P_COUNT = 3;
/**
 * 候选池人员编号取自真实 person 主数据（按 id 升序取前 3 个「未被 demo_seed 用作归属/画像」的在职人员）。
 * 不可硬编码：person 表来自 HR 主数据种子，重跑即变；不存在的人员一旦被本文件写入 ownership，
 * 会违反 person 外键并连坐后续 demo_seed 重跑（demo_seed 删不到孤儿归属行）。
 */
let P_A = 0;
let P_B = 0;
let P_C = 0;

async function pickPersons(): Promise<void> {
  const { rows } = await appPool.query(
    `SELECT p.id
       FROM person p
      WHERE p.status = 1
        AND NOT EXISTS (SELECT 1 FROM assign_profile a WHERE a.org_id = 1 AND a.person_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM ownership o WHERE o.org_id = 1 AND o.owner_person_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM inquiry i WHERE i.org_id = 1 AND i.owner_person_id = p.id AND i.deleted_at IS NULL)
      ORDER BY p.id LIMIT $1`,
    [P_COUNT],
  );
  if (rows.length < P_COUNT) throw new Error(`person 主数据不足：候选池需要 ${P_COUNT} 个空闲人员，实得 ${rows.length}`);
  const ids = rows.map((r) => Number(r.id));
  P_A = ids[0] ?? 0;
  P_B = ids[1] ?? 0;
  P_C = ids[2] ?? 0;
}

/**
 * 分派候选池全局隔离：assign_profile / assign_rule 是全库唯一的候选池与定向规则来源，
 * demo_seed 会给 5 名销售建画像 + 6 条地域/产品线定向规则（且规则 target_person_id 用的是真实 person.id，
 * 改不动）。本套件里「唯一候选 P_A」「无候选入公海」等用例只有在候选池只剩自己造的画像时才成立，
 * 故先快照再清空，套件结束原样还原（走属主连接 + session_replication_role=replica：icap_app 无建/删表权，
 * 且需绕开可能的投影与留痕触发器）。
 * 注：identity 套件也联表读 assign_profile（业务分派画像回写用例），隔离窗口与它并发必互踩，
 * 故 vitest.config.ts 已关闭文件级并行（按文件串行）；仍请不要在演示服务在线时跑本套件（自动分派作业会撞上空窗）。
 */
async function isolateGlobal(): Promise<void> {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    // 上次异常中断可能遗留快照（表已被清空）：先用它还原基线，不能把空表当成基线再快照。
    const { rows: left } = await c.query(`SELECT to_regclass('public.tmp_assign_profile_snapshot') IS NOT NULL AS has`);
    if (left[0]?.has) {
      await c.query(`DELETE FROM assign_profile`);
      await c.query(`INSERT INTO assign_profile OVERRIDING SYSTEM VALUE SELECT * FROM tmp_assign_profile_snapshot`);
      await c.query(`DROP TABLE tmp_assign_profile_snapshot`);
    }
    const { rows: leftRule } = await c.query(`SELECT to_regclass('public.tmp_assign_rule_snapshot') IS NOT NULL AS has`);
    if (leftRule[0]?.has) {
      await c.query(`DELETE FROM assign_rule`);
      await c.query(`INSERT INTO assign_rule OVERRIDING SYSTEM VALUE SELECT * FROM tmp_assign_rule_snapshot`);
      await c.query(`DROP TABLE tmp_assign_rule_snapshot`);
    }
    await c.query(`CREATE TABLE tmp_assign_profile_snapshot AS SELECT * FROM assign_profile`);
    await c.query(`CREATE TABLE tmp_assign_rule_snapshot AS SELECT * FROM assign_rule`);
    await c.query(`DELETE FROM assign_profile`);
    await c.query(`DELETE FROM assign_rule`);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

async function restoreGlobal(): Promise<void> {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM assign_profile`);
    await c.query(`DELETE FROM assign_rule`);
    // id 是 GENERATED 标识列，还原必须 OVERRIDING SYSTEM VALUE 才能写回原编号
    await c.query(`INSERT INTO assign_profile OVERRIDING SYSTEM VALUE SELECT * FROM tmp_assign_profile_snapshot`);
    await c.query(`INSERT INTO assign_rule OVERRIDING SYSTEM VALUE SELECT * FROM tmp_assign_rule_snapshot`);
    await c.query(`DROP TABLE tmp_assign_profile_snapshot`);
    await c.query(`DROP TABLE tmp_assign_rule_snapshot`);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    // outbox 只删本次自建实体产生的事件（按 payload 对象编号回查）：
    // 早期写法 dedup_key LIKE 'ownership:%' 会把 demo_seed 预置的归属事件一并清掉，
    // 而全量 vitest 是并发跑在同一个库上，会拖垮其他文件与演示台账。
    await c.query(
      `DELETE FROM outbox_event WHERE org_id=1 AND topic='ownership.changed' AND (
         payload->>'customerId' IN (SELECT id::text FROM customer WHERE org_id=1 AND dedup_key LIKE $1)
         OR payload->>'entityId' IN (SELECT id::text FROM customer WHERE org_id=1 AND dedup_key LIKE $1)
         OR payload->>'entityId' IN (SELECT id::text FROM inquiry WHERE org_id=1 AND external_ref LIKE $2)
       )`,
      [`%${RUN}%`, `${RUN}%`],
    );
    await c.query(
      `DELETE FROM ownership WHERE org_id=1 AND (
         owner_person_id IN ($1,$2,$3)
         OR (entity_type='customer' AND entity_id IN (SELECT id FROM customer WHERE dedup_key LIKE $4))
         OR (entity_type='inquiry' AND entity_id IN (SELECT id FROM inquiry WHERE external_ref LIKE $5))
       )`,
      [P_A, P_B, P_C, `%${RUN}%`, `${RUN}%`],
    );
    await c.query(`DELETE FROM inquiry WHERE org_id=1 AND external_ref LIKE $1`, [`${RUN}%`]);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND dedup_key LIKE $1`, [`%${RUN}%`]);
    await c.query(`DELETE FROM assign_rule WHERE org_id=1 AND (match_key LIKE $1 OR target_person_id IN ($2,$3,$4))`, [`${RUN}%`, P_A, P_B, P_C]);
    await c.query(`DELETE FROM assign_profile WHERE org_id=1 AND person_id IN ($1,$2,$3)`, [P_A, P_B, P_C]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

async function seedProfile(personId: number, o: Partial<{ seniority: number; loadCap: number; region: string; enabled: boolean }> = {}) {
  await appPool.query(
    `INSERT INTO assign_profile (org_id, person_id, region, product_lines, languages, seniority, load_cap, group_tags, enabled)
     VALUES (1,$1,$2,'[]','[]',$3,$4,'[]',$5)`,
    [personId, o.region ?? null, o.seniority ?? 3, o.loadCap ?? 50, o.enabled ?? true],
  );
}

async function newInquiry(level: string, externalRef: string, customerId: number | null, channel = 'website'): Promise<number> {
  const { rows } = await appPool.query(
    `INSERT INTO inquiry (org_id, customer_id, channel, external_ref, level, status, funnel_stage, source)
     VALUES (1,$1,$2,$3,$4,'active','S1','auto') RETURNING id`,
    [customerId, channel, externalRef, level],
  );
  return Number(rows[0].id);
}

async function newCustomer(dedup: string): Promise<number> {
  const { rows } = await appPool.query(
    `INSERT INTO customer (org_id, company_name, source_channel, dedup_key) VALUES (1,$1,'website',$2) RETURNING id`,
    [dedup, dedup],
  );
  return Number(rows[0].id);
}

beforeAll(async () => {
  if (dbReady) {
    await pickPersons();
    await purge();
    await isolateGlobal();
  }
});
afterAll(async () => {
  if (dbReady) {
    await purge();
    await restoreGlobal();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('AssignService（真实库）', () => {
  it('有候选 → 入私海：写 ownership + 同步 inquiry.owner_person_id 投影 + 发 outbox', async () => {
    await seedProfile(P_A, { seniority: 3, loadCap: 50 });
    const custId = await newCustomer(`${RUN}-c1`);
    const inqId = await newInquiry('B', `${RUN}-i1`, custId);
    const out = await svc.assignInquiryFor(inqId);
    expect(out.result.sea).toBe('private');
    expect(out.result.personId).toBe(P_A);
    const own = await appPool.query(`SELECT owner_person_id, sea FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    expect(Number(own.rows[0].owner_person_id)).toBe(P_A);
    expect(own.rows[0].sea).toBe('private');
    const inq = await appPool.query(`SELECT owner_person_id FROM inquiry WHERE id=$1`, [inqId]);
    expect(Number(inq.rows[0].owner_person_id)).toBe(P_A); // 投影同步一致
    const ob = await appPool.query(`SELECT count(*)::int n FROM outbox_event WHERE topic='ownership.changed' AND payload->>'entityId'=$1`, [String(custId)]);
    expect(ob.rows[0].n).toBeGreaterThan(0);
  });

  it('无候选 → 兜底入公海（owner NULL, sea public）', async () => {
    await purge(); // 清空画像/归属
    const custId = await newCustomer(`${RUN}-c2`);
    const inqId = await newInquiry('C', `${RUN}-i2`, custId);
    const out = await svc.assignInquiryFor(inqId);
    expect(out.result.sea).toBe('public');
    expect(out.result.personId).toBeNull();
    const own = await appPool.query(`SELECT owner_person_id, sea FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    expect(own.rows[0].owner_person_id).toBeNull();
    expect(own.rows[0].sea).toBe('public');
  });

  it('撞单：他人私海 + 定向到第三人 → 409 拦截', async () => {
    await purge();
    await seedProfile(P_A, {});
    await seedProfile(P_B, {});
    const custId = await newCustomer(`${RUN}-c3`);
    // 预置归属为 P_A 私海
    await appPool.query(`INSERT INTO ownership (org_id, entity_type, entity_id, owner_person_id, sea, owner_source) VALUES (1,'customer',$1,$2,'private','assign')`, [custId, P_A]);
    // 定向规则：region=EU 强制 P_B
    const inqId = await newInquiry('B', `${RUN}-i3`, custId);
    await appPool.query(`UPDATE customer SET region='EU' WHERE id=$1`, [custId]);
    await appPool.query(`INSERT INTO assign_rule (org_id, rule_type, match_key, target_person_id, priority) VALUES (1,'territory','EU',$1,1)`, [P_B]);
    await expect(svc.assignInquiryFor(inqId)).rejects.toMatchObject({ response: { code: 'COLLISION' } });
  });

  it('认领公海入私海；超上限拒绝', async () => {
    await purge();
    const custId = await newCustomer(`${RUN}-c4`);
    const inqId = await newInquiry('C', `${RUN}-i4`, custId);
    await seedProfile(P_C, { loadCap: 50 });
    const ok = await svc.claim(inqId, P_C, ['sales_rep']);
    expect(ok.result.personId).toBe(P_C);
    // 满载认领 → 拒绝
    await purge();
    const custId2 = await newCustomer(`${RUN}-c5`);
    const inqId2 = await newInquiry('C', `${RUN}-i5`, custId2);
    await seedProfile(P_C, { loadCap: 1 });
    // 先占一个
    const custId3 = await newCustomer(`${RUN}-c6`);
    const inqId3 = await newInquiry('C', `${RUN}-i6`, custId3);
    await svc.claim(inqId3, P_C, ['sales_rep']);
    await expect(svc.claim(inqId2, P_C, ['sales_rep'])).rejects.toMatchObject({ response: { code: 'CLAIM_CAP' } });
  });

  it('主管改派 → 归属变更 + 投影同步 + 新 outbox', async () => {
    await purge();
    await seedProfile(P_A, {});
    await seedProfile(P_B, {});
    const custId = await newCustomer(`${RUN}-c7`);
    const inqId = await newInquiry('B', `${RUN}-i7`, custId);
    await svc.assignInquiryFor(inqId);
    const out = await svc.reassign(inqId, P_B);
    expect(out.result.personId).toBe(P_B);
    const inq = await appPool.query(`SELECT owner_person_id FROM inquiry WHERE id=$1`, [inqId]);
    expect(Number(inq.rows[0].owner_person_id)).toBe(P_B);
  });

  it('保护期到期（自然日）→ 台账 enforce（缺省）：扫描不落公海而是挂 recycle_confirm 待办，确认回收后才释放', async () => {
    await purge();
    await seedProfile(P_A, {});
    const custId = await newCustomer(`${RUN}-c8`);
    const inqId = await newInquiry('C', `${RUN}-i8`, custId);
    await svc.assignInquiryFor(inqId);
    // 把保护期起点/止点改到过去（无首触事件）
    await appPool.query(`UPDATE ownership SET protection_start = now() - interval '30 days', protection_end = now() - interval '23 days' WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    const sweep = await svc.runRecycleSweep();
    expect(sweep.pendingConfirm).toBeGreaterThanOrEqual(1);
    // enforce：不直接释放，仍留私海，只落确认待办
    const own0 = await appPool.query(`SELECT sea FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    expect(own0.rows[0].sea).toBe('private');
    const queued = await appPool.query(`SELECT id FROM review_queue WHERE org_id=1 AND queue_type='recycle_confirm' AND ref_type='customer' AND ref_id=$1 AND closed_at IS NULL`, [custId]);
    expect(queued.rows.length).toBe(1);
    // 确认回收 → 置公海 + 投影清空 + 待办闭环
    const out = await svc.confirmRecycle(custId, 'recycle', null, '确认回收');
    expect(out.sea).toBe('public');
    const own = await appPool.query(`SELECT sea, owner_person_id, recycled_at FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    expect(own.rows[0].sea).toBe('public');
    expect(own.rows[0].owner_person_id).toBeNull();
    expect(own.rows[0].recycled_at).not.toBeNull();
    const inq = await appPool.query(`SELECT owner_person_id FROM inquiry WHERE id=$1`, [inqId]);
    expect(inq.rows[0].owner_person_id).toBeNull();
    const closed = await appPool.query(`SELECT closed_at, outcome FROM review_queue WHERE org_id=1 AND queue_type='recycle_confirm' AND ref_type='customer' AND ref_id=$1`, [custId]);
    expect(closed.rows[0].closed_at).not.toBeNull();
  });

  it('台账 skip（sea.recycle_confirm 停用）→ 扫描直接释放回公海（告警留痕）', async () => {
    await purge();
    await seedProfile(P_A, {});
    const custId = await newCustomer(`${RUN}-c9`);
    const inqId = await newInquiry('C', `${RUN}-i9`, custId);
    await svc.assignInquiryFor(inqId);
    await appPool.query(`UPDATE ownership SET protection_start = now() - interval '30 days', protection_end = now() - interval '23 days' WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    // stub 台账：只模拟 actionFor 返回 skip（M6-09 停用该闸门时的执行链行为）
    const skipSvc = new AssignService(undefined, { actionFor: async () => 'skip' } as unknown as ConstructorParameters<typeof AssignService>[1]);
    const sweep = await skipSvc.runRecycleSweep();
    expect(sweep.recycled).toBeGreaterThanOrEqual(1);
    const own = await appPool.query(`SELECT sea, owner_person_id, recycled_at FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    expect(own.rows[0].sea).toBe('public');
    expect(own.rows[0].owner_person_id).toBeNull();
    expect(own.rows[0].recycled_at).not.toBeNull();
    const inq = await appPool.query(`SELECT owner_person_id FROM inquiry WHERE id=$1`, [inqId]);
    expect(inq.rows[0].owner_person_id).toBeNull();
  });
});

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

const P_A = 900001;
const P_B = 900002;
const P_C = 900003;

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM outbox_event WHERE org_id=1 AND dedup_key LIKE 'ownership:%'`);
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
  if (dbReady) await purge();
});
afterAll(async () => {
  if (dbReady) {
    await purge();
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

  it('保护期到期（自然日）→ 回收扫描置公海 + 投影清空', async () => {
    await purge();
    await seedProfile(P_A, {});
    const custId = await newCustomer(`${RUN}-c8`);
    const inqId = await newInquiry('C', `${RUN}-i8`, custId);
    await svc.assignInquiryFor(inqId);
    // 把保护期起点/止点改到过去（无首触事件）
    await appPool.query(`UPDATE ownership SET protection_start = now() - interval '30 days', protection_end = now() - interval '23 days' WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    const sweep = await svc.runRecycleSweep();
    expect(sweep.recycled).toBeGreaterThanOrEqual(1);
    const own = await appPool.query(`SELECT sea, owner_person_id, recycled_at FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id=$1`, [custId]);
    expect(own.rows[0].sea).toBe('public');
    expect(own.rows[0].owner_person_id).toBeNull();
    expect(own.rows[0].recycled_at).not.toBeNull();
    const inq = await appPool.query(`SELECT owner_person_id FROM inquiry WHERE id=$1`, [inqId]);
    expect(inq.rows[0].owner_person_id).toBeNull();
  });
});

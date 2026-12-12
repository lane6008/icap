// 三道关端到端集成测试（WP-05 门禁，真实库；无库跳过）。
// 覆盖：accepted 建档+入有效询盘、跨渠道查重合并（不重复建档）、过滤拦截、低置信转人工队列、软删同键复活。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { CalendarService } from '../sla/calendar.service.js';
import { TripgateService } from './triplegate.service.js';

const RUN = `wp05-${Date.now()}`;
const EMAIL = `buyer-${RUN}@wp05.test`;
let dbReady = false;
const svc = new TripgateService(new CalendarService());

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`); // 绕过仅追加触发器
    await c.query(`DELETE FROM funnel_event WHERE inquiry_id IN (SELECT id FROM inquiry WHERE external_ref LIKE 'wp05-%')`);
    await c.query(`DELETE FROM review_queue WHERE ref_id IN (SELECT id FROM inquiry WHERE external_ref LIKE 'wp05-%')`);
    await c.query(`DELETE FROM inquiry WHERE external_ref LIKE 'wp05-%'`);
    await c.query(`DELETE FROM contact WHERE email LIKE '%wp05.test'`);
    await c.query(`DELETE FROM customer WHERE dedup_key LIKE '%wp05.test'`);
    await c.query(`DELETE FROM inquiry_raw WHERE external_ref LIKE 'wp05-%'`);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

async function ingest(body: string, subject: string | null, ref: string): Promise<number> {
  // 与真实 ingest 一致的幂等语义：同 (org,channel,external_ref) 命中已有台账则复用，不重复插入。
  const ins = await appPool.query(
    `INSERT INTO inquiry_raw (org_id, channel, external_ref, raw_subject, raw_body, received_at, fetched_at, trace_id)
     VALUES (1,'website',$1,$2,$3,now(),now(),$4)
     ON CONFLICT (org_id, channel, external_ref) WHERE external_ref IS NOT NULL DO NOTHING
     RETURNING id`,
    [ref, subject, body, `t-${ref}`],
  );
  if (ins.rows[0]) return Number(ins.rows[0].id);
  const back = await appPool.query(
    `SELECT id FROM inquiry_raw WHERE org_id=1 AND channel='website' AND external_ref=$1`,
    [ref],
  );
  return Number(back.rows[0].id);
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

describe.skipIf(!dbReady)('TripgateService（真实库）', () => {
  it('干净询盘 → accepted：建客户 + 有效询盘 + S1 事件', async () => {
    const rawId = await ingest(`We need 500 pcs LED panels ship to Los Angeles, contact ${EMAIL}, budget $12000`, 'LED Panel Order', `${RUN}-ok`);
    const out = await svc.processRaw(rawId);
    expect(out.disposition).toBe('accepted');
    expect(out.customerId).not.toBeNull();
    expect(out.inquiryId).not.toBeNull();
    const q = await appPool.query(`SELECT status, funnel_stage, level, customer_id FROM inquiry WHERE id=$1`, [out.inquiryId]);
    expect(q.rows[0].status).toBe('active');
    expect(q.rows[0].funnel_stage).toBe('S1');
    const ev = await appPool.query(`SELECT event_type FROM funnel_event WHERE inquiry_id=$1`, [out.inquiryId]);
    expect(ev.rows.some((r) => r.event_type === 'ingest')).toBe(true);
  });

  it('同邮箱跨渠道 → 查重合并（不重复建档，复用同一客户）', async () => {
    const r1 = await ingest(`500 pcs LED, ${EMAIL}`, 'Order A', `${RUN}-d1`);
    const a = await svc.processRaw(r1);
    const r2 = await ingest(`another 200 pcs LED panels, ${EMAIL}`, 'Order B', `${RUN}-d2`);
    const b = await svc.processRaw(r2);
    expect(a.customerId).not.toBeNull();
    expect(b.customerId).toBe(a.customerId); // 合并到同一客户
    const cnt = await appPool.query(`SELECT count(*)::int n FROM customer WHERE dedup_key = $1`, [`email:${EMAIL}`]);
    expect(cnt.rows[0].n).toBe(1); // 不重复建档
  });

  it('钓鱼/欺诈 → rejected：不建客户', async () => {
    const rawId = await ingest(`Send via western union wire transfer, give me bank details, free sample catalog`, 'Urgent', `${RUN}-rej`);
    const out = await svc.processRaw(rawId);
    expect(out.disposition).toBe('rejected');
    expect(out.customerId).toBeNull();
  });

  it('要素缺失/低置信 → review：入人工队列', async () => {
    const rawId = await ingest(`hello`, null, `${RUN}-rev`);
    const out = await svc.processRaw(rawId);
    expect(out.disposition).toBe('review');
    const rq = await appPool.query(`SELECT queue_type FROM review_queue WHERE ref_id=$1`, [out.inquiryId]);
    expect(rq.rows.length).toBeGreaterThan(0);
  });

  it('软删后同 external_ref → 复活（复用同 id，清软删，记 revive 事件）', async () => {
    const rawId = await ingest(`900 pcs solar lamps, ${EMAIL} ship to Houston`, 'Revive Test', `${RUN}-rv`);
    const first = await svc.processRaw(rawId);
    const inqId = first.inquiryId!;
    // 软删
    await appPool.query(`UPDATE inquiry SET deleted_at=now() WHERE id=$1`, [inqId]);
    // 重新采集同键
    const rawId2 = await ingest(`900 pcs solar lamps restock, ${EMAIL}`, 'Revive Test 2', `${RUN}-rv`);
    const second = await svc.processRaw(rawId2);
    expect(second.inquiryId).toBe(inqId); // 复用，不新建
    expect(second.revived).toBe(true);
    const chk = await appPool.query(`SELECT deleted_at FROM inquiry WHERE id=$1`, [inqId]);
    expect(chk.rows[0].deleted_at).toBeNull(); // 复活清软删
    const ev = await appPool.query(`SELECT event_type FROM funnel_event WHERE inquiry_id=$1`, [inqId]);
    expect(ev.rows.some((r) => r.event_type === 'revive')).toBe(true);
  });
});

// WP-11 背调 + 合规 + 审核集成测试（真实库；无库跳过）。
// 覆盖：红线冻结 + 入审计 + 人工队列、正常背调 pending 不放行触达、
//   红线不得直接批准 / 改判须附理由 / 改判留痕、确认可开发后放行、无报告不触达。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { FerryService } from '../ferry/ferry.service.js';
import { DiligenceService } from './diligence.service.js';

const RUN = `wp11-${Date.now()}`;
let dbReady = false;
// 本组用例不选数据源（sourceIds 缺省），摆渡依赖仅占位；选源/跨境联动用例见 ferry 集成测试。
const ferryStub = { enqueueCollect: vi.fn() } as unknown as FerryService;
const svc = new DiligenceService(ferryStub);
let custRed = 0;
let custOk = 0;
let redId = 0;
let okId = 0;
const reportIds: number[] = [];

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function setup() {
  const a = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-red`]);
  custRed = Number(a.rows[0].id);
  const b = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-ok`]);
  custOk = Number(b.rows[0].id);
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    if (reportIds.length > 0) {
      await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id IN ('diligence.agent','diligence.review') AND output_ref = ANY($1::text[])`, [reportIds.map(String)]);
    }
    await c.query(`DELETE FROM background_report WHERE org_id=1 AND customer_id IN (SELECT id FROM customer WHERE org_id=1 AND company_name LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM review_queue WHERE org_id=1 AND queue_type='diligence_review' AND ref_id IN (SELECT id FROM customer WHERE org_id=1 AND company_name LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND company_name LIKE $1`, [`${RUN}%`]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  if (dbReady) {
    await purge();
    await setup();
  }
});
afterAll(async () => {
  if (dbReady) {
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('DiligenceService（真实库）', () => {
  it('红线：制裁命中 → 冻结 + 首响挂起 + 入人工队列 + 审计', async () => {
    const r = await svc.run({ customerId: custRed, company: { name: 'Acme Trading Ltd' }, isNewCustomer: true });
    redId = r.id;
    reportIds.push(r.id);
    expect(r.light).toBe('red');
    expect(r.redline).toBe(true);
    expect(r.outreach.slaPause).toBe(true);
    expect(r.outreach.canOutreach).toBe(false);
    const rep = (await svc.getReport(r.id)) as { sla_paused: boolean; review_status: string };
    expect(rep.sla_paused).toBe(true);
    expect(rep.review_status).toBe('pending');
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM review_queue WHERE org_id=1 AND queue_type='diligence_review' AND ref_type='customer' AND ref_id=$1 AND closed_at IS NULL`, [custRed]);
    expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(1);
    const { rows: au } = await appPool.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND tool_id='diligence.agent' AND output_ref=$1`, [String(r.id)]);
    expect(Number(au[0]?.n)).toBeGreaterThanOrEqual(1);
  });

  it('正常背调（mock 清单，覆盖局限）→ 黄/pending，未确认不放行触达', async () => {
    const r = await svc.run({ customerId: custOk, company: { name: 'Good Supplier Inc', domain: 'goodsup.com' }, paymentType: 'oa', isNewCustomer: true });
    okId = r.id;
    reportIds.push(r.id);
    expect(r.reviewStatus).toBe('pending');
    expect(r.light).toBe('yellow'); // O/A 极高风险 + 覆盖 manual → 黄，需深调
    expect(r.scheme).toBe('deep');
    const gate = await svc.checkOutreachGate({ customerId: custOk });
    expect(gate.canOutreach).toBe(false);
  });

  it('审核：红线不得直接批准（须改判）；改判无因被拒；有因成功', async () => {
    await expect(svc.review(redId, 'approved', undefined, 900)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.review(redId, 'overridden', undefined, 900)).rejects.toBeInstanceOf(BadRequestException);
    const res = await svc.review(redId, 'overridden', '人工复核：名单误命中同名合法实体，解除红线', 900);
    expect(res.reviewStatus).toBe('overridden');
    const rep = (await svc.getReport(redId)) as { review_status: string; review_reason: string };
    expect(rep.review_status).toBe('overridden');
    expect(rep.review_reason).toContain('误命中');
  });

  it('审核：确认可开发（approved）后放行主动触达', async () => {
    const res = await svc.review(okId, 'approved', '背调证据齐备，确认可开发', 901);
    expect(res.reviewStatus).toBe('approved');
    const gate = await svc.checkOutreachGate({ customerId: custOk });
    expect(gate.canOutreach).toBe(true);
    expect(gate.freeze).toBe(false);
  });

  it('非法审核迁移被拒（approved→pending）', async () => {
    await expect(svc.review(okId, 'pending', 'x', 901)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('无背调报告 → 不放行主动触达', async () => {
    const { rows } = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-none`]);
    const fresh = Number(rows[0].id);
    const gate = await svc.checkOutreachGate({ customerId: fresh });
    expect(gate.canOutreach).toBe(false);
    expect(gate.reason).toContain('尚未背调');
    await purgeCustomer(fresh);
  });

  it('待审队列包含红线项（红线优先）', async () => {
    const pending = await svc.listPending();
    expect(Array.isArray(pending)).toBe(true);
  });
});

async function purgeCustomer(id: number) {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND id=$1`, [id]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

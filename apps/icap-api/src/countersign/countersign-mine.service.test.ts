// M1-04 我的会签工作台（CountersignMineService）集成测试（真实库；无库跳过）。
// 覆盖：待会签聚合（报价 a- / PI p- 前缀）、已会签列表、node_key 非法/决定值非法入参、
//   非被指人被拒（硬校验复用 decideNode）、放行/否决回写主单状态。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CalendarService } from '../sla/calendar.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { QuotationService } from '../quotation/quotation.service.js';
import { PiFormService } from '../won/pi-form.service.js';
import { CountersignMineService } from './countersign-mine.service.js';

const RUN = `csmine-${Date.now()}`;
// 本套件启动时间戳：清理只删本次产生的审计留痕，不连带抹掉 demo_seed 预置行。
const RUN_START = new Date();
let dbReady = false;
let SUB = 0; // 提交人（sales_rep，非会签人）
let SGN = 0; // 会签人（本人被指节点）
let inqQ = 0; // 报价链询盘
let quotId = 0; // 待决会签的报价
let piId = 0; // PI 记录 A（直插 pending_countersign + 四方待决节点，用于否决链）
let piBId = 0; // PI 记录 B（四方全部放行链）
const piANodes: number[] = [];
const piBNodes: number[] = [];
const csNodeIds: number[] = []; // 报价会签节点
const piNodeIds: number[] = []; // PI 会签节点
const piIds: number[] = [];
const inqIds: number[] = [];
const custIds: number[] = [];
const userIds: number[] = [];

const qsvc = new QuotationService(new CalendarService(), new KnowledgeService());
const psvc = new PiFormService(new CalendarService());
const svc = new CountersignMineService(qsvc, psvc);

const FULL = {
  product_name: 'LED 灯珠', model: 'SMD-2835', hs_code: '8541.41', spec: '0.5W 6V', quantity: 10000,
  unit_price: 0.12, currency: 'USD', incoterm: 'FOB', incoterm_place: 'Shenzhen', payment_term: '30% T/T',
  lead_time: '25 天', validity_days: 30, moq: 1000, packing: '卷装', cert_requirement: '无', dest_country: 'US',
};
const COST_FULL = { purchaseTaxedPrice: 1000, rebateRate: 0.13, taxBase: 1000, freight: 120, insurance: 30, destTariff: 80, commission: 50, fxRate: 7.1 };

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function mkInquiry(tag: string): Promise<number> {
  const c = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-${tag}`]);
  const cust = Number(c.rows[0].id);
  custIds.push(cust);
  const r = await appPool.query(`INSERT INTO inquiry (org_id, customer_id, channel, elements, level) VALUES (1,$1,'email','{}','B') RETURNING id`, [cust]);
  const id = Number(r.rows[0].id);
  inqIds.push(id);
  return id;
}

async function seed() {
  const s = await appPool.query(`INSERT INTO icap_user (org_id, username, display_name, password_hash) VALUES (1,$1,$1,'x') RETURNING id`, [`${RUN}-sub`]);
  SUB = Number(s.rows[0].id);
  userIds.push(SUB);
  const g = await appPool.query(`INSERT INTO icap_user (org_id, username, display_name, password_hash) VALUES (1,$1,$1,'x') RETURNING id`, [`${RUN}-sgn`]);
  SGN = Number(g.rows[0].id);
  userIds.push(SGN);
  await appPool.query(`UPDATE icap_user SET manager_user_id=$1 WHERE org_id=1 AND id=$2`, [SGN, SUB]);
  await appPool.query(`SELECT build_user_closure(1)`);
  // 停用既存会签人（demo 的 wangwu/hushisan），把 finance 指到本套件会签账号，保证节点 assignee=SGN
  await appPool.query(`UPDATE quotation_signer SET enabled=false WHERE org_id=1 AND deleted_at IS NULL`);
  await appPool.query(`INSERT INTO quotation_signer (org_id, "function", user_id, note, enabled) VALUES (1,'finance',$1,$2,true)`, [SGN, RUN]);
  // 报价链：自决档提交 → supervisor 留痕 + finance 会签 pending（assignee=SGN）
  inqQ = await mkInquiry('q');
  const r = await qsvc.create({ inquiryId: inqQ, elements: { ...FULL }, amountUsd: 1200, discountRate: 0.05, cost: COST_FULL, actorUserId: SUB });
  quotId = r.id;
  await qsvc.submit(r.id, SUB);
  const { rows } = await appPool.query(
    `SELECT id FROM approval_node WHERE org_id=1 AND quotation_id=$1 AND node_kind='countersign' AND status='pending' ORDER BY seq, id`,
    [r.id],
  );
  csNodeIds.push(...rows.map((n) => Number(n.id)));
  // PI 链：直插 pending_countersign 的 pi_record × 2，每单按 0081 四方并行各挂 4 条待决节点（均被指 SGN），
  //   A 单验证否决→整单退回+其余节点自动取消；B 单验证四方全部放行→approved。
  const piTags = ['a', 'b'] as const;
  for (const tag of piTags) {
    const inqP = await mkInquiry(`pi-${tag}`);
    const p = await appPool.query(
      `INSERT INTO pi_record (org_id, inquiry_id, status, pi_no, buyer_name, product_name, currency, total_amount, owner_user_id)
       VALUES (1,$1,'pending_countersign',$2,'DEMO-BUYER','玻璃瓶 30ml','USD',5000,$3) RETURNING id`,
      [inqP, `PI-${RUN}-${tag}`, SUB],
    );
    const pid = Number(p.rows[0].id);
    piIds.push(pid);
    if (tag === 'a') piId = pid;
    else piBId = pid;
    let seq = 0;
    for (const fn of ['finance', 'legal', 'product', 'gm'] as const) {
      seq += 1;
      const n = await appPool.query(
        `INSERT INTO pi_countersign_node (org_id, pi_id, seq, signer_function, assignee_user_id, status, reason)
         VALUES (1,$1,$2,$3,$4,'pending',$5) RETURNING id`,
        [pid, seq, fn, SGN, `${RUN} 演示待会签`],
      );
      const nid = Number(n.rows[0].id);
      piNodeIds.push(nid);
      if (tag === 'a') piANodes.push(nid);
      else piBNodes.push(nid);
    }
  }
  if (piANodes.length !== 4 || piBNodes.length !== 4) throw new Error('PI 四方节点造数失败');
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id IN ('quotation.agent','pi.agent') AND actor_id = ANY($1::bigint[]) AND created_at >= $2`, [userIds, RUN_START]);
    await c.query(`DELETE FROM pi_countersign_node WHERE org_id=1 AND id = ANY($1::bigint[])`, [piNodeIds]);
    await c.query(`DELETE FROM pi_record WHERE org_id=1 AND id = ANY($1::bigint[])`, [piIds]);
    await c.query(`DELETE FROM quotation_signer WHERE org_id=1 AND note=$1`, [RUN]);
    await c.query(`UPDATE quotation_signer SET enabled=true WHERE org_id=1 AND deleted_at IS NULL AND COALESCE(note,'') <> $1`, [RUN]);
    await c.query(`DELETE FROM approval_node WHERE org_id=1 AND quotation_id=$1`, [quotId]);
    await c.query(`DELETE FROM quotation WHERE org_id=1 AND id=$1`, [quotId]);
    await c.query(`DELETE FROM icap_user_closure WHERE org_id=1 AND user_id = ANY($1::bigint[])`, [userIds]);
    await c.query(`DELETE FROM icap_user WHERE org_id=1 AND id = ANY($1::bigint[])`, [userIds]);
    await c.query(`DELETE FROM inquiry WHERE org_id=1 AND id = ANY($1::bigint[])`, [inqIds]);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND id = ANY($1::bigint[])`, [custIds]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  if (!dbReady) return;
  await purge();
  await seed();
});
afterAll(async () => {
  if (dbReady) {
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('CountersignMineService（真实库）', () => {
  it('待会签列表：聚合报价 a- 与 PI p- 节点，仅本人被指、can_decide=true', async () => {
    const rows = await svc.my(SGN, 'pending');
    expect(rows.length).toBeGreaterThanOrEqual(1 + piNodeIds.length);
    expect(rows.every((r) => r.node_key.startsWith('a-') || r.node_key.startsWith('p-'))).toBe(true);
    expect(rows.some((r) => r.node_key === `a-${csNodeIds[0]}` && r.source === 'quotation' && r.function_cn === '财务' && r.can_decide)).toBe(true);
    for (const id of piNodeIds) {
      const hit = rows.find((r) => r.node_key === `p-${id}`);
      expect(hit).toBeDefined();
      expect(hit?.source_cn).toBe('PI 会签');
      expect(hit?.status_cn).toBe('待会签');
    }
    // 0081 四方职能：gm 节点中文职能可展示
    const gmNode = piANodes[3];
    expect(rows.find((r) => gmNode != null && r.node_key === `p-${gmNode}`)?.function_cn).toBe('总经理');
    // 非会签人登录：看不到任何本人节点
    const none = await svc.my(SUB, 'pending');
    expect(none.filter((r) => csNodeIds.includes(r.node_id) || piNodeIds.includes(r.node_id))).toHaveLength(0);
  });

  it('入参护栏：决定值非法 400，node_key 非法 404', async () => {
    await expect(svc.decide(`a-${csNodeIds[0]}`, 'skipped' as 'approved', undefined, { userId: SGN, roles: ['signer'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.decide('x-1', 'approved', undefined, { userId: SGN, roles: ['signer'] })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('越权护栏：非被指人（且非治理层）处理被拒并留痕', async () => {
    const firstNode = piANodes[0];
    if (firstNode == null) throw new Error('PI A 单节点造数缺失');
    await expect(svc.decide(`p-${firstNode}`, 'approved', undefined, { userId: SUB, roles: ['sales_rep'] })).rejects.toBeInstanceOf(ForbiddenException);
    const { rows } = await appPool.query(`SELECT status FROM pi_countersign_node WHERE org_id=1 AND id=$1`, [firstNode]);
    expect(rows[0].status).toBe('pending');
  });

  it('报价节点放行：a- 路由 decideNode → 已会签列表出现且整单终批', async () => {
    const res = await svc.decide(`a-${csNodeIds[0]}`, 'approved', '成本与条款口径无异议', { userId: SGN, roles: ['signer'] });
    expect(res.quotationStatus).toBe('approved');
    const pend = await svc.my(SGN, 'pending');
    expect(pend.some((r) => r.node_key === `a-${csNodeIds[0]}`)).toBe(false);
    const done = await svc.my(SGN, 'decided');
    const hit = done.find((r) => r.node_key === `a-${csNodeIds[0]}`);
    expect(hit).toBeDefined();
    expect(hit?.status_cn).toBe('已放行');
    expect(hit?.can_decide).toBe(false);
    expect(hit?.decided_at).not.toBeNull();
  });

  it('PI 四方全部放行：前三条放行仍待会签，第四条放行后整单生效', async () => {
    for (const id of piBNodes.slice(0, 3)) {
      const res = await svc.decide(`p-${id}`, 'approved', undefined, { userId: SGN, roles: ['signer'] });
      expect(res.piStatus).toBe('pending_countersign');
    }
    const lastId = piBNodes[3];
    if (lastId == null) throw new Error('PI B 单节点造数缺失');
    const last = await svc.decide(`p-${lastId}`, 'approved', undefined, { userId: SGN, roles: ['signer'] });
    expect(last.piStatus).toBe('approved');
    const { rows: bRow } = await appPool.query(`SELECT status FROM pi_record WHERE org_id=1 AND id=$1`, [piBId]);
    expect(bRow[0]?.status).toBe('approved');
  });

  it('PI 节点否决：p- 路由 PI decideNode，必填理由，整单 rejected 且其余待决节点自动取消', async () => {
    const firstNode = piANodes[0];
    if (firstNode == null) throw new Error('PI A 单节点造数缺失');
    await expect(svc.decide(`p-${firstNode}`, 'rejected', undefined, { userId: SGN, roles: ['signer'] })).rejects.toBeInstanceOf(BadRequestException);
    const res = await svc.decide(`p-${firstNode}`, 'rejected', '条款与交期冲突', { userId: SGN, roles: ['signer'] });
    expect(res.piStatus).toBe('rejected');
    const { rows } = await appPool.query(`SELECT status, reject_reason FROM pi_record WHERE org_id=1 AND id=$1`, [piId]);
    expect(rows[0].status).toBe('rejected');
    const { rows: sib } = await appPool.query(`SELECT status FROM pi_countersign_node WHERE org_id=1 AND pi_id=$1 AND id <> $2`, [piId, firstNode]);
    expect(sib).toHaveLength(3);
    expect(sib.every((s) => s.status === 'cancelled')).toBe(true);
  });
});

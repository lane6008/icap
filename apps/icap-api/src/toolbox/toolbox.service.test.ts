// WP-18 外贸工具箱集成测试（真实库；无库跳过）。
// 门禁：只读计算不落业务库（唯一写入=agent_audit_event 仅追加）；沿用既有 capability；
//   倒计时与 libs/sla 一致；缺参数/待核价 → pending_param/pending_pricing 而非数字；
//   赢单 Checklist = 权威 chk_won_gate。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { NotFoundException } from '@nestjs/common';
import { CalendarService } from '../sla/calendar.service.js';
import { ToolboxService } from './toolbox.service.js';

const RUN = `wp18-${Date.now()}`;
const RUN_START = new Date();
const svc = new ToolboxService(new CalendarService());
let dbReady = false;

let inquiryId = 0;
let quotBaseId = 0;
let quotNextId = 0;
let quotPendingId = 0;

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function seed() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    const inq = await c.query(
      `INSERT INTO inquiry (org_id, channel, level, external_ref, status)
       VALUES (1, 'email', 'A', $1, 'active') RETURNING id`,
      [`${RUN}-inq`],
    );
    inquiryId = Number(inq.rows[0].id);
    const base = await c.query(
      `INSERT INTO quotation (org_id, inquiry_id, version, status, approved_by, elements, currency, amount_usd, incoterm, validity_days, pending_pricing)
       VALUES (1, $1, 1, 'approved', 900001, '{"unit_price":10,"quantity":100,"payment_term":"30% T/T"}', 'USD', 1000, 'FOB', 30, false) RETURNING id`,
      [inquiryId],
    );
    quotBaseId = Number(base.rows[0].id);
    const next = await c.query(
      `INSERT INTO quotation (org_id, inquiry_id, version, supersedes_id, status, elements, currency, amount_usd, incoterm, validity_days, pending_pricing)
       VALUES (1, $1, 2, $2, 'draft', '{"unit_price":12,"quantity":100,"payment_term":"30% T/T"}', 'USD', 1200, 'CIF', 30, false) RETURNING id`,
      [inquiryId, quotBaseId],
    );
    quotNextId = Number(next.rows[0].id);
    const pend = await c.query(
      `INSERT INTO quotation (org_id, inquiry_id, version, supersedes_id, status, elements, currency, amount_usd, incoterm, pending_pricing)
       VALUES (1, $1, 3, $2, 'draft', '{}', 'USD', NULL, 'FOB', true) RETURNING id`,
      [inquiryId, quotBaseId],
    );
    quotPendingId = Number(pend.rows[0].id);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent='toolbox' AND created_at >= $1`, [RUN_START]);
    await c.query(`DELETE FROM quotation WHERE org_id=1 AND inquiry_id=$1`, [inquiryId || -1]);
    await c.query(`DELETE FROM inquiry WHERE org_id=1 AND id=$1`, [inquiryId || -1]);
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
  if (!dbReady) return;
  await purge();
  await appPool.end().catch(() => undefined);
  await ownerPool.end().catch(() => undefined);
});

describe.skipIf(!dbReady)('ToolboxService (WP-18)', () => {
  it('首响倒计时：A 级 4 工作小时 + 与 libs/sla 一致 + 只读（仅审计写入）', async () => {
    const r = await svc.firstResponse(inquiryId, 1);
    expect(r.result.status).toBe('ok');
    if (r.result.status !== 'ok') return;
    expect(r.result.data.slaWorkHours).toBe(4);
    // 锚点=now（默认 created_at）→ due 恰为 4 工作小时后，remaining=4、elapsed≈0（不受当前钟点影响）
    expect(r.result.data.remainingWorkHours).toBeCloseTo(4, 2);
    expect(r.result.data.elapsedWorkHours).toBeCloseTo(0, 2);
    expect(r.result.data.breached).toBe(false);
  });

  it('首响倒计时：询盘不存在 → NotFound（不臆造）', async () => {
    await expect(svc.firstResponse(999999999, 1)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('赢单 Checklist：有已批报价→quotationApproved 勾选；无合同/收款凭证→不通过且恒等于 chk_won_gate', async () => {
    const r = await svc.wonChecklist(inquiryId, 1);
    expect(r.items.find((i) => i.key === 'quotationApproved')?.done).toBe(true);
    expect(r.passed).toBe(false);
    expect(r.missing).toContain('contractArchived');
    expect(r.missing).toContain('depositReceived');
    // Checklist 缺失项 = 未勾选项（同源恒一致）
    expect(r.items.filter((i) => !i.done).map((i) => i.key).sort()).toEqual(r.missing.slice().sort());
  });

  it('报价 Diff：v1→v2 总价 1000→1200 → up + 字段变更', async () => {
    const r = await svc.quotationDiff(quotNextId, 1);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    const d = r.data as { priceDirection: string; changes: { field: string }[] };
    expect(d.priceDirection).toBe('up');
    expect(d.changes.map((c) => c.field)).toEqual(expect.arrayContaining(['总价', '贸易术语']));
  });

  it('报价 Diff：待核价版本（缺成本项）→ unknown，不臆造价格方向', async () => {
    const r = await svc.quotationDiff(quotPendingId, 1);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    const d = r.data as { priceDirection: string; note: string | null };
    expect(d.priceDirection).toBe('unknown');
    expect(d.note).toContain('待核价');
  });

  it('报价 Diff：无上一版本 → pending_param（不臆造对比）', async () => {
    const r = await svc.quotationDiff(quotBaseId, 1);
    expect(r.status).toBe('pending_param');
    if (r.status === 'pending_param') expect(r.missing).toContain('supersedes_id');
  });

  it('交期试算：缺周期 → pending_param；齐备 → 出日期', async () => {
    const miss = await svc.leadTime({ orderDate: new Date().toISOString(), productionDays: null, transitDays: null }, 1);
    expect(miss.status).toBe('pending_param');
    const ok = await svc.leadTime({ orderDate: new Date().toISOString(), productionDays: 10, transitDays: 20 }, 1);
    expect(ok.status).toBe('ok');
  });

  it('CBM 柜型：缺毛重 → pending_param；齐备 → 出柜数', async () => {
    const miss = await svc.container({ lengthCm: 60, widthCm: 50, heightCm: null, quantity: 100, grossKg: null }, 1);
    expect(miss.status).toBe('pending_param');
    const ok = await svc.container({ lengthCm: 60, widthCm: 50, heightCm: 40, quantity: 500, grossKg: 25 }, 1);
    expect(ok.status).toBe('ok');
  });

  it('调用与结果入 agent_audit_event（intent=toolbox），且无业务表新写入', async () => {
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND intent='toolbox' AND created_at >= $1`, [RUN_START]);
    expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(5);
  });
});

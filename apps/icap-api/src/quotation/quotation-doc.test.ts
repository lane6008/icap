// M3-05 专业外贸报价单服务集成测试（真实库；无库跳过）。
// 覆盖：单据初值合并（买卖抬头/联系人不虚构、单价不取目标价）、保存同步 15 要素与 doc_profile、
//   未保存表单实时渲染（DRAFT 状态以库内为准不可伪造）、Word/Excel 导出、缺项导出拒绝、作废禁导、
//   版本链继承单据资料，以及 allow/deny 审计真实落库且 payload 完整。
import { afterAll, describe, expect, it, vi } from 'vitest';

// 直接以 vitest 运行时加载仓库根 .env（ownerPool 在模块初始化时读取 PGSQL_PASSWORD）。
vi.hoisted(async () => {
  if (process.env.PGSQL_PASSWORD) return;
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  try {
    const raw = readFileSync(resolve(process.cwd(), '../../.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!m) continue;
      let val = m[2]!.trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      if (process.env[m[1]!] === undefined) process.env[m[1]!] = val;
    }
  } catch {
    // 无 .env 时按既有 dbReady 逻辑跳过或交由外部注入
  }
});
import { BadRequestException, ConflictException } from '@nestjs/common';
import { appPool, ownerPool } from '@icap/db';
import { CalendarService } from '../sla/calendar.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { QuotationService } from './quotation.service.js';

const RUN = `qdoc-${Date.now()}`;
const RUN_START = new Date();
let dbReady = false;
try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

const svc = new QuotationService(new CalendarService(), new KnowledgeService());
const custIds: number[] = [];
const inqIds: number[] = [];
const quotIds: number[] = [];
const userIds: number[] = [];

const EL = {
  product_name: '玻璃香水瓶', model: 'PB-100', hs_code: '701090', spec: '100ml 透明玻璃', quantity: 5000,
  unit_price: 1.85, currency: 'USD', incoterm: 'FOB', incoterm_place: 'Ningbo', payment_term: '30% T/T deposit, 70% against B/L',
  lead_time: '25 days after deposit', validity_days: 30, moq: 1000, packing: 'Export carton + pallet', cert_requirement: 'CE, RoHS',
};

async function mkFixture(targetPrice = 0.5): Promise<{ inqId: number; uid: number }> {
  const u = await appPool.query(`INSERT INTO icap_user (org_id, username, display_name, email, phone, password_hash) VALUES (1,$1,$2,$3,$4,'x') RETURNING id`, [
    `${RUN}-u${userIds.length}`, `${RUN}-业务员`, `${RUN}@example.com`, '+86-574-88000000',
  ]);
  const uid = Number(u.rows[0].id);
  userIds.push(uid);
  const c = await appPool.query(
    `INSERT INTO customer (org_id, company_name, country, city, address, payment_terms) VALUES (1,$1,'US','Los Angeles','1200 Harbor Ave','tt') RETURNING id`,
    [`${RUN}-Pacific Home`],
  );
  const cid = Number(c.rows[0].id);
  custIds.push(cid);
  await appPool.query(`INSERT INTO contact (org_id, customer_id, name, email, phone) VALUES (1,$1,'Mike Lee',$2,'+1-310-555-0100')`, [cid, `${RUN}-mike@example.com`]);
  const i = await appPool.query(
    `INSERT INTO inquiry (org_id, customer_id, channel, elements, level, external_ref) VALUES (1,$1,'email',$2::jsonb,'B',$3) RETURNING id`,
    [cid, JSON.stringify({ product: '玻璃香水瓶', qty: 5000, target_price_usd: targetPrice }), `${RUN}-EXT-${inqIds.length}`],
  );
  const inqId = Number(i.rows[0].id);
  inqIds.push(inqId);
  return { inqId, uid };
}

function sheetText(sheet: unknown): string {
  const s = sheet as { blocks?: { kind: string; text?: string; rows?: { cells: { text: string }[] }[] }[] };
  return (s.blocks ?? []).map((b) => (b.kind === 'para' ? b.text ?? '' : (b.rows ?? []).flatMap((r) => r.cells.map((c) => c.text)).join(' '))).join('\n');
}

afterAll(async () => {
  if (!dbReady) return;
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(
      `DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id='quotation.agent' AND created_at >= $1 AND output_ref = ANY($2::text[])`,
      [RUN_START, quotIds.map(String)],
    );
    await c.query(`DELETE FROM approval_node WHERE org_id=1 AND quotation_id = ANY($1::bigint[])`, [quotIds]);
    await c.query(`DELETE FROM quotation WHERE org_id=1 AND id = ANY($1::bigint[])`, [quotIds]);
    await c.query(`DELETE FROM inquiry WHERE org_id=1 AND id = ANY($1::bigint[])`, [inqIds]);
    await c.query(`DELETE FROM contact WHERE org_id=1 AND customer_id = ANY($1::bigint[])`, [custIds]);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND id = ANY($1::bigint[])`, [custIds]);
    await c.query(`DELETE FROM icap_user WHERE org_id=1 AND id = ANY($1::bigint[])`, [userIds]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
});

describe('M3-05 专业报价单生成/保存/导出', () => {
  it.skipIf(!dbReady)('初值合并客户与联系人与单据编号，单价绝不预填客户目标价；保存同步 15 要素并可导出 docx/xlsx', async () => {
    const { inqId, uid } = await mkFixture(0.5);
    const created = await svc.create({ inquiryId: inqId, elements: EL, currency: 'USD', actorUserId: uid });
    const qid = created.id;
    quotIds.push(qid);

    const p1 = await svc.docPreview({ quotationId: qid }, uid);
    const f1 = p1.fields as Record<string, unknown>;
    expect(p1.editable).toBe(true);
    expect(p1.status).toBe('draft');
    expect(String(f1.quoteNo)).toMatch(/^QUO-/);
    expect(f1.quoteDate).toBeTruthy();
    expect(f1.buyerName).toContain('Pacific Home');
    expect(f1.buyerContact).toBe('Mike Lee');
    expect(f1.buyerEmail).toContain('mike@example.com');
    expect(f1.inquiryRef).toBe(`${RUN}-EXT-0`);
    expect((f1.items as { unitPrice: number }[])[0]?.unitPrice).toBe(1.85);
    expect(sheetText(p1.sheet)).toContain('DRAFT — FOR REVIEW ONLY');

    const saved = await svc.saveDoc(
      qid,
      {
        sellerName: 'Ningbo Example Glass Co., Ltd.',
        sellerAddress: 'No.88 Beilun Road, Ningbo, China',
        bankName: 'Bank of China, Ningbo Branch',
        bankAccount: '1234567890',
        bankSwift: 'BKCHCNBJ300A',
        portLoading: 'Ningbo Port',
        items: [
          { productName: '玻璃香水瓶', model: 'PB-100', hsCode: '701090', spec: '100ml', quantity: 5000, unit: 'pcs', unitPrice: 1.85 },
          { productName: '玻璃香水瓶', model: 'PB-50', hsCode: '701090', spec: '50ml', quantity: 2000, unit: 'pcs', unitPrice: 1.4 },
        ],
      },
      uid,
      false,
    );
    expect(saved.status).toBe('draft');
    const { rows: dbRows } = await appPool.query(`SELECT elements, doc_profile, quote_no, amount_usd FROM quotation WHERE id=$1`, [qid]);
    const elDb = dbRows[0].elements as Record<string, unknown>;
    expect(Number(elDb.quantity)).toBe(7000);
    expect(Number(elDb.unit_price)).toBe(1.85);
    expect(elDb.payment_term).toBe(EL.payment_term);
    expect((dbRows[0].doc_profile as { items: unknown[] }).items.length).toBe(2);
    expect(Number(dbRows[0].amount_usd)).toBe(12050);

    // 渲染接口不信任前端传 status='approved'：库内为 draft，纸面仍带 DRAFT
    const rDraft = await svc.renderDoc({ quotationId: qid, status: 'approved', ...(saved.fields as Record<string, unknown>) }, uid);
    expect(sheetText(rDraft.sheet)).toContain('DRAFT — FOR REVIEW ONLY');

    const dDoc = await svc.exportDoc(qid, { format: 'docx' }, { userId: uid });
    expect(String(dDoc.filename)).toMatch(/\.docx$/);
    expect(String(dDoc.filename)).toContain('_DRAFT');
    const bytes = Buffer.from(String(dDoc.dataBase64), 'base64');
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes.length).toBeGreaterThan(2000);

    const dXls = await svc.exportDoc(qid, { format: 'xlsx' }, { userId: uid });
    expect(String(dXls.filename)).toMatch(/\.xlsx$/);

    // 缺项（单价改 0）导出被拒并写 deny 审计
    await expect(svc.exportDoc(qid, { format: 'docx', items: [{ productName: '瓶', quantity: 10, unitPrice: 0 }] }, { userId: uid })).rejects.toBeInstanceOf(BadRequestException);

    const aRows = await appPool.query(`SELECT intent, authz, payload FROM agent_audit_event WHERE org_id=1 AND tool_id='quotation.agent' AND output_ref=$1`, [String(qid)]);
    const allowSave = aRows.rows.find((r) => r.intent === 'quotation_doc_save' && r.authz === 'allow');
    expect(allowSave).toBeTruthy();
    expect(allowSave.payload.quoteNo).toBe(dbRows[0].quote_no);
    expect(aRows.rows.some((r) => r.intent === 'quotation_doc_export' && r.authz === 'allow')).toBe(true);
    expect(aRows.rows.some((r) => r.intent === 'quotation_doc_export' && r.authz === 'deny')).toBe(true);
  });

  it.skipIf(!dbReady)('已批准单锁定编辑、版本链继承报价单号与单据资料、作废单禁止导出并写 deny 审计', async () => {
    const { inqId, uid } = await mkFixture(0.8);
    const created = await svc.create({ inquiryId: inqId, elements: EL, currency: 'USD', actorUserId: uid });
    const q1 = created.id;
    quotIds.push(q1);
    const saved = await svc.saveDoc(q1, { sellerName: 'Ningbo Example Glass Co., Ltd.', sellerContact: '张三', remark: 'Original spare parts quote' }, uid, false);
    expect(saved.status).toBe('draft');
    const savedNo = (saved.fields as Record<string, unknown>).quoteNo;

    await appPool.query(`UPDATE quotation SET status='approved', sendable=true, approved_by=$2, approved_at=now() WHERE id=$1`, [q1, uid]);
    await expect(svc.saveDoc(q1, { remark: 'hack' }, uid, false)).rejects.toBeInstanceOf(ConflictException);

    // 审批中的导出只认库内已存内容，忽略外部篡改字段
    const expLocked = await svc.exportDoc(q1, { format: 'docx', sellerName: 'HACKER CORP' }, { userId: uid });
    expect(String(expLocked.message)).toContain('已批准');

    const rev = await svc.revise(q1, {}, uid);
    quotIds.push(rev.id);
    expect(rev.version).toBe(2);
    const pRev = await svc.docPreview({ quotationId: rev.id }, uid);
    expect(pRev.editable).toBe(true);
    expect((pRev.fields as Record<string, unknown>).quoteNo).toBe(savedNo);
    expect((pRev.fields as Record<string, unknown>).sellerContact).toBe('张三');
    expect((pRev.fields as Record<string, unknown>).remark).toBe('Original spare parts quote');

    await svc.cancel(rev.id, '客户取消需求', uid);
    await expect(svc.exportDoc(rev.id, { format: 'xlsx' }, { userId: uid })).rejects.toBeInstanceOf(BadRequestException);
    const denyVoid = await appPool.query(`SELECT payload FROM agent_audit_event WHERE org_id=1 AND tool_id='quotation.agent' AND intent='quotation_doc_export' AND authz='deny' AND output_ref=$1`, [String(rev.id)]);
    expect(denyVoid.rows.length).toBeGreaterThan(0);
  });
});

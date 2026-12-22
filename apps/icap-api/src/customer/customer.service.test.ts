// 客户主数据画像字段与入册闸门集成测试（M5-03 / 迁移 0067、0068，真实库；无库跳过）。
// 覆盖：新增带画像（生命周期默认 lead / 人工显式选择被尊重）、枚举越界当场 400、
//       修改只覆盖提交的列（留空=不改）并写画像维护人、列表按贸易角色与生命周期筛选、
//       入册闸门（人工新增/批量导入落库即入册，三道关锚点行默认不列、靠 admitted=pending/all 查看）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { CustomerService } from './customer.service.js';

const RUN = `cust-profile-${Date.now()}`;
const svc = new CustomerService();
let dbReady = false;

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
    await c.query(`DELETE FROM contact WHERE customer_id IN (SELECT id FROM customer WHERE org_id=1 AND company_name LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id IN (SELECT id FROM customer WHERE org_id=1 AND company_name LIKE $1)`, [`${RUN}%`]);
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

describe.skipIf(!dbReady)('CustomerService 客户画像（真实库）', () => {
  it('新增带画像：写全列族，未选生命周期时默认 lead', async () => {
    const { customerId } = await svc.createCustomer({
      companyName: `${RUN}-A`,
      country: 'DE',
      type: 'wholesale',
      industry: '展陈器材',
      employeeScale: '51-200',
      foundedYear: 1998,
      annualRevenue: '1m-10m',
      city: '汉堡',
      mainProducts: '货架、展台结构件',
      targetMarkets: 'DE, FR, NL',
      socialLinks: '{"linkedin":"https://www.linkedin.com/company/x"}',
      purchaseCycle: 'quarterly',
      paymentTerms: 'lc',
      incotermPref: 'cif',
      tags: ['重点', '欧洲'],
      remark: '自检：新增即带画像',
      sourceChannel: 'manual',
    });
    const { rows } = await appPool.query(
      `SELECT type, industry, employee_scale, founded_year, annual_revenue, city, main_products,
              target_markets, social_links, purchase_cycle, payment_terms, incoterm_pref,
              lifecycle_stage, tags, remark, profile_filled_at
         FROM customer WHERE id=$1`,
      [customerId],
    );
    expect(rows.length).toBe(1);
    expect(rows[0].type).toBe('wholesale');
    expect(rows[0].employee_scale).toBe('51-200');
    expect(Number(rows[0].founded_year)).toBe(1998);
    expect(rows[0].annual_revenue).toBe('1m-10m');
    // 逗号分隔字符串 → 归一为数组（页面 multiselect 与后端同一口径）
    expect(rows[0].target_markets).toEqual(['DE', 'FR', 'NL']);
    expect(rows[0].social_links).toEqual({ linkedin: 'https://www.linkedin.com/company/x' });
    expect(rows[0].tags).toEqual(['重点', '欧洲']);
    expect(rows[0].lifecycle_stage).toBe('lead'); // 未显式选择 → 系统给线索态
    expect(rows[0].profile_filled_at).not.toBeNull();
  });

  it('画像枚举越界 → 400（不把脏码写库再由页面直推英文）', async () => {
    const { customerId } = await svc.createCustomer({ companyName: `${RUN}-B` });
    await expect(svc.createCustomer({ companyName: `${RUN}-C`, paymentTerms: 'western union' })).rejects.toThrow(/非法付款方式/);
    await expect(svc.updateCustomer(customerId, { lifecycleStage: 'golden' })).rejects.toThrow(/非法客户生命周期/);
    await expect(svc.updateCustomer(customerId, { foundedYear: 1200 })).rejects.toThrow(/成立年份需在 1900-2100 之间/);
    const { rows } = await appPool.query(`SELECT lifecycle_stage, founded_year FROM customer WHERE id=$1`, [customerId]);
    expect(rows[0].lifecycle_stage).toBe('lead'); // 越界请求整体被拒，原值未被改写
    expect(rows[0].founded_year).toBeNull();
  });

  it('修改只覆盖提交的列：留空不改写，并记画像维护人', async () => {
    const { customerId } = await svc.createCustomer({
      companyName: `${RUN}-D`,
      industry: '商超终端',
      paymentTerms: 'tt',
      tags: ['老客户'],
    });
    await svc.updateCustomer(customerId, { paymentTerms: 'oa', remark: '自检：账期待评审' }, 1);
    const { rows } = await appPool.query(
      `SELECT industry, payment_terms, remark, tags, lifecycle_stage, profile_updated_by FROM customer WHERE id=$1`,
      [customerId],
    );
    expect(rows[0].payment_terms).toBe('oa');
    expect(rows[0].remark).toBe('自检：账期待评审');
    expect(rows[0].industry).toBe('商超终端'); // 未提交的列保持原值
    expect(rows[0].tags).toEqual(['老客户']);
    expect(Number(rows[0].profile_updated_by)).toBe(1);
    // 空提交不动行（避免无意义刷 updated_at）
    const before = await appPool.query(`SELECT updated_at FROM customer WHERE id=$1`, [customerId]);
    await svc.updateCustomer(customerId, {}, 1);
    const after = await appPool.query(`SELECT updated_at FROM customer WHERE id=$1`, [customerId]);
    expect(String(after.rows[0].updated_at)).toBe(String(before.rows[0].updated_at));
  });

  it('列表按贸易角色 / 生命周期筛选（越界值忽略，不拼进 SQL）', async () => {
    const { customerId } = await svc.createCustomer({ companyName: `${RUN}-E`, type: 'contractor', lifecycleStage: 'sampled' });
    const hit = (await svc.listCustomers({ tradeRole: 'contractor', lifecycle: 'sampled', limit: 200 })) as { id: number; type: string; lifecycle_stage: string }[];
    expect(hit.some((r) => Number(r.id) === customerId)).toBe(true);
    const miss = (await svc.listCustomers({ tradeRole: 'contractor', lifecycle: 'lost', limit: 200 })) as { id: number }[];
    expect(miss.some((r) => Number(r.id) === customerId)).toBe(false);
    // 非法枚举被忽略（等同于不加该条件），不会 500
    const ignored = (await svc.listCustomers({ tradeRole: 'not-a-role', lifecycle: 'not-a-stage', limit: 200 })) as unknown[];
    expect(Array.isArray(ignored)).toBe(true);
  });

  // 入册闸门（迁移 0068）：M5-03 台账默认只列已入册客户，人工录入落库即入册
  it('入册闸门：人工新增落库即入册（manual），未入册锚点行默认不列', async () => {
    const { customerId } = await svc.createCustomer({ companyName: `${RUN}-F`, country: 'NL' }, 7);
    const ad = await appPool.query(
      `SELECT admitted_at IS NOT NULL AS admitted, admitted_by::int AS admitted_by, admitted_source
         FROM customer WHERE id=$1`,
      [customerId],
    );
    expect(ad.rows[0].admitted).toBe(true);
    expect(ad.rows[0].admitted_by).toBe(7);
    expect(ad.rows[0].admitted_source).toBe('manual'); // 单条新增走 manual，与导入（import）/背调通过（diligence）区分

    // 模拟三道关建档产物：只建行不写 admitted_at（ensureCustomer 同口径）
    const anchor = await appPool.query(
      `INSERT INTO customer (org_id, company_name, country, lifecycle_stage) VALUES (1,$1,'DE','lead') RETURNING id`,
      [`${RUN}-G`],
    );
    const anchorId = Number(anchor.rows[0].id);
    const byId = (rows: { id: unknown }[], id: number): boolean => rows.some((r) => Number(r.id) === id);
    const def = (await svc.listCustomers({ q: RUN, limit: 200 })) as { id: number }[];
    expect(byId(def, customerId)).toBe(true); // 已入册可见
    expect(byId(def, anchorId)).toBe(false); // 待背调确认的线索默认不列
    const pending = (await svc.listCustomers({ q: RUN, admitted: 'pending', limit: 200 })) as { id: number }[];
    expect(byId(pending, anchorId)).toBe(true);
    expect(byId(pending, customerId)).toBe(false);
    const all = (await svc.listCustomers({ q: RUN, admitted: 'all', limit: 200 })) as { id: number }[];
    expect(byId(all, anchorId)).toBe(true);
    expect(byId(all, customerId)).toBe(true);
  });

  // 导入也是人工主数据录入：落库即入册，不等背调
  it('批量导入落库即入册（import）', async () => {
    const report = await svc.importCustomers(
      [{ companyName: `${RUN}-H`, email: `h-${RUN}@cust.test`, country: 'DE' }],
      'manual',
      8,
    );
    expect(report.created).toBe(1);
    const { rows } = await appPool.query(
      `SELECT admitted_by::int AS admitted_by, admitted_source FROM customer WHERE company_name=$1`,
      [`${RUN}-H`],
    );
    expect(rows.length).toBe(1);
    expect(rows[0].admitted_source).toBe('import');
    expect(rows[0].admitted_by).toBe(8);
  });
});

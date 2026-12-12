// WP-12A 知识库集成测试（真实库；无库跳过）。
// 覆盖：新建未验证、验证工作流（提交/授权验证/驳回须理由）、承诺检索仅已验证、
//   过期不可引用、版本链修订不覆盖、引用溯源、DB CHECK 无验证人不得 verified。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { KnowledgeService } from './knowledge.service.js';

const TOKEN = `zzkb${Date.now()}`; // 唯一可全文命中词
let dbReady = false;
const svc = new KnowledgeService();
const entryIds: number[] = [];
let productId = 0;
let rvId = 0;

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
    if (entryIds.length > 0) {
      await c.query(`DELETE FROM knowledge_reference WHERE entry_id = ANY($1::bigint[])`, [entryIds]);
      await c.query(`DELETE FROM knowledge_verification WHERE entry_id = ANY($1::bigint[])`, [entryIds]);
      await c.query(`DELETE FROM knowledge_entry WHERE id = ANY($1::bigint[])`, [entryIds]);
    }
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

describe.skipIf(!dbReady)('KnowledgeService（真实库）', () => {
  it('新建条目默认未验证', async () => {
    const r = await svc.create({ type: 'product', title: `${TOKEN} LED 灯珠 HS9405`, content: `${TOKEN} 铝基板 120lm/W`, validUntil: '2099-01-01T00:00:00Z' });
    productId = r.id;
    entryIds.push(r.id);
    expect(r.evidenceTier).toBe('unverified');
  });

  it('DB CHECK：无验证人不得 verified（硬门控）', async () => {
    await expect(appPool.query(`UPDATE knowledge_entry SET evidence_tier='verified' WHERE org_id=1 AND id=$1`, [productId])).rejects.toThrow();
  });

  it('验证工作流：未验证不可直接批准（状态机）；提交→待验证→未授权拒绝/驳回无因拒绝→已验证', async () => {
    // 未验证 → approve 为非法迁移（先于授权检查）
    await expect(svc.verify(productId, 'approve', undefined, 700, ['marketing_manager'])).rejects.toBeInstanceOf(ConflictException);
    const sub = await svc.verify(productId, 'submit', undefined, 700, ['marketing_manager']);
    expect(sub.evidenceTier).toBe('pending');
    // 待验证下：越权验证人拒绝、驳回无因拒绝
    await expect(svc.verify(productId, 'approve', undefined, 700, ['sales_rep'])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.verify(productId, 'reject', undefined, 700, ['marketing_manager'])).rejects.toBeInstanceOf(BadRequestException);
    const ap = await svc.verify(productId, 'approve', '已核验规格书', 701, ['marketing_manager']);
    expect(ap.evidenceTier).toBe('verified');
    const rep = (await svc.get(productId)) as { verified_by: number | null; evidence_tier: string };
    expect(Number(rep.verified_by)).toBe(701);
  });

  it('承诺检索仅命中已验证且未过期（绕过=0）', async () => {
    // 建一条未验证同词条目，承诺检索不应返回它
    const u = await svc.create({ type: 'cert', title: `${TOKEN} CE 认证`, content: `${TOKEN} 待验证` });
    entryIds.push(u.id);
    const res = await svc.search(TOKEN, { commitment: true, type: 'product' });
    expect(res.outcome).toBe('usable');
    expect(res.results.every((x) => x.evidenceTier === 'verified')).toBe(true);
    expect(res.results.some((x) => x.id === productId)).toBe(true);
    expect(res.results.some((x) => x.id === u.id)).toBe(false);
  });

  it('非承诺检索可见待验证，但不用于承诺', async () => {
    const res = await svc.search(TOKEN, { commitment: false });
    const ids = res.results.map((x) => x.id);
    expect(ids).toContain(productId);
  });

  it('过期条目：承诺检索排除（过期引用=0）', async () => {
    await appPool.query(`UPDATE knowledge_entry SET valid_until = now() - interval '1 day' WHERE org_id=1 AND id=$1`, [productId]);
    const res = await svc.search(TOKEN, { commitment: true, type: 'product' });
    expect(res.results.some((x) => x.id === productId)).toBe(false);
    // 还原有效期供后续用例
    await appPool.query(`UPDATE knowledge_entry SET valid_until = '2099-01-01T00:00:00Z' WHERE org_id=1 AND id=$1`, [productId]);
  });

  it('版本链修订不覆盖：旧版 archived、新版 pending、承诺检索不返回新版', async () => {
    const rv = await svc.revise(productId, { content: `${TOKEN} 铝基板 130lm/W（改版）` }, 702);
    rvId = rv.id;
    entryIds.push(rv.id);
    expect(rv.version).toBe(2);
    const old = (await svc.get(productId)) as { status: string };
    expect(old.status).toBe('archived');
    const res = await svc.search(TOKEN, { commitment: true, type: 'product' });
    expect(res.results.some((x) => x.id === rv.id)).toBe(false); // pending 新版不可承诺
    // 命中不足 → 承诺降级 handoff
    expect(res.outcome).toBe('handoff');
  });

  it('引用溯源：验证新版后承诺检索命中并落 knowledge_reference', async () => {
    // rvId 为 pending 新版，直接验证通过（旧版已 archived，不回归）
    const ap = await svc.verify(rvId, 'approve', '复核通过', 703, ['marketing_manager']);
    expect(ap.evidenceTier).toBe('verified');
    const res = await svc.search(TOKEN, { commitment: true, type: 'product' });
    expect(res.results.some((x) => x.id === rvId)).toBe(true);
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM knowledge_reference WHERE org_id=1 AND request_id=$1 AND commitment=true`, [res.requestId]);
    expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(1);
  });
});

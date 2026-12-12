// 采集入库服务测试（WP-04 门禁）：幂等/仅追加/手动多条目（真实库，无库跳过）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { IngestService } from './ingest.service.js';

const RUN = `wp04-${Date.now()}`;
let dbReady = false;
const svc = new IngestService();

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function countRaw(ref: string): Promise<number> {
  const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM inquiry_raw WHERE external_ref = $1`, [ref]);
  return rows[0].n as number;
}

beforeAll(async () => {
  if (dbReady) svc.onModuleInit();
});

afterAll(async () => {
  if (dbReady) {
    const c = await ownerPool.connect();
    try {
      // 仅追加表：清理须临时禁用触发器（best-effort，属主会话）
      await c.query(`SET session_replication_role = replica`);
      await c.query(`DELETE FROM inquiry_raw WHERE external_ref LIKE 'wp04-%'`);
      await c.query(`RESET session_replication_role`);
    } finally {
      c.release();
    }
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('IngestService（真实库）', () => {
  it('官网 Webhook → 入库一条 inquiry_raw', async () => {
    const r = await svc.ingestFromAdapter('website', { formId: `${RUN}-web1`, body: 'need 500 pcs', submittedAt: '2026-01-05T09:00:00Z' });
    expect(r.dedup).toBe(false);
    expect(r.rawId).not.toBeNull();
    expect(await countRaw(`${RUN}-web1`)).toBe(1);
  });

  it('异常重试幂等：同 external_ref 二次入库不新增', async () => {
    const ref = `${RUN}-idem`;
    const first = await svc.ingestRaw({ channel: 'email', externalRef: ref, rawBody: 'A' });
    const second = await svc.ingestRaw({ channel: 'email', externalRef: ref, rawBody: 'A(重试)' });
    expect(first.dedup).toBe(false);
    expect(second.dedup).toBe(true);
    expect(second.rawId).toBe(first.rawId); // 命中既有，不新建
    expect(await countRaw(ref)).toBe(1); // 不重复入库
  });

  it('手动新增无 external_ref → 允许多条（不参与幂等）', async () => {
    const a = await svc.ingestRaw({ channel: 'manual', rawBody: 'M1' });
    const b = await svc.ingestRaw({ channel: 'manual', rawBody: 'M2' });
    expect(a.dedup).toBe(false);
    expect(b.dedup).toBe(false);
    expect(a.rawId).not.toBe(b.rawId);
  });

  it('台账只读：icap_app 对 inquiry_raw 无 UPDATE 权限（拒绝修改）', async () => {
    const anyRow = await appPool.query(`SELECT id FROM inquiry_raw LIMIT 1`);
    if (anyRow.rows.length === 0) return; // 无数据则跳过断言
    await expect(appPool.query(`UPDATE inquiry_raw SET raw_body='x' WHERE id=$1`, [anyRow.rows[0].id])).rejects.toThrow();
  });

  it('未知渠道拒绝入库', async () => {
    await expect(svc.ingestRaw({ channel: 'nonexistent' as never, rawBody: 'x' })).rejects.toThrow();
  });

  // 回归：登记接口是 upsert，若归一后的 apiKey:null 参与合并，重复登记一次就会把已录密钥抹掉。
  it('Gemini 登记 upsert：重复登记不丢已录 apiKey', async () => {
    const label = `${RUN}-gemini`;
    const first = await svc.registerSource({
      channelType: 'gemini_search',
      label,
      region: 'sg',
      accessMode: 'api',
      scenarios: ['background_check'],
      config: { apiKey: 'key-must-survive', model: 'gemini-2.5-flash' },
    });
    expect(Number.isFinite(first.id)).toBe(true);
    const read = async (): Promise<Record<string, unknown>> =>
      ((await appPool.query(`SELECT config FROM collection_source WHERE id=$1`, [first.id])).rows[0]?.config ?? {}) as Record<string, unknown>;
    expect((await read()).apiKey).toBe('key-must-survive');
    // 二次登记只改非敏感项（apiKey 不传）
    const second = await svc.registerSource({
      channelType: 'gemini_search',
      label,
      region: 'sg',
      accessMode: 'api',
      scenarios: ['inquiry_collect', 'background_check'],
      config: { model: 'gemini-2.5-pro', timeoutSec: 90 },
    });
    expect(second.id).toBe(first.id);
    const cfg = await read();
    expect(cfg.apiKey).toBe('key-must-survive');
    expect(cfg.model).toBe('gemini-2.5-pro');
    expect(cfg.timeoutSec).toBe(90);
    const c = await ownerPool.connect();
    try {
      await c.query(`SET session_replication_role = replica`);
      await c.query(`DELETE FROM collection_source WHERE id=$1`, [first.id]);
      await c.query(`RESET session_replication_role`);
    } finally {
      c.release();
    }
  });
});

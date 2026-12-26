// 采集入库服务测试（WP-04 门禁）：幂等/仅追加/手动多条目（真实库，无库跳过）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { IngestService } from './ingest.service.js';

const RUN = `wp04-${Date.now()}`;
let dbReady = false;
const svc = new IngestService();
// 用例登记出来的数据源 id：不论断言是否通过，一律在 afterAll 回收。
// （集成测试直连开发库，漏一行就会以「wp04-<时间戳>-gemini」的形式出现在 M2-03 采集数据源列表里。）
const createdSourceIds: number[] = [];
// 用例入库出来的 inquiry_raw id：手动新增等无 external_ref 的行无法按 external_ref LIKE 'wp04-%' 回收，
// 必须登记 id 后在 afterAll 按 id 删除，否则会以空主题/空语言残行出现在 M2-02 询盘台账列表里。
const createdRawIds: number[] = [];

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
      try {
        await c.query(`DELETE FROM inquiry_raw WHERE external_ref LIKE 'wp04-%' OR id = ANY($1::int[])`, [createdRawIds]);
        if (createdSourceIds.length > 0) {
          // 按 id 回收为主，label 前缀兼容 registerSource 本身抛异常（尚未拿到 id）的情形。
          await c.query(`DELETE FROM collection_source WHERE id = ANY($1::int[]) OR label LIKE 'wp04-%'`, [createdSourceIds]);
        } else {
          await c.query(`DELETE FROM collection_source WHERE label LIKE 'wp04-%'`);
        }
      } finally {
        await c.query(`RESET session_replication_role`).catch(() => undefined);
      }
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
    // 无 external_ref 的行只能按 id 回收：拿到即登记，置于断言之前，避免断言失败漏清。
    if (a.rawId != null) createdRawIds.push(a.rawId);
    if (b.rawId != null) createdRawIds.push(b.rawId);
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
    createdSourceIds.push(first.id); // 二次登记是 upsert 命中同一行，清理按 id 一次即可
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
  });

  it('海关数据：登记/修改强制背调专用场景、apiKey 掩码与留空保留、非法配置拒存', async () => {
    const label = `${RUN}-customs`;
    const created = await svc.registerSource({
      channelType: 'customs_data',
      label,
      region: 'cn',
      accessMode: 'imap', // 即使误传 imap 也强制为 api，杜绝被定时调度扫描
      scenarios: ['inquiry_collect'],
      config: { apiKey: 'customs-secret-key' },
    });
    createdSourceIds.push(created.id);
    const readRow = async (): Promise<{ scenarios: string[]; access_mode: string; config: Record<string, unknown> }> =>
      (await appPool.query(`SELECT scenarios, access_mode, config FROM collection_source WHERE id=$1`, [created.id])).rows[0] as never;
    let row = await readRow();
    expect(row.scenarios).toEqual(['background_check']);
    expect(row.access_mode).toBe('api');
    expect(row.config.apiKey).toBe('customs-secret-key');

    // 列表接口剥除 apiKey 且 secretsSet 标记已录入
    const listed = (await svc.listSources()).find((r) => Number((r as { id: number }).id) === created.id) as Record<string, unknown>;
    expect((listed.config as Record<string, unknown>).apiKey).toBeUndefined();
    expect(listed.secretsSet).toContain('apiKey');
    expect(listed.scenario_labels).toBe('背调采集');

    // PATCH 留空 apiKey 不改 + 尝试改到 inquiry_collect 被强制纠正
    const upd = await svc.updateSource(created.id, {
      scenarios: ['inquiry_collect'],
      config: { tradeDirection: 'both', apiKey: '' },
    });
    expect(upd.warnings.some((w) => w.includes('背调专用'))).toBe(true);
    row = await readRow();
    expect(row.scenarios).toEqual(['background_check']);
    expect(row.config.apiKey).toBe('customs-secret-key');
    expect(row.config.tradeDirection).toBe('both');

    // 非法端点拒存
    await expect(svc.updateSource(created.id, { config: { apiEndpoint: 'http://insecure.test' } })).rejects.toThrow();
  });
});

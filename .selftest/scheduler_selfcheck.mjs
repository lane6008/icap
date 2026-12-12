// 定时拉取调度自测（真实库 + 假 IngestService，不触发真实 IMAP、不入库、不改健康度）：
// 验证 IngestScheduler.tick() 的三件事：
//  1) 只调度 access_mode='imap' 且启用的数据源，且到期（isPullDue）才拉；
//  2) 同一轮失败/成功后，内存 lastAttempt 守卫使紧接着的下一轮不重复拉（防热重试）；
//  3) 未配置 pullIntervalMin 的源一律不拉（临时改配置验证后原样恢复）。
// 说明：pullChannel 被替换为假实现，故不会连真实邮箱、不会写 inquiry_raw、不会改 collection_source.health/last_pull_at。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { IngestScheduler } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/ingest/ingest.scheduler.js');

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${extra ? ` | ${extra}` : ''}`);
};

const fakeIngest = {
  calls: [],
  async pullChannel(channel, sourceId) {
    this.calls.push({ channel, sourceId, at: new Date().toISOString() });
    return { ingested: 0, degraded: false, errors: [] };
  },
};

const imapRows = (
  await appPool.query(
    `SELECT id, channel_type, label, last_pull_at, config
       FROM collection_source
      WHERE deleted_at IS NULL AND enabled = true AND access_mode='imap'
      ORDER BY id`,
  )
).rows;
console.log('IMAP 数据源：', JSON.stringify(imapRows.map((r) => ({ id: Number(r.id), ch: r.channel_type, lastPullAt: r.last_pull_at, interval: r.config?.pullIntervalMin }))));

const sch = new IngestScheduler(fakeIngest);

// 1) 首轮：到期的 IMAP 源应被拉一次
await sch.tick();
const firstCalls = [...fakeIngest.calls];
check('J1 首轮拉到到期的 IMAP 源', firstCalls.length >= 1, JSON.stringify(firstCalls));
check('J2 只拉 imap 渠道的数据源', firstCalls.every((c) => imapRows.some((r) => Number(r.id) === c.sourceId && r.channel_type === c.channel)), JSON.stringify(firstCalls));

// 2) 紧接着第二轮：lastAttempt 守卫 → 不重复拉
await sch.tick();
check('J3 紧接着第二轮不重复拉（防热重试）', fakeIngest.calls.length === firstCalls.length, `calls=${fakeIngest.calls.length}`);

// 3) 未配置间隔的源不拉：临时去掉 pullIntervalMin → tick 不应新增调用 → 原样恢复
const target = imapRows[0];
if (target) {
  const id = Number(target.id);
  const before = (await appPool.query(`SELECT config FROM collection_source WHERE id=$1`, [id])).rows[0].config;
  try {
    await appPool.query(`UPDATE collection_source SET config = config - 'pullIntervalMin' WHERE id=$1`, [id]);
    const sch2 = new IngestScheduler(fakeIngest);
    const before2 = fakeIngest.calls.length;
    await sch2.tick();
    check('J4 未配置 pullIntervalMin 的源不自动拉', fakeIngest.calls.length === before2, `新增=${fakeIngest.calls.length - before2}`);
  } finally {
    await appPool.query(`UPDATE collection_source SET config = $2::jsonb WHERE id = $1`, [id, JSON.stringify(before)]);
  }
  const after = (await appPool.query(`SELECT config FROM collection_source WHERE id=$1`, [id])).rows[0].config;
  check('J5 配置已原样恢复', JSON.stringify(after) === JSON.stringify(before), `interval=${after?.pullIntervalMin}`);
}

// 4) 开关与生命周期不抛错
process.env.ICAP_SCHEDULER_ENABLED = 'false';
const sch3 = new IngestScheduler(fakeIngest);
let lifeOk = true;
try {
  sch3.onModuleInit();
  sch3.onModuleDestroy();
} catch {
  lifeOk = false;
}
check('J6 ICAP_SCHEDULER_ENABLED=false 可整体关闭（不抛错）', lifeOk);

console.log(`\n== 调度自测：${pass} 通过 / ${fail} 失败 ==`);
await appPool.end();
process.exitCode = fail === 0 ? 0 : 1;

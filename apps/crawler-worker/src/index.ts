// 跨境采集 worker（新加坡部署单元）。WP-10 起接入摆渡控制面契约；本轮（2026-12-14）落地境外 Agent 审核流水线。
// 环境策略：采集渠道用 mock/占位；真实数据出境待 D6/D7 结论前仅脱敏样本联调。
// 摆渡双通道（M8-03）：
//  - 批量：领任务 POST /ferry/claim(outbound tasks/) → 采集 → 回结果 POST /ferry/callback(inbound results·meta·shots/)
//  - 单条实时：HTTPS 回调直传广州 ingress（不等 CRR）
// 防环：去程 tasks/ 与回程 results/meta/shots/ 前缀不同，CRR 不复制"复制而来的对象"。
// 租约：领取带 lease/heartbeat TTL；task_id+attempt 幂等；失败重试 N 次入 DLQ。
// 境外职责四件事（PDP A9）：过滤、识别（要素抽取）、**域内查重（只比对新加坡区已采数据）**、PII 合规处理；
// 不产生业务权威结论 —— 回流广州后仍与境内渠道走同一套采集入库流程与权威三道关（使用者无感）。
//
// —— 境外 Agent 审核（用户定稿 2026-12-14）——
//  A 询盘：采集件 → 原文进 SG OSS → Agent 判定 → domain 确定性裁决（必须是询盘 / 必须代表公司 /
//          去掉纯个人身份 / 判断不了就整条舍弃）→ 合格者落 RDS + 判定留痕 → 摆渡回广州过三道关。
//  B 背调：同上，但口径为**字段级剔除**（PII 与判不了的个人信息一律剔除），公司级信息落库并摆渡。
//  关键：PII 仅指**纯个人身份**；代表公司的身份必须保留 —— 保留/剔除/舍弃由 @icap/domain 判定，本 worker 不放行。
//  Agent 不可用 / 摆渡未配置密钥 → 一律 fail-closed（舍弃或标记摆渡失败），绝不静默放行。
import { readdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { createAgentProvider } from './agent.js';
import { createHmacPusher, processItem, type RawItem } from './pipeline.js';
import { LocalDirObjectStore, SgStore, createSgPool } from './store.js';

interface RawInquiryPayload {
  source: string;
  externalRef: string;
  fetchedAt: string;
  receivedAt: string;
  body: string;
}

/** 领到的任务（对齐 ferry.controller 返回形）。 */
interface ClaimedTask {
  taskId: string;
  attempt: number;
  direction: 'outbound' | 'inbound';
}

const INBOUND_PREFIXES = ['results/', 'meta/', 'shots/'];

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

/**
 * 处理前防环自检：回程结果对象 key 必须落在 inbound 前缀白名单，否则视为疑似复制回环 → 丢弃（不静默回写）。
 */
function isResultSafe(key: string): boolean {
  const k = (key ?? '').trim();
  return k.length > 0 && INBOUND_PREFIXES.some((p) => k.startsWith(p));
}

/** 读取本地 inbox 采集件（*.json）；解析失败的归档为 .bad，不静默丢弃。 */
async function readInbox(dir: string): Promise<{ file: string; item: RawItem }[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: { file: string; item: RawItem }[] = [];
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    const full = path.join(dir, name);
    try {
      const item = JSON.parse(await readFile(full, 'utf8')) as RawItem;
      out.push({ file: full, item });
    } catch (e) {
      await rename(full, `${full}.bad`).catch(() => undefined);
      console.error(JSON.stringify({ event: 'sg_inbox_parse_failed', file: name, reason: (e as Error).message }));
    }
  }
  return out;
}

async function main(): Promise<void> {
  const inboxDir = process.env.ICAP_SG_INBOX_DIR ?? path.resolve('sg-inbox');
  const ossDir = process.env.ICAP_SG_OSS_DIR ?? path.resolve('sg-oss');
  const apiBase = process.env.ICAP_GZ_API_BASE ?? 'http://127.0.0.1:3001/api';
  const secret = process.env.ICAP_SG_INTAKE_SECRET;

  const pool = createSgPool();
  const store = new SgStore(pool, ORG_ID);
  const objects = new LocalDirObjectStore(ossDir);
  const provider = createAgentProvider();
  const rule = await store.loadAgentReviewRule();
  // 未配置入站密钥 → 摆渡一律失败（标记 failed 留痕），不假装已推送。
  const push = secret
    ? createHmacPusher(apiBase, secret)
    : async (target: string): Promise<void> => {
        throw new Error(`未配置 ICAP_SG_INTAKE_SECRET，摆渡未执行（${target}）`);
      };

  const items = await readInbox(inboxDir);
  console.log(
    JSON.stringify({ event: 'sg_worker_start', inbox: items.length, provider: provider.name, minConfidence: rule.minConfidence, minRedactionConfidence: rule.minRedactionConfidence, pushEnabled: Boolean(secret) }),
  );

  for (const { file, item } of items) {
    const name = path.basename(file);
    try {
      const r = await processItem(item, { provider, store, objects, rule, push });
      await rename(file, `${file}.${r.accepted ? 'done' : 'discarded'}`).catch(() => undefined);
      console.log(JSON.stringify({ event: 'sg_item_processed', file: name, ...r }));
    } catch (e) {
      await rename(file, `${file}.error`).catch(() => undefined);
      console.error(JSON.stringify({ event: 'sg_item_failed', file: name, reason: (e as Error).message }));
    }
  }

  await pool.end();
  console.log(JSON.stringify({ event: 'sg_worker_done', processed: items.length }));
}

main().catch((e) => {
  console.error('[crawler-worker] fatal', e);
  process.exit(1);
});

export type { RawInquiryPayload, ClaimedTask };
export { isResultSafe };

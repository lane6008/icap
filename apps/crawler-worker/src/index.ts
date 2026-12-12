// 跨境采集 worker（新加坡部署单元）。WP-10 起接入摆渡控制面契约（仍为骨架，不接真实平台/社媒采集渠道）。
// 环境策略：采集渠道用 mock/占位；真实数据出境待 D6/D7 结论前仅脱敏样本联调。
// 摆渡双通道（M8-03）：
//  - 批量：领任务 POST /ferry/claim(outbound tasks/) → 采集 → 回结果 POST /ferry/callback(inbound results·meta·shots/)
//  - 单条实时：HTTPS 回调直传广州 ingress（不等 CRR）
// 防环：去程 tasks/ 与回程 results/meta/shots/ 前缀不同，CRR 不复制"复制而来的对象"。
// 租约：领取带 lease/heartbeat TTL；task_id+attempt 幂等；失败重试 N 次入 DLQ。
// 境外职责四件事（PDP A9）：过滤、识别（要素抽取）、**域内查重（只比对新加坡区已采数据）**、PII 合规处理；
// 不产生业务权威结论 —— 回流广州后仍与境内渠道走同一套采集入库流程与权威三道关（使用者无感）。
// 去程 tasks/probe/ 为 M8「测试摆渡」的通道自测任务（targetCount=0、出境清单为空）：只验证链路能跑通，采集环节直接回 ack，不拉任何真实渠道。
// 本 worker 与 icap-api 共享同一防环前缀约定（见 @icap/domain ferry/task.ts，此处保持无依赖内联）。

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

/**
 * 处理前防环自检：回程结果对象 key 必须落在 inbound 前缀白名单，否则视为疑似复制回环 → 丢弃（不静默回写）。
 */
function isResultSafe(key: string): boolean {
  const k = (key ?? '').trim();
  return k.length > 0 && INBOUND_PREFIXES.some((p) => k.startsWith(p));
}

async function main() {
  // eslint-disable-next-line no-console
  console.log('[crawler-worker] skeleton ready（WP-10 摆渡契约就位；真实采集渠道本阶段未接入）');
  // 契约演示（不发网络请求）：一个回程结果 key 是否可安全回传广州
  const sampleKey = 'results/2026/sample.json';
  // eslint-disable-next-line no-console
  console.log('[crawler-worker] result loop-safe:', sampleKey, '=', isResultSafe(sampleKey));
  // TODO(P2): Playwright 渲染采集、字段抽取、领任务/心跳/回传递交 /ferry、出境清单登记（PII 留广州）
  // TODO(P2): 域内预筛四件事 —— 过滤 / 识别 / 域内查重（仅限本区已采）/ PII 合规脱敏；均不代替广州的权威三道关
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('[crawler-worker] fatal', e);
  process.exit(1);
});

export type { RawInquiryPayload, ClaimedTask };
export { isResultSafe };

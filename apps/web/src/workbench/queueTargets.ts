// 工作台队列 → 处理入口：每一类事项都指向「能真正处理它」的那个页面与那个操作。
// 深链约定（由 ops/OpsPage.tsx 解析）：
//   act=<操作 key>        打开该页面上对应的操作弹窗（页面级操作或列表行操作）
//   focus=<编号>          行操作时在目标列表里定位行（匹配行主键或行内 *_id 字段）
//   f_<字段名>=<值>        页面级操作时预填表单字段
export interface QueueTarget {
  /** 目标页面路由 */
  to: string;
  /** 要打开的操作 key；缺省时只跳转并高亮定位行 */
  act?: string;
  /** 「去处理」按钮文案 */
  label: string;
  /** 行操作：按该编号在目标列表里定位行 */
  focus?: number;
  /** 页面级操作：预填的表单字段 */
  fill?: Record<string, number>;
}

export interface QueueLike {
  kind: string;
  refType: string;
  refId: number;
  opRef?: number | null;
  /** 后端由 workbench_task_config 给出的处理入口（管理工作台）；存在则优先于内置 kind 映射。 */
  target?: { to: string; act?: string; label: string; focus?: number; fill?: Record<string, number> } | null;
}

/** 三道关人工复核类（低置信 / 查重 / 要素缺失 / 废单申诉 / 等级修正）：唯一处理入口是台账「改判」。 */
const LEDGER_ADJUDICATE: Omit<QueueTarget, 'focus'> = { to: '/app/M2/ledger', act: 'adjudicate', label: '去改判' };

export function queueTarget(q: QueueLike): QueueTarget | null {
  // 配置驱动的入口优先（管理工作台按 workbench_task_config 给出），空 to 视为无效回落内置映射。
  if (q.target && q.target.to) {
    const { to, act, label, focus, fill } = q.target;
    return { to, act, label, focus, fill };
  }
  const ref = Number(q.refId);
  switch (q.kind) {
    case 'low_confidence_triage':
    case 'dedup_review':
    case 'missing_elements':
    case 'reject_appeal':
    case 'level_fix':
      return { ...LEDGER_ADJUDICATE, focus: ref };
    case 'assign_pending':
      return { to: '/app/M6/assign-rule', act: 'assign-by-id', label: '去分派', fill: { id: ref } };
    case 'public_claim':
      return { to: '/app/M6/sea-rule', act: 'claim', label: '去认领', focus: ref };
    case 'stage_S3':
      return { to: '/app/M3/diligence', act: 'run', label: '去背调', fill: { inquiryId: ref } };
    case 'stage_S4':
    case 'first_response_sla':
      return { to: '/app/M3/followup', act: 'draft', label: '去首响', fill: { inquiryId: ref } };
    case 'stage_S5':
      return { to: '/app/M3/followup', act: 'draft', label: '去跟进', fill: { inquiryId: ref } };
    case 'stage_S6':
      return { to: '/app/M3/quotation', act: 'create', label: '去报价', fill: { inquiryId: ref } };
    case 'stage_S7':
      return { to: '/app/M3/won', act: 'won', label: '去赢单', fill: { inquiryId: ref } };
    case 'countersign':
      // 操作对象是待决职能会签节点（后端 opRef 给出编号），直接预填「会签决定」
      return { to: '/app/M3/quotation', act: 'decide', label: '去会签', fill: q.opRef ? { id: Number(q.opRef) } : undefined };
    case 'pia_task':
      return { to: '/app/M8/compliance', act: 'attest', label: '去联签' };
    case 'recycle_confirm':
      return { to: '/app/M6/sea-rule', act: 'recycle-sweep', label: '去回收' };
    case 'today_new':
      // 今日新增：处理入口同样是有效询盘台账（改判 / 分派 / 跟进都从那里进）
      return { to: '/app/M2/list', label: '去处理', focus: ref };
    case 'escalate_leader':
    case 'escalate_admin':
      // 升级事项：回到原对象所在页面处置（询盘类落台账，其余落详情入口）
      return q.refType === 'inquiry' ? { to: '/app/M2/list', label: '去处理', focus: ref } : { to: '/app/M2/ledger', label: '去处理', focus: ref };
    default:
      // 未登记的队列类型：落到有效询盘列表并定位该行，由人在列表里处理
      return q.refType === 'inquiry' ? { to: '/app/M2/list', label: '去处理', focus: ref } : null;
  }
}

/** 异常区：采集源异常 → 数据源「更新健康度」；出站事件异常无对应页面，就地重试（返回 null）。 */
export function anomalyTarget(a: { kind: 'collection' | 'outbox'; refId: number }): QueueTarget | null {
  if (a.kind === 'collection') return { to: '/app/M2/sources', act: 'health', label: '去处理', focus: Number(a.refId) };
  return null;
}

/** 把目标拼成深链 URL。 */
export function targetHref(t: QueueTarget): string {
  const usp = new URLSearchParams();
  if (t.act) usp.set('act', t.act);
  if (t.focus !== undefined) usp.set('focus', String(t.focus));
  for (const [k, v] of Object.entries(t.fill ?? {})) usp.set(`f_${k}`, String(v));
  const qs = usp.toString();
  return qs ? `${t.to}?${qs}` : t.to;
}

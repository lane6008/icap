// 工作台队列 → 处理入口：每一类事项都指向「能真正处理它」的那个页面与那个操作。
// 深链约定（由 ops/OpsPage.tsx 解析；背调工作台 ops/DiligencePage.tsx 只读 focus 定位本条线索）：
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
  /** 行操作：按该编号（或行主键值）在目标列表里定位行 */
  focus?: number | string;
  /** 页面级操作：预填的表单字段 */
  fill?: Record<string, number>;
}

export interface QueueLike {
  kind: string;
  refType: string;
  refId: number;
  opRef?: number | null;
  /** 后端由 workbench_task_config 给出的处理入口（管理工作台）；存在则优先于内置 kind 映射。 */
  target?: { to: string; act?: string; label: string; focus?: number | string; fill?: Record<string, number> } | null;
}

/** 三道关人工复核类（低置信 / 查重 / 要素缺失 / 废单申诉 / 非目标国 / 等级修正）：唯一处理入口是台账「改判」。 */
const LEDGER_ADJUDICATE: Omit<QueueTarget, 'focus'> = { to: '/app/M2/ledger', act: 'adjudicate', label: '去改判' };

export function queueTarget(q: QueueLike): QueueTarget | null {
  const builtin = builtinTarget(q);
  // 配置驱动的入口优先（管理工作台按 workbench_task_config 给出），空 to 视为无效回落内置映射。
  if (q.target && q.target.to) {
    const { to, act, label, focus, fill } = q.target;
    // 配置只决定「去哪个页面、开哪个操作」；操作 key 与内置一致时，行定位 / 预填缺省沿用内置映射，
    // 否则行操作深链缺 focus 会定位不到行（只会提示「当前列表未包含编号」）。
    const inherit = act !== undefined && act === builtin?.act;
    return { to, act, label, focus: focus ?? (inherit ? builtin?.focus : undefined), fill: fill ?? (inherit ? builtin?.fill : undefined) };
  }
  return builtin;
}

/** 按队列类型内置的处理入口（行定位 / 预填的唯一来源，配置驱动入口缺省时沿用）。 */
function builtinTarget(q: QueueLike): QueueTarget | null {
  const ref = Number(q.refId);
  switch (q.kind) {
    case 'low_confidence_triage':
    case 'dedup_review':
    case 'missing_elements':
    case 'reject_appeal':
    case 'region_review':
    case 'level_fix':
      return { ...LEDGER_ADJUDICATE, focus: ref };
    case 'assign_pending':
      // 兜底提醒：分派与公海页已收口到销售部主管及以上（市场/运营岗不属 M3 模块），市场侧只回到台账看该询盘
      return { to: '/app/M2/list', label: '去查看', focus: ref };
    case 'public_claim':
      // 认领入口在「转化漏斗」行内（公海询盘一并列出），不再落「分派与公海」页
      return { to: '/app/M3/diligence', act: 'claim', label: '去认领', focus: ref };
    case 'stage_S3':
      // 背调页已改为专用工作台（render='diligence'）：不给 act，只带 focus 让上区「本条线索」定位该询盘并出「发起背调」
      return { to: '/app/M3/diligence-detail', label: '去背调', focus: ref };
    case 'stage_S4':
    case 'stage_S5-1':
    case 'first_response_sla':
    case 'stage_S5':
    case 'stage_S5-2':
    case 'stage_S5-3':
      // 跟单页已改为专用工作台（render='followup'）：不给 act/fill，只带 focus —— 页面据此定位「本条线索」
      // 并自动弹出 AI 草稿弹窗（弹窗内按该询盘的待执行环节生成首响 / 二次 / 三次跟进草稿）。
      return { to: '/app/M3/followup', label: ['stage_S4', 'stage_S5-1', 'first_response_sla'].includes(q.kind) ? '去首响' : '去跟进', focus: ref };
    case 'stage_S6':
      // 报价页已取消页面级动作区：create 是「待报价询盘」行内操作，靠询盘编号定位行后直接开单
      return { to: '/app/M3/quotation', act: 'create', label: '去报价', focus: ref };
    case 'stage_S7':
      // 确认赢单已收口到「可赢单询盘」行内操作（won）：靠询盘编号定位行后直接开单（S7已寄样在 wonReady 集内）
      return { to: '/app/M3/won', act: 'won', label: '去赢单', focus: ref };
    case 'countersign':
      // 会签决定同样是行内操作：ref_id = 报价单编号（列表行携带 quotation_id），据此定位到挂有待决会签节点的询盘行
      return { to: '/app/M3/quotation', act: 'decide', label: '去会签', focus: ref };
    case 'pia_task':
      // 联签是「跨境门禁三要素」列表的行操作：三行同源（门禁只有一条记录），定位首行即可带出三要素当前值预填。
      return { to: '/app/M9/compliance', act: 'attest', label: '去联签', focus: 'pia' };
    case 'recycle_confirm':
      return { to: '/app/M3/assign-sea', act: 'recycle-sweep', label: '去回收' };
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

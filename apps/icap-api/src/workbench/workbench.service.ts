// 三视角今日工作台（WP-08 / M1-01…03）：市场工作台 / 销售工作台 / admin工作台，读聚合 + 升级落单。
// 分区：顶部统计 / 待处理队列 / 下属升级（待我处理）/ 今日新增 / 公海 / 异常 / 预警 / 规则提示。
//   全部按 SLA 剩余工作小时排序（libs/sla 口径，红黄与 M6-06 同源）。
// 数据源复用既有权威表：review_queue、inquiry（投影）、ownership、collection_source、outbox_event、
//   compliance_rule、icap_user_role / icap_user_closure。
// 经理与主管的待办并入本部门工作台（不再单设管理工作台）；admin工作台仅 system_admin（canView 后端兜底 403）。
// 提交上级 / 提交系统管理员 → review_queue（escalate_leader / escalate_admin + assigned_role + 提交人留痕）。
// 规则提示读 compliance_rule 生效版本（无 rule_prompt 表），未落库项回落领域默认阈值并给出 M6 深链。
import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { appPool } from '@icap/db';
import {
  classifyCountdown,
  sortByAlert,
  firstResponseSlaWorkHours,
  diffWorkHours,
  upperRole,
  ESCALATION_ADMIN_ROLE,
  MARKETING_LINE,
  SALES_LINE,
  FULL_ACCESS_ROLES,
  DEFAULT_STAGE_TIMEOUT_RULES,
  isFirstResponseDone,
  FUNNEL_STAGE_NAMES,
  FUNNEL_SUB_STAGE_NAMES,
  isFunnelSubStage,
  type AlertLevel,
  type Calendar,
  type FunnelStage,
  type StageTimeoutRules,
} from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';
import { FerryService } from '../ferry/ferry.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { PermissionService } from '../auth/permissions.js';
import { StageTimeoutService } from '../rules/stage-timeout.service.js';
import { DedupRuleService } from '../rules/dedup.service.js';
import { AssignRuleService } from '../rules/assign.service.js';
import { ApprovalRegistryService } from '../approval/approval-registry.service.js';
import { FeishuService } from '../feishu/feishu.service.js';
import { WorkbenchTaskService } from './workbench-task.service.js';
import type { Channel } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const LIMIT = 50;
const ESCALATE_DUE_WORK_HOURS = 4; // 升级事项与人工复核同时限（M6-06/D3.15）
// 可作为升级关联对象的类型（与 0040 后的 review_queue.ref_type CHECK 同集合）：
// 后两项支撑「采集 / 出站异常 → 提交系统管理员」。
const ESCALATE_REF_TYPES = ['inquiry', 'customer', 'raw', 'draft', 'deal', 'collection_source', 'outbox_event'];
const hasRole = (list: readonly string[], roles: string[]): boolean => roles.some((r) => list.includes(r));

// 工作台事项标题由后端拼装，统一用中文口径，不把队列类型 / 对象类型 / 渠道码值直推给业务用户。
const QUEUE_TYPE_CN: Record<string, string> = {
  countersign: '会签确认',
  pia_task: 'PIA 评估任务',
  recycle_confirm: '公海回收确认',
  dedup_review: '重复合并复核',
  reject_appeal: '废单申诉',
  low_confidence_triage: '低置信过滤复核',
  region_review: '非目标国待复核',
  level_fix: '等级修正',
  missing_elements: '关键要素缺失',
};
const REF_TYPE_CN: Record<string, string> = {
  inquiry: '询盘',
  customer: '客户',
  contact: '联系人',
  deal: '商机',
  quotation: '报价',
  draft: '草稿',
  raw: '原始件',
  sample: '样品',
  collection_source: '采集源',
  outbox_event: '出站事件',
};
const CHANNEL_CN: Record<string, string> = {
  alibaba: '阿里巴巴国际站',
  mic: '中国制造网(MIC)',
  globalsources: '环球资源',
  email: '企业邮箱',
  website: '官网表单',
  whatsapp: 'WhatsApp 商务号',
  facebook: 'Facebook 私信',
  instagram: 'Instagram 私信',
  linkedin: 'LinkedIn 私信',
  card: '展会名片',
  manual: '手动录入',
  feishu_forward: '飞书转发',
};
// 漏斗阶段中文名（与 domain 权威口径同源）；S5 商机跟进另按跟进环节补子阶段名。
const STAGE_CN: Record<string, string> = { ...FUNNEL_STAGE_NAMES, lost: '已丢单' };
const SUB_STAGE_CN: Record<string, string> = { ...FUNNEL_SUB_STAGE_NAMES };
/** 阶段展示口径：S5 商机跟进带跟进环节（首响 / 二次跟进 / 三次跟进），其余只写阶段名。 */
const stageLabel = (stage: unknown, subStage?: unknown): string => {
  const name = cn(STAGE_CN, stage);
  return isFunnelSubStage(subStage) ? `${name}·${SUB_STAGE_CN[subStage]}` : name;
};
const TOPIC_CN: Record<string, string> = {
  'feishu.notify': '飞书通知投递',
  'funnel.projected': '阶段投影刷新',
  'report.export': '报表导出',
  'ownership.changed': '归属变更',
  'knowledge.expired': '知识条目到期',
};
// 升级队列（M1-01-06 / M1-02-06）：提交上级落本部门上级，提交系统管理员落 system_admin。
const ESCALATE_TYPE_CN: Record<string, string> = {
  escalate_leader: '提交上级待处理',
  escalate_admin: '提交系统管理员待处理',
};
const cn = (map: Record<string, string>, v: unknown): string => map[String(v)] ?? String(v);
const levelCn = (v: unknown): string => (v ? `${v} 级` : '未定级');

export type WorkbenchView = 'marketing' | 'sales' | 'admin';

/** 深链处理入口：由 workbench_task_config 给出，前端队列「去处理」优先使用（缺省回落按 kind 内置映射）。 */
export interface QueueTarget {
  to: string;
  act?: string;
  label: string;
  focus?: number;
  fill?: Record<string, number>;
}

export interface QueueItem {
  kind: string;
  refType: string;
  refId: number;
  title: string;
  level?: string | null;
  stage?: string | null;
  dueAt?: string | null;
  remainingWorkHours: number;
  alert: AlertLevel;
  reason?: string | null;
  /** 阶段超时提示（写明哪个环节将超时 / 已超时）；正常态为空。 */
  timeoutText?: string | null;
  /** 处理该事项的操作对象编号（如会签确认 → 待决职能会签节点编号）；无对应对象时为空。 */
  opRef?: number | null;
  /** 配置驱动的处理入口深链；工作台由任务定义给出。 */
  target?: QueueTarget | null;
  /** 升级队列专用：提交人姓名 / 承接角色（M1-01-06 / M1-02-06）。 */
  submittedBy?: string | null;
  assignedRole?: string | null;
}

export interface AnomalyItem {
  kind: 'collection' | 'outbox';
  refId: number;
  label: string;
  status: string;
  lastAt: string | null;
  detail?: string | null;
}

export interface StatItem {
  key: string;
  label: string;
  value: number;
  tone?: 'ok' | 'warn' | 'danger';
}

export interface RuleHint {
  key: string;
  label: string;
  value: string;
  /** 规则详情页深链；仅对可见 M6 的角色下发（一线岗/主管只读不跳转）。 */
  link?: string;
}

/** 市场工作台可手动刷新的采集源一行（M1-01-05）。 */
export interface CollectSourceItem {
  id: number;
  label: string;
  channel: string;
  enabled: boolean;
  health: string;
  lastPullAt: string | null;
}

export interface Zones {
  pendingQueue: QueueItem[];
  /** 下属提交、待我（上级角色）处理的升级队列。 */
  escalations: QueueItem[];
  /** 今日新增询盘线索（市场=全渠道入线；销售=派给本人及下属）。 */
  todayNew: QueueItem[];
  /** 公海询盘线索（销售侧列表；市场侧用于兜底待认领）。 */
  publicPool: QueueItem[];
  anomalies: AnomalyItem[];
  alerts: QueueItem[];
  ruleHints: RuleHint[];
  /** 页面顶部统计（用户口径 h / g：这些工作的计数）。 */
  stats: StatItem[];
  /** 采集源清单（仅市场工作台下发，供「手动刷新询盘采集」选择）。 */
  collectSources?: CollectSourceItem[];
  /**
   * 「提交上级」的目标承接角色（由 upperRole 推导）；为 null 表示已在审批链顶（gm/owner/system_admin），
   * 前端据此隐藏按键，避免让一线岗点了才收到报错。
   */
  escalationTarget?: { role: string; dueWorkHours: number } | null;
  /**
   * 跨境摆渡运维区（仅系统管理员）：后端能力点 ferry:manage 只授 system_admin，
   * 故非 system_admin（含 gm/owner 与其他管理岗）一律不下发本区块（值为 null）。
   */
  ferry?: FerryOpsZone | null;
}

/** 需人工处置的摆渡任务一行（死信 / 失败待重试 / 租约过期的执行中）。 */
export interface FerryOpsItem {
  id: number;
  taskId: string;
  scenario: string;
  direction: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  reason: string | null;
  updatedAt: string | null;
}

/** 摆渡运维区块：状态计数 + 通道就绪缺项 + 待处置任务清单。 */
export interface FerryOpsZone {
  stats: { pending: number; running: number; success: number; failed: number; dead: number };
  ready: boolean;
  warnings: string[];
  items: FerryOpsItem[];
}

export interface WorkbenchResult {
  view: WorkbenchView;
  generatedAt: string;
  zones: Zones;
}

export interface Actor {
  userId: number;
  roles: string[];
}

/** 升级落单入参（M1-01-06 / M1-02-06）。 */
export interface EscalateInput {
  kind: 'leader' | 'admin';
  refType?: string;
  refId?: number;
  reason?: string;
}

export interface EscalateResult {
  queueId: number;
  queueType: string;
  assignedRole: string;
  assignedUserId: number | null;
  dueAt: string | null;
}

@Injectable()
export class WorkbenchService {
  private readonly logger = new Logger('workbench');

  constructor(
    private readonly cal: CalendarService,
    private readonly tasks: WorkbenchTaskService,
    private readonly ferry: FerryService,
    private readonly perms: PermissionService,
    private readonly ingest: IngestService,
    @Optional() private readonly stageTimeout?: StageTimeoutService,
    @Optional() private readonly dedupRules?: DedupRuleService,
    @Optional() private readonly assignRules?: AssignRuleService,
    @Optional() private readonly registry?: ApprovalRegistryService,
    @Optional() private readonly feishu?: FeishuService,
  ) {}

  /**
   * M6-10 台账委托展开（唯一读源）：我作为受托人可代行的委托人账号 + 这些账号持有的角色。
   * 未注入台账服务或读取失败时返回空集合（工作台保持既有口径，不因台账异常而空白）。
   */
  private async delegateScope(actor: Actor): Promise<{ userIds: number[]; roles: string[] }> {
    if (!this.registry) return { userIds: [], roles: [] };
    try {
      return await this.registry.scopeForDelegatee(actor.userId);
    } catch (err) {
      this.logger.warn(JSON.stringify({ event: 'registry_delegate_scope_read_failed', message: (err as Error).message }));
      return { userIds: [], roles: [] };
    }
  }

  /** 依角色推导默认视角（登录首屏即见本角色队列）；admin工作台仅 system_admin。 */
  static deriveView(roles: string[]): WorkbenchView {
    if (roles.includes('system_admin')) return 'admin';
    if (hasRole(SALES_LINE, roles)) return 'sales';
    return 'marketing';
  }

  /**
   * 视角可见性兜底（与 menu.ts 的 roles / sysOnly 同口径）：
   * admin工作台仅 system_admin（凌驾 owner/gm 全开旁路）；市场 / 销售工作台对本线人员与 owner/gm 开放。
   */
  static canView(view: WorkbenchView, roles: string[]): boolean {
    if (view === 'admin') return roles.includes('system_admin');
    return hasRole(view === 'sales' ? SALES_LINE : MARKETING_LINE, roles) || hasRole(FULL_ACCESS_ROLES, roles);
  }

  private async calendar(): Promise<Calendar> {
    return this.cal.calendar();
  }

  /** 剩余工作小时：now → due（due<now 为负=已超时）。 */
  private async remaining(cal: Calendar, due: Date | null): Promise<number> {
    if (!due) return Infinity;
    return diffWorkHours(cal, new Date(), due, [], 'all');
  }

  /** 当前生效的阶段超时规则（M6 超时规则；服务未注入时回落领域默认，保证工作台恒可用）。 */
  private async stageRules(): Promise<StageTimeoutRules> {
    return (await this.stageTimeout?.rules()) ?? DEFAULT_STAGE_TIMEOUT_RULES;
  }

  /**
   * 阶段超时事项（M6 超时规则口径）：按「下一步待执行环节」的「完成时间 / 预警时间」配置逐条判定。
   * 超时预警写的是还没执行的环节（当前状态 S5已二次跟进 → 写「三次跟进」）；计时起点为进入当前阶段 / 环节的时刻。
   * 等级取「阶段超时」与「首响倒计时」两者较急者；persons 为 null 表示不限归属人。
   */
  private async stageTimeoutItems(
    cal: Calendar,
    rules: StageTimeoutRules,
    stages: FunnelStage[],
    persons: number[] | null,
  ): Promise<QueueItem[]> {
    if (stages.length === 0) return [];
    const { rows } = await appPool.query(
      `SELECT i.id, i.level, i.funnel_stage, i.funnel_sub_stage, i.stage_entered_at, i.sla_due_at, i.owner_person_id,
              br.review_status AS diligence_review_status, br.redline AS diligence_redline
         FROM inquiry i
         LEFT JOIN LATERAL (
           SELECT b.review_status, b.redline FROM background_report b
            WHERE b.org_id=i.org_id
              AND (b.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND b.customer_id=i.customer_id))
            ORDER BY (b.inquiry_id=i.id)::int DESC, b.created_at DESC, b.id DESC LIMIT 1
         ) br ON true
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active' AND i.funnel_stage = ANY($2::text[])
          AND ($3::bigint[] IS NULL OR i.owner_person_id = ANY($3::bigint[]))
        ORDER BY i.stage_entered_at LIMIT $4`,
      [ORG_ID, stages, persons, LIMIT],
    );
    const now = new Date();
    const out: QueueItem[] = [];
    for (const r of rows) {
      const stage = r.funnel_stage as FunnelStage;
      const subStage = (r.funnel_sub_stage ?? null) as string | null;
      const entered = new Date(r.stage_entered_at);
      const elapsed = await diffWorkHoursAsync(cal, entered, now);
      // 下一步待执行环节的阈值：当前状态已完成的那个环节不再预警
      const st = StageTimeoutService.assess(
        rules,
        {
          stage,
          subStage,
          inquiryStatus: 'active',
          assigned: r.owner_person_id != null,
          diligenceReviewStatus: r.diligence_review_status,
          diligenceRedline: r.diligence_redline,
        },
        elapsed,
      );
      const stageAlert: AlertLevel = st.level === 'breached' ? 'breached' : st.level === 'warning' ? 'yellow' : 'ok';
      // 首响已执行（已进入 S5-2 二次跟进及之后，或 S6 及之后）即不再计首响倒计时：已执行的环节不预警。
      const due = !isFirstResponseDone(stage, subStage) && r.sla_due_at ? new Date(r.sla_due_at) : null;
      const remaining = due ? await this.remaining(cal, due) : Infinity;
      const alert: AlertLevel = worseAlert(stageAlert, classifyCountdown(remaining));
      out.push({
        kind: `stage_${st.stageKey ?? stage}`,
        refType: 'inquiry',
        refId: Number(r.id),
        title: `询盘 #${r.id}（${stageLabel(stage, subStage)}${r.level ? ' · ' + levelCn(r.level) : ''}）`,
        level: r.level,
        stage,
        dueAt: due ? due.toISOString() : null,
        // 剩余取「首响截止」与「阶段完成时间」两者较急者
        remainingWorkHours: Math.min(remaining, st.remainingWorkHours ?? Infinity),
        alert,
        timeoutText: st.text,
      });
    }
    return out;
  }

  async today(view: WorkbenchView, actor: Actor): Promise<WorkbenchResult> {
    const cal = await this.calendar();
    const zones =
      view === 'marketing'
        ? await this.marketingZones(cal, actor)
        : view === 'sales'
          ? await this.salesZones(cal, actor)
          : await this.adminZones(cal, actor);
    // 承接角色统一在此给出：三份 zone 共用同一推导口径（本线到顶回落 gm→owner）。
    const upper = view === 'admin' ? null : upperRole(actor.roles);
    zones.escalationTarget = upper ? { role: upper, dueWorkHours: ESCALATE_DUE_WORK_HOURS } : null;
    return { view, generatedAt: new Date().toISOString(), zones };
  }

  // —— 市场工作台（M1-01）——
  // 运营专员：三道关待处理 / 今日新增 / 采集与出站异常 / 超时预警 / 采集源手动刷新 / 市场部规则全量。
  // 运营主管·市场部经理（及 owner/gm）：另见「下属提交待我处理」的升级队列与本线配置驱动待办（原管理工作台并入）。
  private async marketingZones(cal: Calendar, actor: Actor): Promise<Zones> {
    const pendingQueue = await this.openReviewQueue(cal, [
      'low_confidence_triage',
      'dedup_review',
      'missing_elements',
      'reject_appeal',
      'region_review',
    ]);
    pendingQueue.push(...(await this.configTasks(cal, actor, 'marketing')));
    // 分派兜底：公海无主询盘计入待处理（认领动作在 M5/M6 侧完成）
    const unowned = await this.publicInquiries(true);
    pendingQueue.push(...unowned);
    const escalations = await this.escalationItems(cal, actor);
    const todayNew = await this.todayNewItems(null);
    // 预警区：首响 SLA + 市场线阶段（S1 入库 / S2 合格）超时预警，均按 M6 超时规则配置口径
    const rules = await this.stageRules();
    const stageItems = await this.stageTimeoutItems(cal, rules, ['S1', 'S2'], null);
    const alerts = [...(await this.marketingAlerts(cal)), ...stageItems.filter((i) => i.alert !== 'ok')];
    const anomalies = await this.collectionAnomalies('all');
    const counts = this.alertCounts([...pendingQueue, ...escalations, ...alerts]);
    return {
      pendingQueue: sortByAlert(dedupe(pendingQueue)),
      escalations: sortByAlert(escalations),
      todayNew,
      publicPool: [],
      anomalies,
      alerts: sortByAlert(alerts),
      ruleHints: await this.ruleHints('marketing', actor.roles),
      stats: [
        { key: 'today_new', label: '今日新增线索', value: todayNew.length },
        { key: 'pending', label: '待处理', value: pendingQueue.length },
        { key: 'escalation', label: '下属提交待我处理', value: escalations.length, tone: escalations.length ? 'warn' : 'ok' },
        { key: 'warn', label: '超时预警', value: counts.warn, tone: counts.warn ? 'warn' : 'ok' },
        { key: 'breached', label: '已超时', value: counts.breached, tone: counts.breached ? 'danger' : 'ok' },
        { key: 'anomaly', label: '采集/出站异常', value: anomalies.length, tone: anomalies.length ? 'warn' : 'ok' },
        { key: 'public_pool', label: '公海待认领', value: unowned.length },
      ],
      collectSources: await this.collectSources(),
    };
  }

  // —— 销售工作台（M1-02）——
  // 销售业务：今日新增 / 待处理（本人及下属私海）切换、公海、提交上级、出站异常、超时预警、销售部规则全量。
  // 销售主管·经理（及 owner/gm）：另见下属升级（背调结论 / 报价相关）与待审批队列。
  private async salesZones(cal: Calendar, actor: Actor): Promise<Zones> {
    // inquiry.owner_person_id 存的是 person 编号（由归属同步角色维护），须先把登录用户及其下级换算成 person 编号，
    // 否则按 icap_user.id 过滤会一条也查不出来（销售工作台恒空）。
    const persons = await this.scopePersons(actor);
    const rules = await this.stageRules();
    const stageItems = await this.stageTimeoutItems(cal, rules, ['S3', 'S4', 'S5', 'S6', 'S7'], persons);
    const pendingQueue: QueueItem[] = [...stageItems];
    const alerts: QueueItem[] = stageItems.filter((i) => i.alert !== 'ok');
    // 本线配置驱动待办（报价审批 / 背调复核等），并入部门工作台
    pendingQueue.push(...(await this.configTasks(cal, actor, 'sales')));
    const escalations = await this.escalationItems(cal, actor);
    const todayNew = await this.todayNewItems(persons);
    const publicPool = await this.publicInquiries(false);
    const anomalies = await this.collectionAnomalies('outbox');
    const counts = this.alertCounts([...pendingQueue, ...escalations, ...alerts]);
    return {
      pendingQueue: sortByAlert(dedupe(pendingQueue)),
      escalations: sortByAlert(escalations),
      todayNew,
      publicPool,
      anomalies,
      alerts: sortByAlert(alerts),
      ruleHints: await this.ruleHints('sales', actor.roles),
      stats: [
        { key: 'today_new', label: '今日新增派单', value: todayNew.length },
        { key: 'pending', label: '待处理', value: pendingQueue.length },
        { key: 'escalation', label: '下属提交待我处理', value: escalations.length, tone: escalations.length ? 'warn' : 'ok' },
        { key: 'public_pool', label: '公海可认领', value: publicPool.length },
        { key: 'warn', label: '超时预警', value: counts.warn, tone: counts.warn ? 'warn' : 'ok' },
        { key: 'breached', label: '已超时', value: counts.breached, tone: counts.breached ? 'danger' : 'ok' },
        { key: 'anomaly', label: '出站异常', value: anomalies.length, tone: anomalies.length ? 'warn' : 'ok' },
      ],
    };
  }

  // —— admin工作台（M1-03）：仅 system_admin。部门人员提交的问题 + 系统运行异常/预警 + 运行统计 ——
  private async adminZones(cal: Calendar, actor: Actor): Promise<Zones> {
    // 配置驱动待办全量（本表不按线过滤：system_admin 在 loadForRoles 里已是兜底全取）
    const pendingQueue = await this.configTasks(cal, actor, null);
    // 市场 / 销售部人员提交的问题：升级队列全量（不按 assigned_role 过滤，系统管理员兜底督办）
    const escalations = await this.escalationItems(cal, actor, true);
    const anomalies = await this.collectionAnomalies('all');
    // 预警区：待处理与升级事项中已到红黄/超时阈值者（与 M6-06 同源）。
    const alerts = [...pendingQueue, ...escalations].filter((i) => i.alert !== 'ok');
    const todayNew = await this.todayNewItems(null);
    const { rows: st } = await appPool.query(
      `SELECT
         (SELECT count(*) FROM inquiry WHERE org_id=$1 AND deleted_at IS NULL)::int AS inquiries,
         (SELECT count(*) FROM inquiry WHERE org_id=$1 AND deleted_at IS NULL AND status='rejected')::int AS rejected,
         (SELECT count(*) FROM review_queue WHERE org_id=$1 AND closed_at IS NULL)::int AS open_reviews,
         (SELECT count(*) FROM review_queue WHERE org_id=$1 AND closed_at IS NULL AND queue_type IN ('escalate_leader','escalate_admin'))::int AS open_escalations,
         (SELECT count(*) FROM collection_source WHERE org_id=$1 AND deleted_at IS NULL AND health<>'ok')::int AS unhealthy_sources,
         (SELECT count(*) FROM outbox_event WHERE org_id=$1 AND status IN ('failed','dead'))::int AS outbox_failed`,
      [ORG_ID],
    );
    const s = st[0] ?? {};
    // 跨境摆渡运维区：本视角虽为 system_admin 专属（控制器 canView 已拦），服务层再兜一道，
    // 防新调用方绕过守卫把摆渡数据下发给 gm/owner。
    const ferry = actor.roles.includes('system_admin') ? await this.ferryOps() : null;
    return {
      pendingQueue: sortByAlert(dedupe(pendingQueue)),
      escalations: sortByAlert(escalations),
      todayNew,
      publicPool: [],
      anomalies,
      alerts: sortByAlert(alerts),
      ruleHints: await this.ruleHints('admin', actor.roles),
      stats: [
        { key: 'escalation', label: '部门提交待处理', value: Number(s.open_escalations ?? 0), tone: Number(s.open_escalations ?? 0) ? 'warn' : 'ok' },
        { key: 'anomaly', label: '系统运行异常', value: anomalies.length, tone: anomalies.length ? 'warn' : 'ok' },
        { key: 'st_outbox_failed', label: '失败/死信事件', value: Number(s.outbox_failed ?? 0), tone: Number(s.outbox_failed ?? 0) ? 'danger' : 'ok' },
        { key: 'st_unhealthy', label: '异常采集源', value: Number(s.unhealthy_sources ?? 0), tone: Number(s.unhealthy_sources ?? 0) ? 'warn' : 'ok' },
        { key: 'st_inquiries', label: '询盘总量', value: Number(s.inquiries ?? 0) },
        { key: 'st_rejected', label: '拦截/拒绝', value: Number(s.rejected ?? 0) },
        { key: 'st_open_reviews', label: '未闭环复核', value: Number(s.open_reviews ?? 0) },
      ],
      ferry,
    };
  }

  /**
   * 配置驱动待办（workbench_task_config）：approval_node 取待我节点，review_queue 按 queue_type 归集。
   * line 给出时只保留归属该业务线的业务（并入部门工作台）；null=全取（admin工作台）。
   */
  private async configTasks(cal: Calendar, actor: Actor, line: 'marketing' | 'sales' | null): Promise<QueueItem[]> {
    const cfg = await this.tasks.loadForRoles(actor.roles);
    // 委托展开（M6-10 台账）：受托人按委托人的角色 / 指派账号看到同级待办，标题标「受托代行」
    const scope = await this.delegateScope(actor);
    const hitRoles = [...new Set([...actor.roles, ...scope.roles])];
    const hitUsers = [...new Set([actor.userId, ...scope.userIds])];
    const pendingQueue: QueueItem[] = [];
    const reviewTypes: string[] = [];
    const targetByType = new Map<string, QueueTarget>();
    const nameByType = new Map<string, string>();
    for (const t of cfg) {
      const route = String(t.target_route ?? '');
      const actionKey = t.action_key ? String(t.action_key) : undefined;
      const label = String(t.action_label ?? '去处理');
      const srcLine = taskLine(String(t.source_kind ?? ''), String(t.source_ref ?? ''));
      if (line !== null && srcLine !== 'both' && srcLine !== line) continue;
      if (t.source_kind === 'approval_node') {
        // 取待我处理的审批节点：required_role 命中本人（或委托人）角色，或已指派到本人（或委托人）。
        const { rows } = await appPool.query(
          `SELECT an.id, an.quotation_id, an.sla_deadline, an.required_role, an.assignee_user_id
             FROM approval_node an
            WHERE an.org_id=$1 AND an.status='pending' AND an.node_kind=$3
              AND (an.required_role = ANY($2::text[]) OR an.assignee_user_id = ANY($4::bigint[]))
            ORDER BY an.sla_deadline NULLS LAST LIMIT $5`,
          [ORG_ID, hitRoles, String(t.source_ref), hitUsers, LIMIT],
        );
        for (const r of rows) {
          const due = r.sla_deadline ? new Date(r.sla_deadline) : null;
          const remaining = due ? await this.remaining(cal, due) : Infinity;
          // 仅靠委托关系命中（本人角色/指派都不符）时标注受托代行，避免代批无痕
          const own = (r.required_role ? actor.roles.includes(String(r.required_role)) : false) || (r.assignee_user_id != null && Number(r.assignee_user_id) === actor.userId);
          pendingQueue.push({
            kind: String(t.task_code),
            refType: 'quotation',
            refId: Number(r.quotation_id),
            title: `${t.task_name}（${cn(REF_TYPE_CN, 'quotation')} #${r.quotation_id}）${own ? '' : '（受托代行）'}`,
            dueAt: due ? due.toISOString() : null,
            remainingWorkHours: remaining,
            alert: classifyCountdown(remaining),
            opRef: Number(r.id),
            target: { to: route || '/app/M3/quotation', act: actionKey ?? 'approve', label, focus: Number(r.quotation_id) },
          });
        }
      } else {
        // review_queue 来源：按 queue_type 归集，处理入口与展示名取自配置。
        const qt = String(t.source_ref);
        reviewTypes.push(qt);
        targetByType.set(qt, { to: route, act: actionKey, label });
        nameByType.set(qt, String(t.task_name));
      }
    }
    if (reviewTypes.length > 0) {
      pendingQueue.push(...(await this.openReviewQueue(cal, reviewTypes, targetByType, nameByType)));
    }
    return pendingQueue;
  }

  /**
   * 摆渡运维区：状态计数 + 通道就绪缺项 + 需人工处置的摆渡任务。
   * 待处置口径三类：dead（进死信，需重放或排查后重放）、failed（重试耗尽前的一次失败）、
   * running 且租约已过期（worker 掉线，等调度器回收或直接排查）。读取失败返回 null（不影响工作台其余三区）。
   */
  private async ferryOps(): Promise<FerryOpsZone | null> {
    try {
      const stats = await this.ferry.stats();
      const { rows } = await appPool.query(
        `SELECT id, task_id, scenario, direction, status, attempts, max_attempts, dlq_reason, updated_at
           FROM ferry_task
          WHERE org_id=$1
            AND (status='dead' OR status='failed' OR (status='running' AND lease_until < now()))
          ORDER BY updated_at DESC LIMIT $2`,
        [ORG_ID, LIMIT],
      );
      const items: FerryOpsItem[] = rows.map((r) => ({
        id: Number(r.id),
        taskId: String(r.task_id),
        scenario: String(r.scenario ?? 'inquiry_collect'),
        direction: String(r.direction),
        status: String(r.status),
        attempts: Number(r.attempts ?? 0),
        maxAttempts: Number(r.max_attempts ?? 0),
        reason: r.dlq_reason ? String(r.dlq_reason) : null,
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
      }));
      // 通道现状单独兼容：配置缺失/损坏只记缺项，不连带遮住任务清单与计数。
      const ch = await this.ferry.getChannel().catch((err: Error) => {
        this.logger.warn(JSON.stringify({ event: 'workbench_ferry_channel_read_failed', message: err.message }));
        return { ready: false, warnings: ['摆渡通道配置读取失败，请到「系统设置 → 数据摆渡设置」检查。'] };
      });
      return {
        stats,
        ready: ch.ready === true,
        warnings: Array.isArray(ch.warnings) ? (ch.warnings as string[]) : [],
        items,
      };
    } catch (err) {
      this.logger.warn(JSON.stringify({ event: 'workbench_ferry_ops_failed', message: (err as Error).message }));
      return null;
    }
  }

  // —— 共享查询 ——
  /**
   * 升级队列（下属提交待我处理）：queue_type ∈ escalate_leader / escalate_admin，
   * 且 assigned_role 命中本人（或委托人）任一角色、或已指派到本人（或委托人）；all=true 取全量（admin工作台督办视角）。
   */
  private async escalationItems(cal: Calendar, actor: Actor, all = false): Promise<QueueItem[]> {
    // 委托展开（M6-10 台账 escalation.chain 等）：受托人同样可见委托人应处理的升级事项（assigned_role / assigned_user_id 命中委托人）
    const scope = await this.delegateScope(actor);
    const hitRoles = [...new Set([...actor.roles, ...scope.roles])];
    const hitUsers = [...new Set([actor.userId, ...scope.userIds])];
    const { rows } = await appPool.query(
      `SELECT r.id, r.queue_type, r.ref_type, r.ref_id, r.priority, r.reason, r.due_at, r.assigned_role, r.assigned_user_id,
              u.display_name AS submitted_by
         FROM review_queue r
         LEFT JOIN icap_user u ON u.org_id = r.org_id AND u.id = r.submitted_by_user_id
        WHERE r.org_id=$1 AND r.closed_at IS NULL AND r.queue_type IN ('escalate_leader','escalate_admin')
          AND ($2::boolean OR r.assigned_role = ANY($3::text[]) OR r.assigned_user_id = ANY($5::bigint[]))
        ORDER BY r.due_at NULLS LAST, r.priority LIMIT $4`,
      [ORG_ID, all, hitRoles, LIMIT, hitUsers],
    );
    const out: QueueItem[] = [];
    for (const r of rows) {
      const due = r.due_at ? new Date(r.due_at) : null;
      const remaining = await this.remaining(cal, due);
      const own = (r.assigned_role ? actor.roles.includes(String(r.assigned_role)) : false) || (r.assigned_user_id != null && Number(r.assigned_user_id) === actor.userId);
      out.push({
        kind: String(r.queue_type),
        refType: String(r.ref_type),
        refId: Number(r.ref_id),
        title: `${cn(ESCALATE_TYPE_CN, r.queue_type)}（${cn(REF_TYPE_CN, r.ref_type)} #${r.ref_id}）${all || own ? '' : '（受托代行）'}`,
        dueAt: due ? due.toISOString() : null,
        remainingWorkHours: remaining,
        alert: classifyCountdown(remaining),
        reason: r.reason,
        submittedBy: r.submitted_by ? String(r.submitted_by) : null,
        assignedRole: r.assigned_role ? String(r.assigned_role) : null,
      });
    }
    return out;
  }

  /** 今日新增询盘线索（当日 0 点起入库）；scope=null 不限归属（市场/admin），否则限本人及下属。 */
  private async todayNewItems(scope: number[] | null): Promise<QueueItem[]> {
    const { rows } = await appPool.query(
      `SELECT id, level, funnel_stage, channel FROM inquiry
        WHERE org_id=$1 AND deleted_at IS NULL AND created_at >= date_trunc('day', now())
          AND ($2::bigint[] IS NULL OR owner_person_id = ANY($2::bigint[]))
        ORDER BY created_at DESC LIMIT $3`,
      [ORG_ID, scope, LIMIT],
    );
    return rows.map((r) => ({
      kind: 'today_new',
      refType: 'inquiry',
      refId: Number(r.id),
      title: `今日新增 #${r.id}（${cn(CHANNEL_CN, r.channel)}${r.level ? ' · ' + levelCn(r.level) : ''}）`,
      level: r.level,
      stage: r.funnel_stage,
      remainingWorkHours: Infinity,
      alert: 'ok' as AlertLevel,
    }));
  }

  /** 公海询盘一行：unownedOnly=true 仅无主待认领（市场兜底），false 为可认领清单（销售）。 */
  private async publicInquiries(unownedOnly: boolean): Promise<QueueItem[]> {
    const { rows } = await appPool.query(
      `SELECT i.id, i.level, i.funnel_stage, i.channel, o.protection_end
         FROM ownership o JOIN inquiry i ON i.org_id=o.org_id AND o.entity_type='inquiry' AND o.entity_id=i.id
        WHERE o.org_id=$1 AND o.sea='public' AND o.deleted_at IS NULL AND i.deleted_at IS NULL
          AND ($2::boolean IS NOT TRUE OR o.owner_person_id IS NULL)
        ORDER BY o.created_at LIMIT $3`,
      [ORG_ID, unownedOnly, LIMIT],
    );
    return rows.map((r) => ({
      kind: unownedOnly ? 'assign_pending' : 'public_claim',
      refType: 'inquiry',
      refId: Number(r.id),
      title: `${unownedOnly ? '公海待认领' : '公海询盘'} #${r.id}（${cn(CHANNEL_CN, r.channel)}${r.level ? ' · ' + levelCn(r.level) : ''}）`,
      level: r.level,
      stage: r.funnel_stage,
      remainingWorkHours: Infinity,
      alert: 'ok' as AlertLevel,
    }));
  }

  /** 本人及全部下级的 person 编号（inquiry.owner_person_id 存 person.id）；无关联时为空集。 */
  private async scopePersons(actor: Actor): Promise<number[]> {
    const ids = await this.perms.loadSubordinateIds(actor.userId);
    const { rows } = await appPool.query(
      `SELECT DISTINCT person_id FROM icap_user
        WHERE org_id=$1 AND person_id IS NOT NULL AND deleted_at IS NULL AND id::text = ANY($2::text[])`,
      [ORG_ID, [...ids]],
    );
    return rows.map((r) => Number(r.person_id));
  }

  /** 可手动刷新的采集源（M1-01-05）：已启用且挂「询盘采集」场景。 */
  private async collectSources(): Promise<CollectSourceItem[]> {
    const { rows } = await appPool.query(
      `SELECT id, label, channel_type, enabled, health, last_pull_at FROM collection_source
        WHERE org_id=$1 AND deleted_at IS NULL AND enabled AND 'inquiry_collect' = ANY(scenarios)
        ORDER BY label LIMIT $2`,
      [ORG_ID, LIMIT],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      label: String(r.label),
      channel: String(r.channel_type),
      enabled: r.enabled === true,
      health: String(r.health),
      lastPullAt: r.last_pull_at ? new Date(r.last_pull_at).toISOString() : null,
    }));
  }

  /** 预警计数：黄/红计入 warn，已越过截止计入 breached。 */
  private alertCounts(items: QueueItem[]): { warn: number; breached: number } {
    return {
      warn: items.filter((i) => i.alert === 'yellow' || i.alert === 'red').length,
      breached: items.filter((i) => i.alert === 'breached').length,
    };
  }

  private async openReviewQueue(
    cal: Calendar,
    types: string[],
    targets?: Map<string, QueueTarget>,
    names?: Map<string, string>,
  ): Promise<QueueItem[]> {
    if (types.length === 0) return [];
    const { rows } = await appPool.query(
      `SELECT id, queue_type, ref_type, ref_id, priority, reason, due_at
         FROM review_queue
        WHERE org_id=$1 AND closed_at IS NULL AND queue_type = ANY($2)
        ORDER BY due_at NULLS LAST, priority LIMIT $3`,
      [ORG_ID, types, LIMIT],
    );
    const out: QueueItem[] = [];
    // 会签确认的操作对象是待决职能会签节点（按 seq 取首个），前端据此直接打开「会签决定」。
    const quotIds = rows.filter((r) => r.queue_type === 'countersign').map((r) => Number(r.ref_id));
    const nodeByQuot = new Map<number, number>();
    if (quotIds.length > 0) {
      const { rows: ns } = await appPool.query(
        `SELECT DISTINCT ON (quotation_id) quotation_id, id
           FROM approval_node
          WHERE org_id=$1 AND node_kind='countersign' AND status='pending' AND quotation_id = ANY($2::bigint[])
          ORDER BY quotation_id, seq, id`,
        [ORG_ID, quotIds],
      );
      for (const n of ns) nodeByQuot.set(Number(n.quotation_id), Number(n.id));
    }
    for (const r of rows) {
      const due = r.due_at ? new Date(r.due_at) : null;
      const remaining = await this.remaining(cal, due);
      const cfgName = names?.get(r.queue_type);
      const cfgTarget = targets?.get(r.queue_type);
      out.push({
        kind: r.queue_type,
        refType: r.ref_type,
        refId: Number(r.ref_id),
        title: `${cfgName ?? cn(QUEUE_TYPE_CN, r.queue_type)}（${cn(REF_TYPE_CN, r.ref_type)} #${r.ref_id}）`,
        dueAt: due ? due.toISOString() : null,
        remainingWorkHours: remaining,
        alert: classifyCountdown(remaining),
        reason: r.reason,
        opRef: nodeByQuot.get(Number(r.ref_id)) ?? null,
        target: cfgTarget
          ? cfgTarget.to
            ? { ...cfgTarget, ...(r.queue_type === 'countersign' && nodeByQuot.get(Number(r.ref_id)) ? { fill: { id: nodeByQuot.get(Number(r.ref_id))! } } : {}) }
            : null
          : undefined,
      });
    }
    return out;
  }

  private async marketingAlerts(cal: Calendar): Promise<QueueItem[]> {
    const { rows } = await appPool.query(
      `SELECT i.id, i.level, i.funnel_stage, i.sla_due_at
         FROM inquiry i
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active' AND i.sla_due_at IS NOT NULL
          AND i.sla_due_at < now() + interval '4 hour'
          -- 首响未执行才提示：S1–S4 全量，加上 S5 商机跟进里仍停在 S5-1 首响环节的
          AND (i.funnel_stage IN ('S1','S2','S3','S4')
               OR (i.funnel_stage='S5' AND COALESCE(i.funnel_sub_stage,'S5-1')='S5-1'))
        ORDER BY i.sla_due_at LIMIT $2`,
      [ORG_ID, LIMIT],
    );
    const out: QueueItem[] = [];
    for (const r of rows) {
      const remaining = await this.remaining(cal, new Date(r.sla_due_at));
      out.push({
        kind: 'first_response_sla',
        refType: 'inquiry',
        refId: Number(r.id),
        title: `首响超时预警 #${r.id}（${levelCn(r.level)}，阈值 ${firstResponseSlaWorkHours(r.level)} 工作小时）`,
        level: r.level,
        stage: r.funnel_stage,
        dueAt: new Date(r.sla_due_at).toISOString(),
        remainingWorkHours: remaining,
        alert: classifyCountdown(remaining),
      });
    }
    return out;
  }

  /** 异常区（M1-01-02 / M1-02-03）：scope=sources 采集源、outbox 出站事件、all 两者。 */
  private async collectionAnomalies(scope: 'all' | 'sources' | 'outbox' = 'all'): Promise<AnomalyItem[]> {
    const { rows } = await appPool.query(
      `SELECT id, channel_type, label, health, last_pull_at FROM collection_source
        WHERE org_id=$1 AND deleted_at IS NULL AND health<>'ok' ORDER BY updated_at DESC LIMIT $2`,
      [ORG_ID, LIMIT],
    );
    const sources: AnomalyItem[] = scope === 'outbox' ? [] : rows.map((r) => ({
      kind: 'collection' as const,
      refId: Number(r.id),
      label: String(r.label),
      status: r.health,
      lastAt: r.last_pull_at ? new Date(r.last_pull_at).toISOString() : null,
    }));
    const { rows: ob } = await appPool.query(
      `SELECT id, topic, status, attempts, last_error, created_at FROM outbox_event
        WHERE org_id=$1 AND status IN ('failed','dead') ORDER BY created_at DESC LIMIT $2`,
      [ORG_ID, LIMIT],
    );
    const outbox: AnomalyItem[] = ob.map((r) => ({
      kind: 'outbox' as const,
      refId: Number(r.id),
      label: cn(TOPIC_CN, r.topic),
      status: r.status,
      lastAt: new Date(r.created_at).toISOString(),
      detail: r.last_error,
    }));
    return [...sources, ...outbox];
  }

  /**
   * 规则提示（M1-01-04 / M1-02-04）：本线运营相关规则全量显示。
   * 读 compliance_rule 生效版本 + 各配置表现状，未落库项回落领域默认阈值；
   * link 仅对可见 M6/M9 的角色下发（一线岗与主管只读展示，不给死链）。
   */
  private async ruleHints(view: WorkbenchView, roles: string[]): Promise<RuleHint[]> {
    const canLink = hasRole(FULL_ACCESS_ROLES, roles) || roles.includes('marketing_manager') || roles.includes('sales_manager');
    const link = (to: string): string | undefined => (canLink ? to : undefined);
    const { rows: cr } = await appPool.query(
      `SELECT code, version, config FROM compliance_rule WHERE org_id=$1 AND active`,
      [ORG_ID],
    );
    const rule = new Map<string, { version: number; config: Record<string, unknown> }>(
      cr.map((r) => [String(r.code), { version: Number(r.version), config: (r.config ?? {}) as Record<string, unknown> }]),
    );
    const cf = rule.get('collection_filter');
    const dc = rule.get('diligence_channel');
    const { rows: cnt } = await appPool.query(
      `SELECT
         (SELECT count(*) FROM assign_rule WHERE org_id=$1 AND deleted_at IS NULL AND enabled)::int AS assign_rules,
         (SELECT count(*) FROM work_calendar WHERE org_id=$1 AND deleted_at IS NULL AND day_type='work')::int AS work_days,
         (SELECT count(*) FROM agent_policy WHERE org_id=$1 AND deleted_at IS NULL AND active)::int AS agent_policies,
         (SELECT count(*) FROM risk_gate_config WHERE org_id=$1 AND deleted_at IS NULL AND active)::int AS risk_gates`,
      [ORG_ID],
    );
    const c = cnt[0] ?? {};
    const stageSummary = StageTimeoutService.summarize(await this.stageRules());
    // M6-02 查重归一生效规则（未注入/未配置回落领域默认），供市场工作台规则总览展示
    const dedupRule = await this.dedupRules?.rules();
    // M6-05 分派与公私海生效规则（合并页，未注入/未配置回落领域默认）
    const assignRule = await this.assignRules?.rules();
    const sla: RuleHint[] = [
      { key: 'first_response', label: '首响时限', value: 'A 级 ≤4 工作小时 / 其余 ≤24 工作小时', link: link('/app/M6/sla-rule') },
      { key: 'review', label: '人工复核与升级时限', value: `≤${ESCALATE_DUE_WORK_HOURS} 工作小时`, link: link('/app/M6/sla-rule') },
      { key: 'stage_complete', label: '阶段完成时间', value: stageSummary.complete, link: link('/app/M6/sla-rule') },
      { key: 'stage_warn', label: '阶段预警时间', value: stageSummary.warn, link: link('/app/M6/sla-rule') },
      { key: 'calendar', label: '工作日历', value: `已维护 ${Number(c.work_days ?? 0)} 个工作日（唯一 SLA 计时基准）`, link: link('/app/M6/calendar') },
    ];
    if (view === 'marketing')
      return [
        {
          key: 'collection_filter',
          label: '采集过滤规则',
          value: cf
            ? `已生效 v${cf.version}（目标国 ${arrLen(cf.config.targetCountries)} / 剔除国 ${arrLen(cf.config.excludedCountries)}）`
            : '未配置（回落领域默认阈值）',
          link: link('/app/M6/collection'),
        },
        {
          key: 'dedup',
          label: '查重归一规则',
          value: dedupRule
            ? `强键加权归一；客户窗口 ${dedupRule.customerWindowDays} 天 / 同单窗口 ${dedupRule.dealWindowDays} 天 / 合并线 ${dedupRule.mergeThreshold} / 自动合并 ${dedupRule.autoMerge ? '开' : '关'}`
            : '强键加权归一（邮箱/电话/公司名/域名，未注入回落领域默认）',
          link: link('/app/M6/dedup'),
        },
        { key: 'assign', label: '分派规则', value: assignRule ? `${Number(c.assign_rules ?? 0)} 条定向启用；认领上限 ${assignRule.defaultClaimCap} / 保护期 ${assignRule.protectionNewDays} 自然日（未命中兜底入公海）` : `${Number(c.assign_rules ?? 0)} 条启用，未命中兜底入公海`, link: link('/app/M6/assign-rule') },
        ...sla,
      ];
    if (view === 'sales')
      return [
        { key: 'protection', label: '公海保护期', value: assignRule ? `新分配 ${assignRule.protectionNewDays} 天 / 已联系 ${assignRule.protectionContactedDays} 天 / 有商机 ${assignRule.protectionOpportunityDays} 天（自然日）` : '新分配 7 天 / 已联系 30 天 / 有商机 60 天（自然日）', link: link('/app/M6/assign-rule') },
        { key: 'claim_release', label: '领取未首触', value: assignRule ? `${assignRule.claimFirstTouchHours} 自然小时未首触自动释放，回收前 ${assignRule.recycleReminderHours} 小时提醒` : '48 自然小时未首触自动释放，回收前 24 小时提醒', link: link('/app/M6/assign-rule') },
        { key: 'delegation', label: '越归属发件授权', value: '收件客户归属须=发件人，越权执行前拦截；例外授权在「审批与委托规则」（M6-10）的委托事项登记，停用即恢复拦截', link: link('/app/M6/approval-delegation') },
        {
          key: 'diligence_channel',
          label: '分渠道背调',
          value: dc ? `已生效 v${dc.version}（${Object.keys(dc.config).length} 个渠道方案）` : '未配置（回落领域默认方案）',
          link: link('/app/M6/diligence-rule'),
        },
        ...sla,
      ];
    return [
      { key: 'dlq', label: '摆渡/事件失败', value: 'failed/dead 入待处理任务，DLQ 人工处置', link: link('/app/M9/ferry') },
      { key: 'agent_policy', label: '智能体护栏', value: `${Number(c.agent_policies ?? 0)} 条生效策略`, link: link('/app/M9/guardrail') },
      { key: 'risk_gate', label: '风控闸门', value: `${Number(c.risk_gates ?? 0)} 套生效阈值（保存前跑通测试集才生效）`, link: link('/app/M6/risk') },
      ...sla.slice(0, 2),
    ];
  }

  /**
   * 提交上级 / 提交系统管理员（M1-01-06 / M1-02-06）：落 review_queue 未闭环待处理，时限 ≤4 工作小时。
   * leader → assigned_role = upperRole(本人角色)：一线落主管、主管落部门经理，本线到顶回落 gm→owner；
   * admin  → assigned_role = system_admin（采集 / 出站 / 背调等系统运行异常的运维通道）。
   * 承接人优先取我的直接上级中持有该角色的账号，取不到则留 assigned_role 由该角色岗位认领。
   * 幂等：同一提交人对同一对象的同类升级未闭环时不重复落单。
   */
  async escalate(input: EscalateInput, actor: Actor): Promise<EscalateResult> {
    const refType = input.refType ?? 'inquiry';
    const refId = Number(input.refId);
    if (!Number.isInteger(refId) || refId <= 0) throw new BadRequestException('缺少关联对象编号');
    if (!ESCALATE_REF_TYPES.includes(refType)) {
      throw new BadRequestException(`不支持的关联对象类型：${refType}`);
    }
    const reason = String(input.reason ?? '').trim();
    if (!reason) throw new BadRequestException('请填写提交说明');
    // M6-10 台账（唯一定义入口）：「提交上级升级审批」被停用 → 本环节跳过，不再受理提交上级
    //   （宁拦不建无人接手的僵尸待办），并出告警留痕。
    if (this.registry && (await this.registry.actionFor('escalation.chain')) === 'skip') {
      this.logger.warn(JSON.stringify({ event: 'workbench_escalate_gate_skipped', by: actor.userId, refType, refId, enforcerKey: 'escalation.chain' }));
      throw new BadRequestException('「提交上级」环节已在审批台账（M6-10）停用，本次不受理提交上级，请按本人权限直接下结论');
    }
    const isAdmin = input.kind === 'admin';
    const assignedRole = isAdmin ? ESCALATION_ADMIN_ROLE : upperRole(actor.roles);
    if (!assignedRole) throw new BadRequestException('已在审批链顶，无需提交上级');
    const queueType = isAdmin ? 'escalate_admin' : 'escalate_leader';
    const { rows: dup } = await appPool.query(
      `SELECT id, assigned_user_id, due_at FROM review_queue
        WHERE org_id=$1 AND queue_type=$2 AND ref_type=$3 AND ref_id=$4 AND submitted_by_user_id=$5 AND closed_at IS NULL
        LIMIT 1`,
      [ORG_ID, queueType, refType, refId, actor.userId],
    );
    if (dup.length > 0) {
      const d = dup[0];
      return {
        queueId: Number(d.id),
        queueType,
        assignedRole,
        assignedUserId: d.assigned_user_id != null ? Number(d.assigned_user_id) : null,
        dueAt: d.due_at ? new Date(d.due_at).toISOString() : null,
      };
    }
    // 承接人：先查我的直接上级，在该上级持有的角色里取目标角色；否则退化到任一持该角色的在岗账号。
    const { rows: up } = await appPool.query(`SELECT manager_user_id FROM icap_user WHERE org_id=$1 AND id=$2`, [ORG_ID, actor.userId]);
    const managerId = up[0]?.manager_user_id != null ? Number(up[0].manager_user_id) : null;
    const { rows: holders } = await appPool.query(
      `SELECT u.id
         FROM icap_user u
         JOIN icap_user_role ur ON ur.org_id = u.org_id AND ur.user_id = u.id
        WHERE ur.org_id=$1 AND ur.role_code=$2 AND u.status='active' AND u.deleted_at IS NULL AND u.id <> $3
        ORDER BY (u.id IS NOT DISTINCT FROM $4::bigint) DESC, u.id LIMIT 1`,
      [ORG_ID, assignedRole, actor.userId, managerId],
    );
    const assignedUserId = holders.length > 0 ? Number(holders[0]?.id) : null;
    const { deadline } = await this.cal.computeDeadline(new Date(), ESCALATE_DUE_WORK_HOURS);
    const { rows: ins } = await appPool.query(
      `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, assigned_role, assigned_user_id,
                                submitted_by_user_id, reason, due_at)
       VALUES ($1,$2,$3,$4,3,$5,$6,$7,$8,$9) RETURNING id`,
      [ORG_ID, queueType, refType, refId, assignedRole, assignedUserId, actor.userId, reason, deadline],
    );
    const queueId = Number(ins[0]?.id ?? 0);
    // 提交上级 / 异常上报审核 → 飞书提醒当事人（指定承接人/上级角色 + 受托人；排除提交人；命中幂等 dup 不重复发）
    if (this.feishu && queueId > 0) {
      await this.feishu.notifyReviewQueueTask(queueId, {
        title: isAdmin ? '异常上报审核提醒：有系统运行异常上报待您审核处理' : '升级审核提醒：您有新的提交上级事项待审批',
        enforcerKey: 'escalation.chain',
        link: isAdmin ? '/app/M1/today-admin' : '/app/M1/today-sales',
      });
    }
    this.logger.log(
      JSON.stringify({ event: 'workbench_escalate', queueType, refType, refId, assignedRole, assignedUserId, by: actor.userId }),
    );
    return {
      queueId: Number(ins[0]?.id ?? 0),
      queueType,
      assignedRole,
      assignedUserId,
      dueAt: deadline ? deadline.toISOString() : null,
    };
  }

  /**
   * 数据拉取异常重试（M1-01-02，幂等）：仅把 outbox failed/dead 事件重置为 pending 交 relay 重投。
   * 非 failed/dead 状态 → 无操作（幂等，不产生重复投递）。
   */
  async retryAnomaly(refId: number): Promise<{ refId: number; retried: boolean; status: string }> {
    const { rows } = await appPool.query(`SELECT id, status FROM outbox_event WHERE org_id=$1 AND id=$2`, [ORG_ID, refId]);
    if (rows.length === 0) throw new NotFoundException(`outbox_event ${refId} 不存在`);
    const cur = rows[0].status as string;
    if (cur !== 'failed' && cur !== 'dead') return { refId, retried: false, status: cur };
    await appPool.query(`UPDATE outbox_event SET status='pending', last_error=NULL WHERE org_id=$1 AND id=$2 AND status IN ('failed','dead')`, [ORG_ID, refId]);
    this.logger.log(JSON.stringify({ event: 'workbench_retry', refId, from: cur, to: 'pending' }));
    return { refId, retried: true, status: 'pending' };
  }

  /** 采集源健康回写（手动重连后运营置 ok；幂等）。 */
  async markSourceRecovered(sourceId: number, health: 'ok' | 'degraded' | 'down'): Promise<{ sourceId: number; health: string }> {
    if (!['ok', 'degraded', 'down'].includes(health)) throw new BadRequestException('非法 health');
    const { rowCount } = await appPool.query(`UPDATE collection_source SET health=$2, updated_at=now() WHERE org_id=$1 AND id=$3 AND deleted_at IS NULL`, [
      ORG_ID,
      health,
      sourceId,
    ]);
    if (!rowCount) throw new NotFoundException(`collection_source ${sourceId} 不存在`);
    return { sourceId, health };
  }

  /**
   * 手动刷新询盘采集（M1-01-05）：对启用中的「询盘采集」数据源逐个主动拉取（同样过三道关，不绕过查重/过滤）。
   * 给定 sourceId 只刷一个源，未给定则刷全部；单源失败不影响其余，凭据缺失如实回 degraded，不谎报成功。
   */
  async refreshCollection(sourceId?: number): Promise<{
    ingested: number;
    degraded: number;
    sources: { sourceId: number; channel: string; ingested: number; degraded: boolean; errors: string[] }[];
  }> {
    const { rows } = await appPool.query(
      `SELECT id, channel_type FROM collection_source
        WHERE org_id=$1 AND deleted_at IS NULL AND enabled AND 'inquiry_collect' = ANY(scenarios)
          AND ($2::bigint IS NULL OR id=$2)
        ORDER BY id`,
      [ORG_ID, Number.isFinite(Number(sourceId)) && Number(sourceId) > 0 ? Number(sourceId) : null],
    );
    if (rows.length === 0) {
      throw new NotFoundException(sourceId ? `采集数据源 #${sourceId} 不存在或不可用` : '无可刷新的采集数据源');
    }
    const sources: { sourceId: number; channel: string; ingested: number; degraded: boolean; errors: string[] }[] = [];
    for (const r of rows) {
      const id = Number(r.id);
      const channel = String(r.channel_type);
      try {
        const res = await this.ingest.pullChannel(channel as Channel, id);
        sources.push({ sourceId: id, channel, ingested: res.ingested, degraded: res.degraded, errors: res.errors });
      } catch (e) {
        sources.push({ sourceId: id, channel, ingested: 0, degraded: true, errors: [(e as Error).message] });
      }
    }
    const ingested = sources.reduce((n, s) => n + s.ingested, 0);
    const degraded = sources.filter((s) => s.degraded).length;
    this.logger.log(JSON.stringify({ event: 'workbench_collect', targets: sources.length, ingested, degraded, by: sourceId ?? 'all' }));
    return { ingested, degraded, sources };
  }
}

async function diffWorkHoursAsync(cal: Calendar, from: Date, to: Date): Promise<number> {
  return diffWorkHours(cal, from, to, [], 'all');
}

function worseAlert(a: AlertLevel, b: AlertLevel): AlertLevel {
  const rank: Record<AlertLevel, number> = { ok: 0, yellow: 1, red: 2, breached: 3 };
  return rank[a] >= rank[b] ? a : b;
}

/** 同类型同对象去重（配置驱动待办与原生队列可能重叠）。 */
function dedupe(items: QueueItem[]): QueueItem[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = `${i.kind}|${i.refType}|${i.refId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const arrLen = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

// 复核队列类型的业务线归属：三道关类市市场线，背调/草稿/会签/回收属销售线。
const REVIEW_TYPE_LINE: Record<string, 'marketing' | 'sales'> = {
  low_confidence_triage: 'marketing',
  dedup_review: 'marketing',
  missing_elements: 'marketing',
  reject_appeal: 'marketing',
  region_review: 'marketing',
  level_fix: 'marketing',
  diligence_review: 'sales',
  draft_review: 'sales',
  countersign: 'sales',
  recycle_confirm: 'sales',
};

/** 配置驱动业务归属的业务线（决定它出现在哪个部门工作台）；未知取 both（两工作台并列）。 */
function taskLine(sourceKind: string, sourceRef: string): 'marketing' | 'sales' | 'both' {
  if (sourceKind === 'approval_node') return 'sales'; // 报价审批链属销售线
  if (sourceKind === 'review_queue') return REVIEW_TYPE_LINE[sourceRef] ?? 'both';
  return 'both';
}

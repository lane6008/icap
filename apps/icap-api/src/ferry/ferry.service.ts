// 跨境摆渡控制面（WP-10 / M9-02）。权威状态落广州 ICAP_pg（ferry_task）；
// OSS CRR（去程 tasks/ → 新加坡；回程 results·meta·shots/ → 广州）+ HTTPS 回调（mTLS+HMAC+IP 白名单+限流）。
// 本阶段：通道口径落 icap_setting(key='ferry.channel')（M9-02 配置页），真实 OSS/MNS 资源到位前只登记不放行真实数据出境（dataOrigin=sample）；回调可内网桩。绝不静默放行 PII / 复制回环。
import { BadRequestException, ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import {
  buildExportManifest,
  buildFerryProbeTaskId,
  buildFerryTaskId,
  canTransition,
  DEFAULT_SOURCE_SCENARIOS,
  evaluateCrossBorderGate,
  FERRY_ALL_SECRET_KEYS,
  FERRY_CHANNEL_SETTING_KEY,
  ferryChannelSummary,
  FERRY_PROBE_PREFIX,
  FERRY_SCENARIO_PREFIX,
  isFerryDirection,
  isFerryScenario,
  isBlankConfigValue,
  isLoopSafe,
  maskConfigValue,
  mergeSourceConfig,
  normalizeFerryChannel,
  requiresCrossBorderFerry,
  requiresLiveGate,
  scenarioLabelsOf,
  SCENARIO_LABELS,
  validateFerryChannel,
  validateScenarioTrigger,
  type CrossBorderAttestation,
  type ExportManifestItem,
  type FerryChannelConfig,
  type FerryDirection,
  type FerryScenario,
  type FerryStatus,
  type TriggerMode,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
// 回调安全：新加坡固定出口 IP 白名单 / 时间戳防重放窗口（自然毫秒，避开裸常量集）。HMAC 密钥优先取通道配置，回落 env（便于轮换）。
const CALLBACK_IP_ALLOWLIST = (process.env.FERRY_CALLBACK_IPS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const REPLAY_WINDOW_MS = 300_000; // 5 分钟
// eslint-disable-next-line icap/no-raw-time-constants -- 单位换算（秒→毫秒），通道配置以自然秒录入，非工作日历 SLA 计时
const MS_PER_SECOND = 1000;
// eslint-disable-next-line icap/no-raw-time-constants -- 限流按自然分钟窗口统计（rateLimitPerMin），非工作日历 SLA 计时
const RATE_WINDOW_MS = 60 * MS_PER_SECOND;
/** 通道配置进程内缓存有效期（毫秒）：worker 高频领取不必每请一次读库，改配置后最迟该时长生效。 */
const CHANNEL_TTL_MS = 30_000;

/**
 * 采集任务的幂等时间戳（分钟粒度，UTC 紧凑形 yyyymmddHHMM）。
 * 同一数据源同一分钟内的重复发起会算出同一 task_id → 天然去重，不需额外防重表。
 */
function minuteStamp(d: Date = new Date()): string {
  return d.toISOString().slice(0, 16).replace(/[-:T]/g, '');
}

/** 回调校验策略（通道配置覆盖 env 缺省；抽出后 verifyCallback 保持同步，避免未 await 的异步抛出逃逸）。 */
export interface FerryCallbackPolicy {
  secret: string;
  ipAllowlist: string[];
  replayWindowMs: number;
  rateLimitPerMin: number;
}

export interface EnqueueInput {
  taskId: string;
  direction: FerryDirection;
  prefix: string;
  sourceRegion?: string;
  destRegion?: string;
  manifest?: ExportManifestItem[];
  maxAttempts?: number;
  /** 数据源：'real'（真实客户数据，受 WP-17 上线门禁约束）| 'sample'（脱敏样本联调）。缺省取通道配置的默认口径。 */
  dataOrigin?: 'real' | 'sample';
  /** 业务场景：询盘数据采集 / 背调采集（缺省按询盘采集入库，兼容历史调用与 worker 直传）。 */
  scenario?: FerryScenario;
  /** 触发方式：auto=调度器定时入队 / manual=人工单次发起（背调场景只允许 manual）。 */
  triggerMode?: TriggerMode;
  /** 关联数据源（collection_source.id）；批量/混合任务可不落单源。 */
  sourceId?: number | null;
  /** 本次出境目标条数（背调=选定主体数，询盘=待采集目标数）。 */
  targetCount?: number;
}

@Injectable()
export class FerryService {
  private readonly logger = new Logger('ferry');
  // 轻量限流（本阶段进程内计数，生产替换为 Redis 令牌桶）
  private readonly rate = { windowStart: 0, count: 0 };
  // 通道配置缓存（租约/重试/回调策略取自此，改配置后 CHANNEL_TTL_MS 内生效）
  private channelCache: { at: number; cfg: FerryChannelConfig } | null = null;

  /** 读取通道配置原文（icap_setting 单行，含明文敏感项，仅供服务端内部使用，绝不直接出接口）。 */
  async #readChannelRaw(): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(
      `SELECT value FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`,
      [ORG_ID, FERRY_CHANNEL_SETTING_KEY],
    );
    return (rows[0]?.value ?? {}) as Record<string, unknown>;
  }

  /** 通道配置（归一化 + 缓存），供租约时长/重试上限/回调策略等调度参数取值。 */
  async #channel(): Promise<FerryChannelConfig> {
    const now = Date.now();
    if (this.channelCache && now - this.channelCache.at < CHANNEL_TTL_MS) return this.channelCache.cfg;
    const cfg = normalizeFerryChannel(await this.#readChannelRaw());
    this.channelCache = { at: now, cfg };
    return cfg;
  }

  /** 入队：防环（前缀须属本方向）+ 出境清单最小化 + 100% 入审计。同 task_id+attempt 幂等不重复入库。 */
  async enqueue(
    input: EnqueueInput,
  ): Promise<{ id: number; allowed: ExportManifestItem[]; blocked: number; dedup: boolean }> {
    if (!input.taskId) throw new BadRequestException('taskId 必填');
    if (!isFerryDirection(input.direction)) throw new BadRequestException(`非法方向：${String(input.direction)}`);
    const channel = await this.#channel();
    // 未显式指定时取通道配置的默认口径（real 仍受门禁拦下）。
    const dataOrigin = input.dataOrigin ?? channel.dataOrigin;
    // 上线门禁（WP-17）：真实客户数据跨境须 PIA 已出具 + 出境路径已确认 + 法定路径三选一，否则拒绝（不静默放行）。
    if (requiresLiveGate(dataOrigin)) {
      const gate = await this.#loadGate();
      if (!gate.allowed) {
        throw new ForbiddenException({ code: 'CROSSBORDER_GATE_CLOSED', message: `真实数据跨境链路未启用：${gate.reasons.join('；')}` });
      }
    }
    if (!isLoopSafe(input.direction, input.prefix)) {
      // 前缀与方向不符 → 疑似 CRR 复制回环，拒绝（不静默放行）
      throw new BadRequestException({ code: 'LOOP_OR_PREFIX', message: `前缀 ${input.prefix} 与方向 ${input.direction} 不符（防环）` });
    }
    const { allowed, blocked } = buildExportManifest(input.manifest ?? []);
    const traceId = randomUUID();
    const scenario = input.scenario ?? 'inquiry_collect';
    const triggerMode = input.triggerMode ?? 'manual';
    const inserted = await tx(async (q) => {
      const r = await q(
        `INSERT INTO ferry_task (org_id, task_id, attempt, direction, prefix, source_region, dest_region, status, manifest, max_attempts, trace_id,
                                 scenario, trigger_mode, source_id, target_count)
         VALUES ($1,$2,0,$3,$4,$5,$6,'pending',$7::jsonb,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (org_id, task_id, attempt) DO NOTHING
         RETURNING id`,
        [
          ORG_ID,
          input.taskId,
          input.direction,
          input.prefix,
          input.sourceRegion ?? 'cn',
          input.destRegion ?? 'sg',
          JSON.stringify(allowed),
          input.maxAttempts ?? channel.maxAttempts,
          traceId,
          scenario,
          triggerMode,
          input.sourceId ?? null,
          input.targetCount ?? allowed.length,
        ],
      );
      if (r.rows.length === 0) {
        const ex = await q(`SELECT id FROM ferry_task WHERE org_id=$1 AND task_id=$2 AND attempt=0`, [ORG_ID, input.taskId]);
        return { id: Number(ex.rows[0]?.id ?? 0), dedup: true };
      }
      return { id: Number(r.rows[0].id), dedup: false };
    });
    // 出境清单 100% 入审计（仅追加）
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, intent, tool_id, authz, payload)
       VALUES ($1,$2,'system','cross_border_export','ferry.export','allow',$3::jsonb)`,
      [
        ORG_ID,
        traceId,
        JSON.stringify({
          taskId: input.taskId,
          direction: input.direction,
          scenario,
          triggerMode,
          sourceId: input.sourceId ?? null,
          targetCount: input.targetCount ?? allowed.length,
          allowed,
          blockedCount: blocked.length,
          blocked,
        }),
      ],
    );
    this.logger.log(JSON.stringify({ event: 'ferry_enqueue', taskId: input.taskId, direction: input.direction, scenario, triggerMode, allowed: allowed.length, blocked: blocked.length, dedup: inserted.dedup }));
    return { id: inserted.id, allowed, blocked: blocked.length, dedup: inserted.dedup };
  }

  /** 读取数据源登记行（摆渡侧只需场景关联与启用状态，不取 config 凭据）。 */
  async #loadSource(sourceId: number): Promise<{ id: number; channel_type: string; label: string; region: string; enabled: boolean; scenarios: string[] } | null> {
    const { rows } = await appPool.query(
      `SELECT id, channel_type, label, region, enabled, scenarios
         FROM collection_source WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL LIMIT 1`,
      [ORG_ID, sourceId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: Number(r.id),
      channel_type: String(r.channel_type),
      label: String(r.label),
      region: String(r.region),
      enabled: Boolean(r.enabled),
      scenarios: Array.isArray(r.scenarios) ? (r.scenarios as string[]) : [...DEFAULT_SOURCE_SCENARIOS],
    };
  }

  /**
   * 场景化采集入队（只给系统内部调用：定时调度器自动入队、背调取证联动入队），界面不再提供人工发起入口。
   * 本方法只判「该源能不能用于此场景 + 触发方式是否被允许 + 源是否属境外前置区 + 去程前缀按场景分流 + task_id 幂等」；
   * 上线门禁 / 防环 / 出境最小化 / 审计 统一在 enqueue 内把关，不在此重复实现。
   * task_id 幂等窗为分钟粒度：同一数据源同一分钟重复入队只产生一条任务。
   */
  async enqueueCollect(input: {
    sourceId: number;
    scenario: string;
    triggerMode: string;
    targets?: ExportManifestItem[];
    dataOrigin?: 'real' | 'sample';
    /** 幂等粒度覆盖：不传则按数据源（分钟窗）；传报告级标识则一份报告一条任务。 */
    scope?: string | number;
  }): Promise<{ taskId: string; id: number; scenario: FerryScenario; allowed: number; blocked: number; dedup: boolean }> {
    const errs = validateScenarioTrigger(input.scenario, input.triggerMode);
    if (errs.length > 0) throw new BadRequestException({ code: 'FERRY_SCENARIO_INVALID', message: errs.join('；') });
    const scenario = input.scenario as FerryScenario;
    const triggerMode = input.triggerMode as TriggerMode;
    const src = await this.#loadSource(Number(input.sourceId));
    if (!src) {
      throw new BadRequestException({ code: 'SOURCE_NOT_FOUND', message: `数据源不存在：${String(input.sourceId)}` });
    }
    if (!src.enabled) {
      throw new BadRequestException({ code: 'SOURCE_DISABLED', message: `数据源「${src.label}」已停用，不可发起摆渡采集` });
    }
    if (!src.scenarios.includes(scenario)) {
      throw new BadRequestException({
        code: 'SOURCE_SCENARIO_MISMATCH',
        message: `数据源「${src.label}」未关联「${SCENARIO_LABELS[scenario]}」场景（当前：${scenarioLabelsOf(src.scenarios)}）`,
      });
    }
    // 地域收口：只有新加坡前置区（sg）的源存在出境语义。境内（cn）源本地直连、数据直接落广州，
    // 入队摆渡无意义且会污染任务台账，故在此硬拦（前端已按 region 隐藏入口，此处防绕过直调接口）。
    if (!requiresCrossBorderFerry(src.region)) {
      throw new BadRequestException({
        code: 'SOURCE_REGION_MISMATCH',
        message: `数据源「${src.label}」位于${src.region === 'cn' ? '广州（境内本地直连）' : src.region}，不涉及跨境摆渡，不可入队采集任务`,
      });
    }
    const targets = Array.isArray(input.targets) ? input.targets : [];
    const taskId = buildFerryTaskId(scenario, input.scope ?? src.id, minuteStamp());
    const res = await this.enqueue({
      taskId,
      direction: 'outbound',
      prefix: FERRY_SCENARIO_PREFIX[scenario],
      sourceRegion: 'cn',
      destRegion: 'sg',
      manifest: targets,
      scenario,
      triggerMode,
      sourceId: src.id,
      targetCount: targets.length,
      dataOrigin: input.dataOrigin,
    });
    return { taskId, id: res.id, scenario, allowed: res.allowed.length, blocked: res.blocked, dedup: res.dedup };
  }

  /**
   * 配置自测摆渡（M9-02「测试摆渡」）：管理员把通道配好后验证「入队 → OSS 去程 → worker 领取 → 回调回程」口径是否跑通，
   * 不是业务采集入口。三步：① 通道硬口径校验（不过即拒并回显原因，避免对着错配置白测）；
   * ② 目标必须是已启用的境外（region='sg'）源；③ 入队一条 `tasks/probe/` 去程探测任务。
   * 自测任务**强制 dataOrigin='sample' 且出境清单为空** → 不会把真实客户数据送出境外（也不受跨境上线门禁阻断）。
   * 就绪度缺项（凭据/CRR/IP 白名单未录）不拦，随 warnings 回传，用于页面提示「仅登记口径、尚未投递真实数据」。
   */
  async enqueueProbe(sourceId: number): Promise<{ taskId: string; id: number; ready: boolean; warnings: string[] }> {
    const raw = await this.#readChannelRaw();
    const errs = validateFerryChannel(raw);
    if (errs.length > 0) {
      throw new BadRequestException({ code: 'FERRY_CHANNEL_INVALID', message: `摆渡通道配置存在硬口径错误，请先修正再自测：${errs.join('；')}` });
    }
    const src = await this.#loadSource(Number(sourceId));
    if (!src) {
      throw new BadRequestException({ code: 'SOURCE_NOT_FOUND', message: `数据源不存在：${String(sourceId)}` });
    }
    if (!src.enabled) {
      throw new BadRequestException({ code: 'SOURCE_DISABLED', message: `数据源「${src.label}」已停用，无法自测摆渡通道` });
    }
    if (!requiresCrossBorderFerry(src.region)) {
      throw new BadRequestException({
        code: 'SOURCE_REGION_MISMATCH',
        message: `数据源「${src.label}」位于${src.region === 'cn' ? '广州（境内本地直连）' : src.region}，不涉及跨境摆渡，无需自测通道`,
      });
    }
    const taskId = buildFerryProbeTaskId(src.id, minuteStamp());
    const res = await this.enqueue({
      taskId,
      direction: 'outbound',
      prefix: FERRY_PROBE_PREFIX,
      sourceRegion: 'cn',
      destRegion: 'sg',
      manifest: [],
      scenario: 'inquiry_collect',
      triggerMode: 'manual',
      sourceId: src.id,
      targetCount: 0,
      dataOrigin: 'sample',
    });
    const gate = await this.#loadGate();
    const summary = ferryChannelSummary(normalizeFerryChannel(raw), gate);
    return { taskId, id: res.id, ready: summary.ready, warnings: summary.warnings };
  }

  /** worker 领取（租约 + 心跳 TTL）：pending / 租约过期的 running / 可重试 failed → running。可按 taskId/direction 精确领取。 */
  async claimNext(workerId: string, opts: { taskId?: string; direction?: FerryDirection } = {}): Promise<{ taskId: string; attempt: number; direction: FerryDirection } | null> {
    const leaseSec = (await this.#channel()).leaseTtlSec;
    return tx(async (q) => {
      const r = await q(
        `SELECT id, task_id, attempt, direction, status FROM ferry_task
          WHERE org_id=$1 AND (
            status='pending'
            OR (status='running' AND lease_until < now())
            OR (status='failed' AND attempts < max_attempts)
          )
          AND ($2::text IS NULL OR task_id=$2)
          AND ($3::text IS NULL OR direction=$3)
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED LIMIT 1`,
        [ORG_ID, opts.taskId ?? null, opts.direction ?? null],
      );
      if (r.rows.length === 0) return null;
      const row = r.rows[0] as { id: number; task_id: string; attempt: number; direction: FerryDirection; status: FerryStatus };
      // 同一 task_id+attempt 行为一条逻辑任务；重试以 attempts 计数（幂等键不变），租约续期。
      await q(
        `UPDATE ferry_task SET status='running', lease_owner=$2, lease_until=now() + ($3 || ' seconds')::interval, heartbeat_at=now(), attempts=attempts+1, updated_at=now() WHERE org_id=$1 AND id=$4`,
        [ORG_ID, workerId, String(leaseSec), row.id],
      );
      return { taskId: row.task_id, attempt: row.attempt, direction: row.direction };
    });
  }

  /** 心跳续租（仅持有者）。 */
  async heartbeat(taskId: string, attempt: number, workerId: string): Promise<{ ok: boolean }> {
    const leaseSec = (await this.#channel()).leaseTtlSec;
    const { rowCount } = await appPool.query(
      `UPDATE ferry_task SET heartbeat_at=now(), lease_until=now() + ($4 || ' seconds')::interval, updated_at=now()
        WHERE org_id=$1 AND task_id=$2 AND attempt=$3 AND lease_owner=$5 AND status='running'`,
      [ORG_ID, taskId, attempt, String(leaseSec), workerId],
    );
    return { ok: !!rowCount };
  }

  /** 回传结果：running→success（终态）/→failed；failed 且 attempts 达上限→dead（DLQ）。迁移合法性由 domain 把关。 */
  async reportResult(taskId: string, attempt: number, status: 'success' | 'failed', error?: string): Promise<{ status: FerryStatus }> {
    const { rows } = await appPool.query(
      `SELECT id, status, attempts, max_attempts FROM ferry_task WHERE org_id=$1 AND task_id=$2 AND attempt=$3`,
      [ORG_ID, taskId, attempt],
    );
    if (rows.length === 0) throw new BadRequestException(`ferry_task ${taskId}#${attempt} 不存在`);
    const cur = rows[0] as { id: number; status: FerryStatus; attempts: number; max_attempts: number };
    if (!canTransition(cur.status, status)) throw new BadRequestException({ code: 'ILLEGAL_TRANSITION', message: `${cur.status}→${status} 非法` });
    const toDead = status === 'failed' && cur.attempts >= cur.max_attempts;
    const finalStatus: FerryStatus = toDead ? 'dead' : status;
    if (toDead && !canTransition('failed', 'dead')) throw new BadRequestException('DLQ 迁移非法');
    const isFinal = finalStatus === 'success' || finalStatus === 'dead';
    await appPool.query(
      `UPDATE ferry_task SET status=$2, dlq_reason=$3, completed_at=CASE WHEN $4::boolean THEN now() ELSE completed_at END, lease_owner=NULL, lease_until=NULL, updated_at=now() WHERE org_id=$1 AND id=$5`,
      [ORG_ID, finalStatus, toDead ? (error ?? 'max attempts exceeded → DLQ') : (status === 'failed' ? error ?? null : null), isFinal, cur.id],
    );
    this.logger.log(JSON.stringify({ event: 'ferry_result', taskId, attempt, finalStatus }));
    return { status: finalStatus };
  }

  /** DLQ 列表 + 一键重放（dead → pending，重置 attempts 供再调度；留痕）。 */
  async listDlq(limit = 50): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, task_id, attempt, direction, dlq_reason, created_at FROM ferry_task WHERE org_id=$1 AND status='dead' ORDER BY created_at DESC LIMIT $2`,
      [ORG_ID, limit],
    );
    return rows;
  }

  async requeue(dlqId: number, actorUserId: number): Promise<{ ok: boolean }> {
    const { rowCount } = await appPool.query(
      `UPDATE ferry_task SET status='pending', attempts=0, lease_owner=NULL, lease_until=NULL, dlq_reason=NULL, updated_at=now() WHERE org_id=$1 AND id=$2 AND status='dead'`,
      [ORG_ID, dlqId],
    );
    if (!rowCount) throw new BadRequestException(`DLQ 项 ${dlqId} 不存在或非 dead`);
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, payload)
       VALUES ($1,$2,'user',$3,'ferry_dlq_requeue','ferry.requeue','allow',$4::jsonb)`,
      [ORG_ID, randomUUID(), actorUserId, JSON.stringify({ dlqId })],
    );
    return { ok: true };
  }

  /** 回调校验策略：通道配置优先，未落配则回落 env（内网桩/首批联调阶段仍可只靠环境变量）。 */
  async callbackPolicy(): Promise<FerryCallbackPolicy> {
    const cfg = await this.#channel();
    return {
      secret: cfg.callbackSecret || (process.env.FERRY_CALLBACK_SECRET ?? ''),
      ipAllowlist: cfg.callbackIpAllowlist.length > 0 ? cfg.callbackIpAllowlist : CALLBACK_IP_ALLOWLIST,
      replayWindowMs: cfg.replayWindowSec * MS_PER_SECOND,
      rateLimitPerMin: cfg.rateLimitPerMin,
    };
  }

  /** HTTPS 回调安全校验：HMAC-SHA256 + 时间戳防重放 + IP 白名单 + 限流。传 policy 则按通道配置，否则回落 env 缺省。 */
  verifyCallback(params: {
    rawBody: string;
    signature?: string;
    timestamp?: string;
    ip?: string;
    policy?: FerryCallbackPolicy;
  }): { ok: true } {
    const p: FerryCallbackPolicy = params.policy ?? {
      secret: process.env.FERRY_CALLBACK_SECRET ?? '',
      ipAllowlist: CALLBACK_IP_ALLOWLIST,
      replayWindowMs: REPLAY_WINDOW_MS,
      rateLimitPerMin: 120,
    };
    // IP 白名单（配置非空才校验；未配置视为内网放行但仍需 HMAC）
    if (p.ipAllowlist.length > 0 && params.ip && !p.ipAllowlist.includes(params.ip)) {
      throw new UnauthorizedException({ code: 'CALLBACK_IP', message: '来源 IP 不在白名单' });
    }
    const ts = Number(params.timestamp ?? '0');
    const now = Date.now();
    if (!ts || Math.abs(now - ts) > p.replayWindowMs) {
      throw new UnauthorizedException({ code: 'CALLBACK_REPLAY', message: '时间戳缺失或超窗（防重放）' });
    }
    // 限流（自然分钟窗口，超限即拒；窗口滚动重置计数）
    if (now - this.rate.windowStart > RATE_WINDOW_MS) {
      this.rate.windowStart = now;
      this.rate.count = 0;
    }
    this.rate.count += 1;
    if (this.rate.count > p.rateLimitPerMin) throw new UnauthorizedException({ code: 'RATE_LIMIT', message: '回调限流' });
    // HMAC
    if (!p.secret) throw new UnauthorizedException({ code: 'NO_SECRET', message: '回调密钥未配置' });
    const expected = createHmac('sha256', p.secret).update(`${ts}.${params.rawBody}`).digest();
    const given = Buffer.from(params.signature ?? '', 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'HMAC 校验失败' });
    }
    return { ok: true };
  }

  /** 读取跨境门禁三要素（compliance_gate 单行）→ domain 判定。缺失视为关闭（不静默放行）。 */
  async #loadGate() {
    const { rows } = await appPool.query(
      `SELECT pia_approved, export_path_confirmed, lawful_basis FROM compliance_gate WHERE org_id=$1 LIMIT 1`,
      [ORG_ID],
    );
    const a: CrossBorderAttestation = {
      piaApproved: Boolean(rows[0]?.pia_approved),
      exportPathConfirmed: Boolean(rows[0]?.export_path_confirmed),
      lawfulBasis: (rows[0]?.lawful_basis as CrossBorderAttestation['lawfulBasis']) ?? null,
    };
    return evaluateCrossBorderGate(a);
  }

  /** 供自检：近 24h 摆渡延迟/失败聚合（M1-03-03 运营指标）。 */
  async stats(): Promise<{ pending: number; running: number; success: number; failed: number; dead: number }> {
    const { rows } = await appPool.query(
      `SELECT
         count(*) FILTER (WHERE status='pending')::int AS pending,
         count(*) FILTER (WHERE status='running')::int AS running,
         count(*) FILTER (WHERE status='success')::int AS success,
         count(*) FILTER (WHERE status='failed')::int AS failed,
         count(*) FILTER (WHERE status='dead')::int AS dead
       FROM ferry_task WHERE org_id=$1`,
      [ORG_ID],
    );
    return rows[0] ?? { pending: 0, running: 0, success: 0, failed: 0, dead: 0 };
  }

  /**
   * 摆渡任务全量列表（M9-02 管理面）：可按状态/方向/任务编号（模糊）过滤，附租约过期与出境条数派生列。
   * 权威状态永远在广州主库 ferry_task，本接口只读不改进状态。
   */
  async listTasks(
    opts: { status?: string; direction?: string; taskId?: string; scenario?: string; limit?: number; offset?: number } = {},
  ): Promise<unknown[]> {
    const limit = Math.min(Math.max(Number(opts.limit ?? 50) || 50, 1), 200);
    const offset = Math.max(Number(opts.offset ?? 0) || 0, 0);
    const { rows } = await appPool.query(
      `SELECT id, task_id, attempt, direction, prefix, source_region, dest_region, status,
              scenario, trigger_mode, source_id, target_count,
              lease_owner, lease_until, heartbeat_at, attempts, max_attempts, dlq_reason, trace_id,
              created_at, updated_at, completed_at,
              jsonb_array_length(COALESCE(manifest, '[]'::jsonb)) AS export_count,
              (status='running' AND lease_until < now()) AS lease_expired
         FROM ferry_task
        WHERE org_id=$1
          AND ($2::text IS NULL OR status=$2)
          AND ($3::text IS NULL OR direction=$3)
          AND ($4::text IS NULL OR task_id ILIKE '%' || $4 || '%')
          AND ($5::text IS NULL OR scenario=$5)
        ORDER BY created_at DESC, id DESC LIMIT $6 OFFSET $7`,
      [
        ORG_ID,
        opts.status?.trim() || null,
        opts.direction?.trim() || null,
        opts.taskId?.trim() || null,
        isFerryScenario(opts.scenario ?? '') ? opts.scenario!.trim() : null,
        limit,
        offset,
      ],
    );
    return rows;
  }

  /**
   * 摆渡通道配置回显（掩码）：敏感项剥除，只给 secretsSet（哪些已录入）与只读摘要（含跨境门禁三要素结论）。
   * full=true 额外返回掩码后的逐字段 config（配置弹窗表单初值）。
   */
  async getChannel(full = false): Promise<Record<string, unknown>> {
    const raw = await this.#readChannelRaw();
    const cfg = normalizeFerryChannel(raw);
    const gate = await this.#loadGate();
    const summary = ferryChannelSummary(cfg, gate);
    const { masked, secretsSet } = maskConfigValue(cfg, FERRY_ALL_SECRET_KEYS);
    const meta = await appPool.query(
      `SELECT updated_at, updated_by FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`,
      [ORG_ID, FERRY_CHANNEL_SETTING_KEY],
    );
    const row = meta.rows[0] ?? null;
    const base: Record<string, unknown> = {
      id: 1,
      key: FERRY_CHANNEL_SETTING_KEY,
      configured: !!row,
      ...summary,
      secrets_set: secretsSet,
      updated_at: row?.updated_at ?? null,
    };
    return full ? { ...base, config: masked } : base;
  }

  /**
   * 保存摆渡通道配置（M9-02）：先校验硬口径→与库中原值合并（敏感项留空即不改）→再校验合并结果
   * →upsert icap_setting(key='ferry.channel')→全程入审计（只记变更字段名与己录入状态，不落任何明文密钥）。
   */
  async saveChannel(input: Record<string, unknown>, actorUserId: number): Promise<Record<string, unknown>> {
    const errs = validateFerryChannel(input);
    if (errs.length > 0) throw new BadRequestException({ code: 'FERRY_CHANNEL_INVALID', message: errs.join('；') });
    const existing = await this.#readChannelRaw();
    const merged = normalizeFerryChannel(mergeSourceConfig(existing, input, FERRY_ALL_SECRET_KEYS));
    const errs2 = validateFerryChannel(merged);
    if (errs2.length > 0) throw new BadRequestException({ code: 'FERRY_CHANNEL_INVALID', message: errs2.join('；') });
    const before = normalizeFerryChannel(existing);
    const changed = (Object.keys(merged) as (keyof FerryChannelConfig)[]).filter(
      (k) => JSON.stringify(merged[k]) !== JSON.stringify(before[k]),
    );
    const secretsSet = FERRY_ALL_SECRET_KEYS.filter((k) =>
      !isBlankConfigValue((merged as unknown as Record<string, unknown>)[k]),
    ).map(String);
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, FERRY_CHANNEL_SETTING_KEY, JSON.stringify(merged), actorUserId],
    );
    this.channelCache = null; // 改完即失效，后续领取/回调按新参数执行
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, payload)
       VALUES ($1,$2,'user',$3,'ferry_config_update','ferry.channel.update','allow',$4::jsonb)`,
      [
        ORG_ID,
        randomUUID(),
        actorUserId,
        JSON.stringify({
          changedKeys: changed,
          secretsSet,
          dataOrigin: merged.dataOrigin,
          replicationStatus: merged.replicationStatus,
          bucketPair: [merged.cnBucket, merged.sgBucket],
        }),
      ],
    );
    this.logger.log(
      JSON.stringify({ event: 'ferry_channel_update', actorUserId, changed: changed.length, dataOrigin: merged.dataOrigin }),
    );
    const gate = await this.#loadGate();
    return { ok: true, ...ferryChannelSummary(merged, gate), secrets_set: secretsSet };
  }
}

// 定时摆渡调度（业务场景①「询盘数据采集」的自动出境入队）。
// 与 IngestScheduler 的分工：
//  - IngestScheduler 负责境内（region='cn'）数据源的本地直连拉取（IMAP 等），不涉及出境；
//  - FerryScheduler 负责境外前置区（region='sg'）数据源：按各源 config.pullIntervalMin 周期性入队去程摆渡任务
//    （ferry_task / tasks/collect/…），由新加坡 crawler-worker 领取执行，结果经 CRR 回程落广州。
// 纪律：
//  - 只扫 region='sg' 且启用、且 scenarios 含 inquiry_collect 的数据源：背调采集场景禁止定时自动（domain 硬拦）。
//  - 邮箱代收登记型源（config.mode='email_forward'，如 LinkedIn）跳过：只登记通知邮箱与识别条件，无境外采集语义。
//  - 到期判定复用 domain 纯函数 isPullDue：未配间隔一律不入队；失败尝试也计入内存守卫，防每轮热重试。
//  - 入队唯一走 FerryService.enqueueCollect（门禁/防环/最小化/审计都在其内），本调度器不重复实现，也不绕过。
//  - 同一数据源不重入（running 集合）；整轮 tick 不重叠（ticking 标记）；顺序执行，避免瞬时打满入队与审计写入。
//  - ICAP_FERRY_SCHEDULER_ENABLED=false 可整体关闭；周期取 ICAP_FERRY_SCHEDULER_TICK_MS，回落 ICAP_SCHEDULER_TICK_MS（默认 60s，范围 5s~10min）。
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { appPool } from '@icap/db';
import { isMailboxForwardSource, isPullDue } from '@icap/domain';
import { FerryService } from './ferry.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

// eslint-disable-next-line icap/no-raw-time-constants -- 60000 为调度轮询默认周期（可经环境变量覆盖），非业务 SLA 计时
const DEFAULT_TICK_MS = 60_000;

function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, Math.trunc(v)));
}

@Injectable()
export class FerryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('ferry-scheduler');
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  /** 正在入队的数据源 id（防同一源重入）。 */
  private readonly running = new Set<number>();
  /** 上次尝试时间（内存守卫：入队被门禁拦下时 DB 无 last_pull_at 变化，不能只靠库字段判到期）。 */
  private readonly lastAttempt = new Map<number, Date>();

  constructor(private readonly ferry: FerryService) {}

  onModuleInit(): void {
    if (process.env.ICAP_FERRY_SCHEDULER_ENABLED === 'false') {
      this.logger.log(JSON.stringify({ event: 'ferry_scheduler_disabled', reason: 'ICAP_FERRY_SCHEDULER_ENABLED=false' }));
      return;
    }
    const tickMs = clampInt(
      Number(process.env.ICAP_FERRY_SCHEDULER_TICK_MS ?? process.env.ICAP_SCHEDULER_TICK_MS ?? DEFAULT_TICK_MS),
      5_000,
      600_000,
    );
    this.timer = setInterval(() => {
      void this.tick();
    }, tickMs);
    this.timer.unref?.();
    this.logger.log(JSON.stringify({ event: 'ferry_scheduler_started', tickMs }));
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** 一轮调度：查出到期的境外询盘采集数据源，逐个入队去程摆渡任务。 */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const { rows } = await appPool.query(
        `SELECT id, channel_type, label, last_pull_at, config
           FROM collection_source
          WHERE org_id=$1 AND deleted_at IS NULL AND enabled = true AND region='sg'
            AND scenarios @> ARRAY['inquiry_collect']::varchar(32)[]
          ORDER BY id`,
        [ORG_ID],
      );
      for (const r of rows) {
        const id = Number(r.id);
        if (this.running.has(id)) continue;
        const cfg = (r.config ?? {}) as Record<string, unknown>;
        if (isMailboxForwardSource(cfg)) continue; // 邮箱代收登记型：无境外采集语义，由企业邮箱源代拉
        const due = isPullDue({
          lastPullAt: (r.last_pull_at as Date | string | null) ?? null,
          lastAttemptAt: this.lastAttempt.get(id) ?? null,
          intervalMin: typeof cfg.pullIntervalMin === 'number' ? cfg.pullIntervalMin : null,
        });
        if (!due) continue;
        this.running.add(id);
        this.lastAttempt.set(id, new Date());
        try {
          const res = await this.ferry.enqueueCollect({ sourceId: id, scenario: 'inquiry_collect', triggerMode: 'auto' });
          this.logger.log(
            JSON.stringify({
              event: 'ferry_scheduler_enqueue',
              sourceId: id,
              label: r.label,
              taskId: res.taskId,
              allowed: res.allowed,
              blocked: res.blocked,
              dedup: res.dedup,
            }),
          );
        } catch (e) {
          // 门禁未开 / 前缀非法 / 源已停用等：显式留痕，下一轮再试（内存守卫已按间隔节流，不会每轮热重试）
          this.logger.warn(JSON.stringify({ event: 'ferry_scheduler_enqueue_error', sourceId: id, label: r.label, reason: (e as Error).message }));
        } finally {
          this.running.delete(id);
        }
      }
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'ferry_scheduler_tick_error', reason: (e as Error).message }));
    } finally {
      this.ticking = false;
    }
  }
}

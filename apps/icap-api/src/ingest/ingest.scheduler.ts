// 定时拉取调度（真实 IMAP 采集入口）：按各数据源 config.pullIntervalMin 周期性触发 pullChannel。
// 纪律：
//  - 只调度 access_mode='imap' 且启用的数据源（本轮仅邮箱真实拉取；webhook / 名片等无拉取语义的不碰）。
//  - 「邮箱代收」登记型源（config.mode='email_forward'，如 LinkedIn）跳过：它们只登记通知邮箱与识别条件，
//    自己不再连 IMAP（同一邮箱被两个源各拉一次会因幂等键含 channel 而重复入库），拉取由企业邮箱源统一执行。
//  - 到期判定用 domain 纯函数 isPullDue：未配间隔一律不拉；失败尝试也计入，防每轮热重试。
//  - 同一数据源不重入（running 集合）；整轮 tick 不重叠（ticking 标记）；顺序执行，避免并发打满连接。
//  - ICAP_SCHEDULER_ENABLED=false 可整体关闭；ICAP_SCHEDULER_TICK_MS 调 tick 周期（默认 60s，范围 5s~10min）。
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { appPool } from '@icap/db';
import { isMailboxForwardSource, isPullDue, type Channel } from '@icap/domain';
import { IngestService } from './ingest.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

// eslint-disable-next-line icap/no-raw-time-constants -- 60000 为调度轮询默认周期（可经 ICAP_SCHEDULER_TICK_MS 覆盖），非业务 SLA 计时
const DEFAULT_TICK_MS = 60_000;

function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, Math.trunc(v)));
}

@Injectable()
export class IngestScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('ingest-scheduler');
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  /** 正在拉取的数据源 id（防同一源重入）。 */
  private readonly running = new Set<number>();
  /** 上次尝试时间（内存守卫：拉取失败时 DB 的 last_pull_at 不更新，不能只靠它判到期）。 */
  private readonly lastAttempt = new Map<number, Date>();

  constructor(private readonly ingest: IngestService) {}

  onModuleInit(): void {
    if (process.env.ICAP_SCHEDULER_ENABLED === 'false') {
      this.logger.log(JSON.stringify({ event: 'scheduler_disabled', reason: 'ICAP_SCHEDULER_ENABLED=false' }));
      return;
    }
    const tickMs = clampInt(Number(process.env.ICAP_SCHEDULER_TICK_MS ?? DEFAULT_TICK_MS), 5_000, 600_000);
    this.timer = setInterval(() => {
      void this.tick();
    }, tickMs);
    this.timer.unref?.();
    this.logger.log(JSON.stringify({ event: 'scheduler_started', tickMs }));
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** 一轮调度：查出到期的 IMAP 数据源并逐个拉取。 */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const { rows } = await appPool.query(
        `SELECT id, channel_type, label, last_pull_at, config
           FROM collection_source
          WHERE org_id=$1 AND deleted_at IS NULL AND enabled = true AND access_mode='imap'
          ORDER BY id`,
        [ORG_ID],
      );
      for (const r of rows) {
        const id = Number(r.id);
        if (this.running.has(id)) continue;
        const cfg = (r.config ?? {}) as Record<string, unknown>;
        if (isMailboxForwardSource(cfg)) continue; // 邮箱代收登记型：由企业邮箱源代拉，本源不自行拉取
        const due = isPullDue({
          lastPullAt: (r.last_pull_at as Date | string | null) ?? null,
          lastAttemptAt: this.lastAttempt.get(id) ?? null,
          intervalMin: typeof cfg.pullIntervalMin === 'number' ? cfg.pullIntervalMin : null,
        });
        if (!due) continue;
        this.running.add(id);
        this.lastAttempt.set(id, new Date());
        try {
          const res = await this.ingest.pullChannel(r.channel_type as Channel, id);
          this.logger.log(
            JSON.stringify({ event: 'scheduler_pull', sourceId: id, label: r.label, ingested: res.ingested, degraded: res.degraded, errors: res.errors }),
          );
        } catch (e) {
          this.logger.warn(JSON.stringify({ event: 'scheduler_pull_error', sourceId: id, reason: (e as Error).message }));
        } finally {
          this.running.delete(id);
        }
      }
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'scheduler_tick_error', reason: (e as Error).message }));
    } finally {
      this.ticking = false;
    }
  }
}

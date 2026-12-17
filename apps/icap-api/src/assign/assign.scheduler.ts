// Agent 自动分派调度：分派主链路由 Agent 按销售业务画像自动匹配，本作业负责补漏；
// M2 的「手动分派」只在 AI 未能落到人（无可用候选人入公海 / 撞单待仲裁 / 分派异常）时才对人工可见。
// 纪律：
//  - 只处理「有效且尚无任何归属记录」的询盘；已分派 / 已入公海 / 已释放 / 已认领的一律不碰（不夺单、不反复回收）。
//  - 单条失败（如撞单待仲裁）只记日志，不阻断整轮；整轮不重入（ticking 标记）。
//  - ICAP_SCHEDULER_ENABLED=false 可整体关闭；ICAP_ASSIGN_TICK_MS 调周期（默认 5 分钟，范围 30s~1h）。
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AssignService } from './assign.service.js';

const DEFAULT_TICK_MS = 300_000;

function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, Math.trunc(v)));
}

@Injectable()
export class AssignScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('assign-scheduler');
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(private readonly assign: AssignService) {}

  onModuleInit(): void {
    if (process.env.ICAP_SCHEDULER_ENABLED === 'false') {
      this.logger.log(JSON.stringify({ event: 'scheduler_disabled', reason: 'ICAP_SCHEDULER_ENABLED=false' }));
      return;
    }
    // eslint-disable-next-line icap/no-raw-time-constants -- 3600000 为调度轮询上限（可经 ICAP_ASSIGN_TICK_MS 覆盖），非业务 SLA 计时
    const tickMs = clampInt(Number(process.env.ICAP_ASSIGN_TICK_MS ?? DEFAULT_TICK_MS), 30_000, 3_600_000);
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

  /** 一轮补分派：扫出尚无归属记录的有效询盘，逐条交给 Agent 匹配。 */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const r = await this.assign.autoAssignSweep();
      if (r.scanned > 0) this.logger.log(JSON.stringify({ event: 'auto_assign_sweep', ...r }));
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'auto_assign_tick_error', reason: (e as Error).message }));
    } finally {
      this.ticking = false;
    }
  }
}

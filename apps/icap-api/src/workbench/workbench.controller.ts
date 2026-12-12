// 工作台端点（WP-08 / M1-01…03）。三视角今日工作台（市场 / 销售 / admin）+ 异常重试 + 升级落单 + 实时流（SSE，≤1 分钟）。
// - GET  /workbench/today?view=     三视角工作台分区（workbench:view；视角越权 403，admin工作台仅 system_admin）
// - POST /workbench/escalate        提交上级 / 提交系统管理员（escalation:create）
// - POST /workbench/collect         手动刷新询盘采集（inquiry:ingest）
// - POST /workbench/retry/:refId    outbox 异常重试（幂等，collection:retry）
// - POST /workbench/source/:id/health 采集源健康回写（collection:retry）
// - GET  /workbench/stream          SSE 实时快照（workbench:view，默认 30s 一帧）
import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Observable } from 'rxjs';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import {
  WorkbenchService,
  type Actor,
  type EscalateInput,
  type EscalateResult,
  type WorkbenchResult,
  type WorkbenchView,
} from './workbench.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };
const STREAM_INTERVAL_MS = 30000; // 技术轮询间隔（非 SLA 计时口径）；≤1 分钟满足实时性
const VIEWS: WorkbenchView[] = ['marketing', 'sales', 'admin'];

@Controller('workbench')
@UseGuards(PermissionGuard)
export class WorkbenchController {
  constructor(private readonly wb: WorkbenchService) {}

  private actor(req: AuthedReq): Actor {
    return { userId: req.user!.userId, roles: req.user?.roles ?? [] };
  }

  /** 视角解析：未传/非法按登录角色推导；与 menu.ts 可见性同口径做后端兜底（admin工作台仅 system_admin）。 */
  private view(req: AuthedReq, q?: string): WorkbenchView {
    const actor = this.actor(req);
    const v = (q ?? '') as WorkbenchView;
    const view = VIEWS.includes(v) ? v : WorkbenchService.deriveView(actor.roles);
    if (!WorkbenchService.canView(view, actor.roles)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: `当前角色不可查看该工作台（${view}）` });
    }
    return view;
  }

  @Get('today')
  @RequireCapability('workbench:view')
  async today(@Req() req: AuthedReq, @Query('view') view?: string): Promise<WorkbenchResult> {
    return this.wb.today(this.view(req, view), this.actor(req));
  }

  /** 提交上级 / 提交系统管理员（M1-01-06 / M1-02-06）：落待处理队列并按时限派单。 */
  @Post('escalate')
  @RequireCapability('escalation:create')
  async escalate(@Req() req: AuthedReq, @Body() body: EscalateInput): Promise<EscalateResult> {
    const kind = body?.kind;
    if (kind !== 'leader' && kind !== 'admin') throw new BadRequestException('kind 只能为 leader（提交上级）或 admin（提交系统管理员）');
    return this.wb.escalate({ ...body, kind }, this.actor(req));
  }

  /** 手动刷新询盘采集（M1-01-05）：不传 sourceId 则刷全部启用的采集源。 */
  @Post('collect')
  @RequireCapability('inquiry:ingest')
  async collect(
    @Body() body: { sourceId?: number },
  ): Promise<{ ingested: number; degraded: number; sources: { sourceId: number; channel: string; ingested: number; degraded: boolean; errors: string[] }[] }> {
    return this.wb.refreshCollection(Number(body?.sourceId) > 0 ? Number(body.sourceId) : undefined);
  }

  @Post('retry/:refId')
  @RequireCapability('collection:retry')
  async retry(@Param('refId') refId: string): Promise<{ refId: number; retried: boolean; status: string }> {
    return this.wb.retryAnomaly(Number(refId));
  }

  @Post('source/:id/health')
  @RequireCapability('collection:retry')
  async health(@Param('id') id: string, @Body() body: { health: 'ok' | 'degraded' | 'down' }): Promise<{ sourceId: number; health: string }> {
    return this.wb.markSourceRecovered(Number(id), body.health);
  }

  @Get('stream')
  @RequireCapability('workbench:view')
  stream(@Req() req: AuthedReq, @Query('view') view?: string): Observable<{ data: WorkbenchResult }> {
    const actor = this.actor(req);
    const v = this.view(req, view);
    return new Observable<{ data: WorkbenchResult }>((subscriber) => {
      let stopped = false;
      const emit = async (): Promise<void> => {
        try {
          subscriber.next({ data: await this.wb.today(v, actor) });
        } catch (e) {
          subscriber.error(e instanceof Error ? e : new Error(String(e)));
        }
      };
      void emit();
      const timer = setInterval(() => void emit(), STREAM_INTERVAL_MS);
      return () => {
        stopped = true;
        clearInterval(timer);
        void stopped;
      };
    });
  }
}

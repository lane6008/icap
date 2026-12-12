// 跨境摆渡端点（WP-10 / M8-03）。管理面（system_admin）：入队/DLQ/重放/统计；worker 面：领取/心跳/回调（本阶段内网桩，P2 换 mTLS 服务身份）。
// - POST /ferry/enqueue          入队（ferry:manage，防环 + 出境清单入审计）；低层接口，仅供服务端内部与联调使用，界面不再提供人工入队按钮
// - POST /ferry/probe/:sourceId  测试摆渡（ferry:manage）：先校通道硬口径，再入队一条 tasks/probe/ 样本探测任务（不携带任何客户数据）
// - POST /ferry/collect/:sourceId 按数据源发起一次场景化采集摆渡（ferry:manage）：只给定时调度器与背调联动服务端内部复用，不再作为人工入口（人工只提供「测试摆渡」）
// - POST /ferry/claim            worker 领取（ferry:callback）
// - POST /ferry/heartbeat        worker 心跳续租（ferry:callback）
// - POST /ferry/callback         HTTPS 回调结果（ferry:callback，HMAC+防重放+IP 白名单+限流）
// - GET  /ferry/dlq              DLQ 列表（ferry:manage）
// - GET  /ferry/tasks            摆渡任务全量列表（ferry:manage，可按状态/方向/场景/任务编号过滤）
// - GET  /ferry/channel          通道配置回显（ferry:manage，敏感项剥除 + 门禁只读摘要）
// - PATCH /ferry/channel         保存通道配置（ferry:manage，校验 + 留空不改 + 入审计）
// - POST /ferry/dlq/:id/requeue  一键重放（ferry:manage）
// - GET  /ferry/stats            摆渡统计（ferry:manage）
import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { ExportManifestItem, FerryDirection } from '@icap/domain';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { FerryService, type EnqueueInput } from './ferry.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('ferry')
@UseGuards(PermissionGuard)
export class FerryController {
  constructor(private readonly ferry: FerryService) {}

  @Post('enqueue')
  @RequireCapability('ferry:manage')
  async enqueue(@Body() body: EnqueueInput): Promise<{ id: number; allowed: unknown[]; blocked: number }> {
    return this.ferry.enqueue(body);
  }

  @Post('collect/:sourceId')
  @RequireCapability('ferry:manage')
  async collect(
    @Param('sourceId') sourceId: string,
    @Body() body: { scenario?: string; triggerMode?: string; targets?: ExportManifestItem[]; dataOrigin?: 'real' | 'sample' },
  ): Promise<{ taskId: string; id: number; scenario: string; allowed: number; blocked: number; dedup: boolean }> {
    return this.ferry.enqueueCollect({
      sourceId: Number(sourceId),
      scenario: body?.scenario ?? 'inquiry_collect',
      triggerMode: body?.triggerMode ?? 'manual',
      targets: body?.targets,
      dataOrigin: body?.dataOrigin,
    });
  }

  @Post('probe/:sourceId')
  @RequireCapability('ferry:manage')
  async probe(@Param('sourceId') sourceId: string): Promise<{ taskId: string; id: number; ready: boolean; warnings: string[] }> {
    return this.ferry.enqueueProbe(Number(sourceId));
  }

  @Post('claim')
  @RequireCapability('ferry:callback')
  async claim(@Body() body: { workerId: string }): Promise<{ taskId: string; attempt: number; direction: FerryDirection } | null> {
    return this.ferry.claimNext(body.workerId);
  }

  @Post('heartbeat')
  @RequireCapability('ferry:callback')
  async heartbeat(@Body() body: { taskId: string; attempt: number; workerId: string }): Promise<{ ok: boolean }> {
    return this.ferry.heartbeat(body.taskId, Number(body.attempt), body.workerId);
  }

  @Post('callback')
  @RequireCapability('ferry:callback')
  async callback(
    @Body() body: { taskId: string; attempt: number; status: 'success' | 'failed'; error?: string },
    @Req() req: Request,
  ): Promise<{ status: string }> {
    const raw = JSON.stringify(body ?? {});
    const policy = await this.ferry.callbackPolicy();
    this.ferry.verifyCallback({
      rawBody: raw,
      signature: req.header('x-ferry-signature'),
      timestamp: req.header('x-ferry-timestamp'),
      ip: req.ip ?? (req as { connection?: { remoteAddress?: string } }).connection?.remoteAddress,
      policy,
    });
    return this.ferry.reportResult(body.taskId, Number(body.attempt), body.status, body.error);
  }

  @Get('dlq')
  @RequireCapability('ferry:manage')
  async listDlq(): Promise<unknown[]> {
    return this.ferry.listDlq();
  }

  @Get('tasks')
  @RequireCapability('ferry:manage')
  async listTasks(
    @Query('status') status?: string,
    @Query('direction') direction?: string,
    @Query('taskId') taskId?: string,
    @Query('scenario') scenario?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<unknown[]> {
    return this.ferry.listTasks({ status, direction, taskId, scenario, limit: Number(limit), offset: Number(offset) });
  }

  @Get('channel')
  @RequireCapability('ferry:manage')
  async getChannel(@Query('full') full?: string): Promise<Record<string, unknown>> {
    return this.ferry.getChannel(full === '1' || full === 'true');
  }

  @Patch('channel')
  @RequireCapability('ferry:manage')
  async saveChannel(@Body() body: Record<string, unknown>, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.ferry.saveChannel(body ?? {}, req.user!.userId);
  }

  @Post('dlq/:id/requeue')
  @RequireCapability('ferry:manage')
  async requeue(@Param('id') id: string, @Req() req: AuthedReq): Promise<{ ok: boolean }> {
    return this.ferry.requeue(Number(id), req.user!.userId);
  }

  @Get('stats')
  @RequireCapability('ferry:manage')
  async stats(): Promise<Record<string, number>> {
    return this.ferry.stats();
  }
}

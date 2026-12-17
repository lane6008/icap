// 漏斗事件溯源端点（WP-07 / M2-01-05、PRD 8.3）。
// 唯一改阶段路径 = 提交带 reason 的 funnel_event 再投影（无直写入口）。
// - POST /funnel/event/:inquiryId   人工推进/回退/跳级/lost（funnel:advance）
//   目标阶段为 S5 商机跟进时必须带 toSubStage（S5-1 首响 / S5-2 二次跟进 / S5-3 三次跟进）
//   本端点恒为人工触发：S8 赢单阶段只允许在此手动标记丢单（自动路径由服务层拒绝）
// - GET  /funnel/events/:inquiryId  事件时间轴只读（inquiry:view）
// - POST /funnel/reconcile          对账 + 一键重放修复（funnel:reconcile；默认仅修最近 5 天内有事件的差异）
// - POST /funnel/reproject/:inquiryId 单条重放修复（funnel:reconcile）
import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { FunnelService, type SubmitResult } from './funnel.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('funnel')
@UseGuards(PermissionGuard)
export class FunnelController {
  constructor(private readonly funnel: FunnelService) {}

  @Post('event/:inquiryId')
  @RequireCapability('funnel:advance')
  async submitEvent(
    @Param('inquiryId') inquiryId: string,
    @Body() body: { toStage: string; toSubStage?: string | null; reason: string },
    @Req() req: AuthedReq,
  ): Promise<SubmitResult> {
    return this.funnel.submitStageEvent(Number(inquiryId), {
      toStage: body.toStage,
      toSubStage: body.toSubStage ?? null,
      reason: body.reason,
      actorUserId: req.user?.userId ?? null,
      // 角色阶段边界由服务层判定（市场线只允许 S1-S2），此处必须透传登录角色。
      actorRoles: req.user?.roles ?? [],
      triggerType: 'manual',
    });
  }

  @Get('events/:inquiryId')
  @RequireCapability('inquiry:view')
  async listEvents(@Param('inquiryId') inquiryId: string): Promise<unknown[]> {
    return this.funnel.listEvents(Number(inquiryId));
  }

  @Post('reconcile')
  @RequireCapability('funnel:reconcile')
  async reconcile(
    @Body() body: { limit?: number; sinceDays?: number },
  ): Promise<{ checked: number; diffs: number; fixed: number; sinceDays: number }> {
    const sinceDays =
      body?.sinceDays !== undefined && body.sinceDays !== null && Number.isFinite(Number(body.sinceDays))
        ? Number(body.sinceDays)
        : undefined;
    return this.funnel.reconcile(body?.limit ? Number(body.limit) : undefined, sinceDays);
  }

  @Post('reproject/:inquiryId')
  @RequireCapability('funnel:reconcile')
  async reproject(@Param('inquiryId') inquiryId: string): Promise<{ changed: boolean }> {
    const changed = await this.funnel.reproject(Number(inquiryId));
    return { changed };
  }
}

// 首响/跟进端点（WP-12 / M3-02-01、M6-07）。草稿生成/人工审定/发送 + 自动回执 + 许可 + 发件白名单例外。
// - POST /followup/drafts                 生成首响/跟进草稿（draft:create）
// - POST /followup/receipts               渠道自动回执（即时、不计首响）（draft:create）
// - POST /followup/drafts/:id/review      人工审定 approve/reject/void（draft:approve，承诺类领域层强制主管+）
// - POST /followup/drafts/:id/send        授权发送（draft:send，执行前 100% 门控）
// - GET  /followup/drafts/pending         待审队列（draft:view）
// - GET  /followup/drafts/:id             详情（draft:view）
// - POST /followup/exceptions             发件白名单例外登记（draft:exception，主管审批留痕）
// - POST /followup/consent                通道许可登记（consent:manage）
import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { DraftStatus } from '@icap/domain';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { FollowupService, type CreateDraftInput } from './followup.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('followup')
@UseGuards(PermissionGuard)
export class FollowupController {
  constructor(private readonly followup: FollowupService) {}

  @Post('drafts')
  @RequireCapability('draft:create')
  async create(@Body() body: CreateDraftInput, @Req() req: AuthedReq) {
    return this.followup.createDraft({ ...body, actorUserId: req.user!.userId });
  }

  @Post('receipts')
  @RequireCapability('draft:create')
  async receipt(@Body() body: { inquiryId: number; channel?: string; body?: string }, @Req() req: AuthedReq) {
    return this.followup.sendAutoReceipt(body.inquiryId, { channel: body.channel, body: body.body, actorUserId: req.user?.userId });
  }

  @Get('drafts/pending')
  @RequireCapability('draft:view')
  async pending(): Promise<unknown[]> {
    return this.followup.listPending();
  }

  @Get('drafts/:id')
  @RequireCapability('draft:view')
  async get(@Param('id') id: string): Promise<unknown> {
    return this.followup.getDraft(Number(id));
  }

  @Post('drafts/:id/review')
  @RequireCapability('draft:approve')
  async review(
    @Param('id') id: string,
    @Body() body: { to: DraftStatus; reason?: string },
    @Req() req: AuthedReq,
  ) {
    return this.followup.review(Number(id), body.to, body.reason, req.user!.userId, req.user?.roles ?? []);
  }

  @Post('drafts/:id/send')
  @RequireCapability('draft:send')
  async send(@Param('id') id: string, @Req() req: AuthedReq) {
    return this.followup.send(Number(id), req.user!.userId, req.user?.roles ?? []);
  }

  @Post('exceptions')
  @RequireCapability('draft:exception')
  async exception(@Body() body: { customerId: number; personId: number; until?: string; reason?: string }, @Req() req: AuthedReq) {
    return this.followup.grantException(body.customerId, body.personId, req.user!.userId, { until: body.until, reason: body.reason });
  }

  @Post('consent')
  @RequireCapability('consent:manage')
  async consent(@Body() body: { customerId?: number; contactId?: number; channel: string; state: 'granted' | 'withdrawn' | 'unknown'; source?: string; evidence?: string }) {
    return this.followup.setConsent(body);
  }
}

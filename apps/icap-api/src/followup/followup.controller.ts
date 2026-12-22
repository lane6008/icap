// 首响/跟进端点（WP-12 / M3-04-01）。草稿生成 / 人工审定 / 发送 + 自动回执 + 可选发件账号 + 通道许可。
// - POST /followup/drafts                 生成首响/跟进草稿（draft:create）
// - POST /followup/compose                跟单弹窗「编辑后发送」：生成→审定→发送（draft:send）
// - GET  /followup/draft-preview          AI 草稿预览（按待执行环节生成，弹窗预填可改，可带 kind 改档）（draft:view）
// - GET  /followup/pending-inquiries      待跟进询盘列表（本人可见范围 × S5 三档）（draft:view）
// - POST /followup/receipts               渠道自动回执（即时、不计首响，可指定发件账号）（draft:create）
// - GET  /followup/channel-accounts       各通道可选发件账号（只读候选，供回执等弹窗按通道联动）（draft:view）
// - POST /followup/drafts/:id/review      人工审定 approve/reject/void（draft:approve，承诺类领域层强制主管+）
// - POST /followup/drafts/:id/send        授权发送（draft:send，执行前 100% 门控）
// - GET  /followup/drafts/pending         待审队列（draft:view）
// - GET  /followup/drafts/:id             详情（draft:view）
// - POST /followup/consent                通道许可登记（consent:manage）
// 注：原 POST/GET/PATCH/DELETE /followup/exceptions（发件白名单例外）已于 0063 迁往「事件委托」
//     /delegations（matter='send_auth'），旧端点退役，发送门禁改读新表。
import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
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
  async receipt(@Body() body: { inquiryId: number; channel?: string; senderAccount?: string | null; body?: string }, @Req() req: AuthedReq) {
    return this.followup.sendAutoReceipt(body.inquiryId, {
      channel: body.channel,
      senderAccount: body.senderAccount,
      body: body.body,
      actorUserId: req.user?.userId,
    });
  }

  /** 各通道可选发件账号（只读）：一个通道可配多身份，仅返回非敏感标识（邮箱地址 / 账号名 / 备注），不含任何凭据。 */
  @Get('channel-accounts')
  @RequireCapability('draft:view')
  async channelAccounts() {
    return this.followup.listChannelAccounts();
  }

  /** 跟单弹窗主动作：人工改写后的正文一次完成 生成→审定→发送（各门控仍在服务层逐项生效）。 */
  @Post('compose')
  @RequireCapability('draft:send')
  async compose(@Body() body: CreateDraftInput, @Req() req: AuthedReq) {
    return this.followup.composeAndSend({ ...body, actorUserId: req.user!.userId }, req.user?.roles ?? []);
  }

  /** AI 草稿预览（只读，不写库）：弹窗打开即调，拿回可编辑的主题/正文 + 触达门结果 + 各通道可选发件账号；kind 为弹窗内改档后的草稿类型。 */
  @Get('draft-preview')
  @RequireCapability('draft:view')
  async draftPreview(@Query('inquiryId') inquiryId: string, @Query('kind') kind?: string): Promise<unknown> {
    const id = Number(inquiryId);
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestException('询盘编号必填且为正整数');
    return this.followup.draftPreview(id, kind ?? null);
  }

  /** 待跟进询盘列表（只读）：本人有权查看、下一步落在 S5 三档的询盘。 */
  @Get('pending-inquiries')
  @RequireCapability('draft:view')
  async pendingInquiries(@Req() req: AuthedReq): Promise<unknown[]> {
    return this.followup.listFollowups({ actorUserId: req.user?.userId });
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

  @Post('consent')
  @RequireCapability('consent:manage')
  async consent(@Body() body: { customerId?: number; contactId?: number; channel: string; state: 'granted' | 'withdrawn' | 'unknown'; source?: string; evidence?: string }) {
    return this.followup.setConsent(body);
  }
}

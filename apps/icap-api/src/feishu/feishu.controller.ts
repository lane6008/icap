// 飞书集成端点（WP-16 / M10-01/02/03、M9-05）。
// - POST /feishu/notify/user   出站私聊通知（notify:send）
// - POST /feishu/notify/group  出站群 Webhook 通知（notify:send）
// - POST /feishu/bind          open_id 绑定维护（feishu:bind，仅 system_admin）
// - POST /feishu/events        入站事件留痕（notify:send，幂等；P1 回流骨架）
// - GET  /feishu/events        最近出站/入站留痕（notify:log:view，摘要不含明文；读与发已解耦）
// - POST /feishu/password/reset 管理员重置 + 飞书直发（password:reset；绑定路径不回传明文）
// - POST /feishu/verify/issue  敏感操作验证码下发（登录态即可，下发给本人）
// - POST /feishu/verify/verify 校验并单次消费验证码（登录态即可）
import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { FeishuService, type NotifyInput } from './feishu.service.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('feishu')
@UseGuards(PermissionGuard)
export class FeishuController {
  constructor(private readonly feishu: FeishuService) {}

  @Post('notify/user')
  @RequireCapability('notify:send')
  notifyUser(@Body() body: { userId: number } & NotifyInput): Promise<unknown> {
    return this.feishu.notifyUser(Number(body.userId), { title: body.title, body: body.body, link: body.link, traceId: body.traceId });
  }

  @Post('notify/group')
  @RequireCapability('notify:send')
  notifyGroup(@Body() body: { webhookUrl: string } & NotifyInput): Promise<unknown> {
    return this.feishu.notifyGroup(body.webhookUrl, { title: body.title, body: body.body, link: body.link, traceId: body.traceId });
  }

  @Post('bind')
  @RequireCapability('feishu:bind')
  bind(@Body() body: { userId: number; openId: string | null }): Promise<unknown> {
    return this.feishu.bindOpenId(Number(body.userId), body.openId ?? null);
  }

  @Post('events')
  @RequireCapability('notify:send')
  inbound(@Body() body: { eventId?: string; messageId?: string; openId?: string; text?: string }): Promise<unknown> {
    return this.feishu.recordInbound(body);
  }

  @Get('events')
  @RequireCapability('notify:log:view')
  events(@Query('limit') limit?: string): Promise<unknown> {
    return this.feishu.recentEvents(limit ? Number(limit) : 50);
  }

  @Post('password/reset')
  @RequireCapability('password:reset')
  reset(@Body() body: { userId: number }): Promise<unknown> {
    return this.feishu.resetAndDeliver(Number(body.userId));
  }

  // 敏感操作二次因子：验证码下发/校验（登录态即可，操作对象为当前用户本人）
  @Post('verify/issue')
  issue(@Body() body: { purpose: string }, @Req() req: AuthedReq): Promise<unknown> {
    return this.feishu.issueVerifyCode(req.user!.userId, body.purpose);
  }

  @Post('verify/verify')
  verify(@Body() body: { purpose: string; code: string }, @Req() req: AuthedReq): Promise<unknown> {
    return this.feishu.consumeVerifyCode(req.user!.userId, body.purpose, body.code);
  }
}

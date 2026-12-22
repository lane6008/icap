// 赢单 PI 归档端点（M3-07）。
// - POST /won/checklist  {inquiryId, pi}                 校验：归档 PI + 返回赢单门禁结果（won:confirm）
// - POST /won/confirm    {inquiryId, pi, toStage, reason} 确认赢单：归档 PI + 提交 S8 漏斗事件（won:confirm）
// - GET  /won/pi/:inquiryId                              读取某询盘当前归档的 PI 凭证（won:confirm）
// 能力收口：won:confirm（销售主管及以上；销售专员 deny，自确认会被拒）。
import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { WonService, type PiInput, type PiView } from './won.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('won')
@UseGuards(PermissionGuard)
export class WonController {
  constructor(private readonly won: WonService) {}

  @Post('checklist')
  @RequireCapability('won:confirm')
  async checklist(@Body() body: { inquiryId: number; pi?: PiInput }, @Req() req: AuthedReq): Promise<unknown> {
    return this.won.checklist({ inquiryId: Number(body.inquiryId), pi: body.pi, actorUserId: req.user?.userId ?? null });
  }

  @Post('confirm')
  @RequireCapability('won:confirm')
  async confirm(
    @Body() body: { inquiryId: number; pi?: PiInput; toStage: string; reason: string },
    @Req() req: AuthedReq,
  ): Promise<unknown> {
    return this.won.confirm({
      inquiryId: Number(body.inquiryId),
      pi: body.pi,
      toStage: body.toStage,
      reason: body.reason,
      actorUserId: req.user?.userId ?? null,
      actorRoles: req.user?.roles ?? [],
    });
  }

  @Get('pi/:inquiryId')
  @RequireCapability('won:confirm')
  async pi(@Param('inquiryId') inquiryId: string): Promise<PiView> {
    return this.won.getPi(Number(inquiryId));
  }
}

// 我的会签工作台端点（M1-04）：登录会签人本人的待会签 / 已会签列表与决定。
// 权限：列表复用 workbench:view（signer 已授予），决定复用 countersign:decide；
//   逐单能否处理由 quotation/pi-form 服务层按 assignee_user_id 硬校验，本控制器不重复实现。
import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { CountersignMineService } from './countersign-mine.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('countersign')
@UseGuards(PermissionGuard)
export class CountersignMineController {
  constructor(private readonly svc: CountersignMineService) {}

  @Get('my')
  @RequireCapability('workbench:view')
  async my(@Req() req: AuthedReq, @Query('status') status?: string): Promise<unknown[]> {
    const st = status === 'decided' ? 'decided' : 'pending';
    return this.svc.my(Number(req.user?.userId), st);
  }

  @Post('decide')
  @RequireCapability('countersign:decide')
  async decide(
    @Req() req: AuthedReq,
    @Body() body: { node_key?: string; to?: string; reason?: string },
  ): Promise<Record<string, unknown>> {
    return this.svc.decide(
      String(body.node_key ?? ''),
      String(body.to ?? '') === 'rejected' ? 'rejected' : 'approved',
      body.reason,
      { userId: Number(req.user?.userId), roles: req.user?.roles ?? [] },
    );
  }
}

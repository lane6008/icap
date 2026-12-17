// 阶段超时规则端点（M6 超时规则）。
// - GET   /rules/stage-timeout          漏斗各阶段与 S5 三档子阶段阈值列表（9 行）   rule:view
// - PATCH /rules/stage-timeout/:stage   保存某一阶段 / 子阶段（保存即生效）           rule:edit
import { Body, Controller, Get, Param, Patch, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { StageTimeoutService } from './stage-timeout.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('rules')
@UseGuards(PermissionGuard)
export class StageTimeoutController {
  constructor(private readonly svc: StageTimeoutService) {}

  @Get('stage-timeout')
  @RequireCapability('rule:view')
  list(): Promise<Array<Record<string, unknown>>> {
    return this.svc.list();
  }

  @Patch('stage-timeout/:stage')
  @RequireCapability('rule:edit')
  save(
    @Param('stage') stage: string,
    @Body() body: { completeValue?: unknown; completeUnit?: unknown; warnValue?: unknown; warnUnit?: unknown },
    @Req() req: AuthedReq,
  ): Promise<Array<Record<string, unknown>>> {
    return this.svc.save(stage, body, { userId: req.user!.userId });
  }
}

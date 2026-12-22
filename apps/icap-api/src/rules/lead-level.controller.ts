// 线索等级规则端点（M6-03）。
// - GET   /rules/lead-level   当前生效规则回显（含默认值/是否已配置/告警）   rule:view
// - PATCH /rules/lead-level   保存整份规则（保存即生效，逐项回落 + 告警回传）   rule:edit
import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { LeadLevelRuleService, type LeadLevelRuleView } from './lead-level.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('rules')
@UseGuards(PermissionGuard)
export class LeadLevelRuleController {
  constructor(private readonly svc: LeadLevelRuleService) {}

  @Get('lead-level')
  @RequireCapability('rule:view')
  view(): Promise<LeadLevelRuleView> {
    return this.svc.view();
  }

  @Patch('lead-level')
  @RequireCapability('rule:edit')
  save(@Body() body: unknown, @Req() req: AuthedReq): Promise<LeadLevelRuleView> {
    return this.svc.save(body, { userId: req.user!.userId });
  }
}

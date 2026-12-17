// 查重归一规则端点（M6-02）。
// - GET   /rules/dedup   当前生效规则回显（含默认值/是否已配置/告警）   rule:view
// - PATCH /rules/dedup   保存整份规则（保存即生效，逐项回落 + 告警回传）   rule:edit
import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { DedupRuleService, type DedupRuleView } from './dedup.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('rules')
@UseGuards(PermissionGuard)
export class DedupRuleController {
  constructor(private readonly svc: DedupRuleService) {}

  @Get('dedup')
  @RequireCapability('rule:view')
  view(): Promise<DedupRuleView> {
    return this.svc.view();
  }

  @Patch('dedup')
  @RequireCapability('rule:edit')
  save(@Body() body: unknown, @Req() req: AuthedReq): Promise<DedupRuleView> {
    return this.svc.save(body, { userId: req.user!.userId });
  }
}

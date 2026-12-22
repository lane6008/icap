// 分派与公私海规则端点（M6-05 合并页）。
// - GET   /rules/assign           当前生效规则回显（含默认值/是否已配置/告警/定向规则列表）   rule:view
// - PATCH /rules/assign           保存整份规则（保存即生效，逐项回落 + 告警回传）             rule:edit
// - PATCH /rules/assign/directed  整份保存定向规则（M6-05-03）                          rule:edit + 销售部经理及上级
import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { AssignRuleService, type AssignRuleView, type DirectedRuleRow } from './assign.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('rules')
@UseGuards(PermissionGuard)
export class AssignRuleController {
  constructor(private readonly svc: AssignRuleService) {}

  @Get('assign')
  @RequireCapability('rule:view')
  view(): Promise<AssignRuleView> {
    return this.svc.view();
  }

  @Patch('assign')
  @RequireCapability('rule:edit')
  save(@Body() body: unknown, @Req() req: AuthedReq): Promise<AssignRuleView> {
    return this.svc.save(body, { userId: req.user!.userId });
  }

  /**
   * 整份保存定向规则（M6-05-03）：能力位同 rule:edit，但服务层另按角色收口——
   * 只接受 sales_manager / gm / owner / system_admin，市场部经理等其他 rule:edit 持有者返回 403。
   */
  @Patch('assign/directed')
  @RequireCapability('rule:edit')
  saveDirected(
    @Body() body: unknown,
    @Req() req: AuthedReq,
  ): Promise<{ directedRules: DirectedRuleRow[]; warnings: string[] }> {
    return this.svc.saveDirected(body, { userId: req.user!.userId, roles: req.user!.roles ?? [] });
  }
}

// 审批与委托规则端点（M6-10「审批与委托规则」页）：approval_item 台账读写。
// - GET    /approval          台账列表（审批→会签→委托三段，含委托状态列「—」口径）
// - GET    /approval/options  委托表单的锚定事项候选（启用中的审批/会签行）
// - GET    /approval/:id      详情（审批/会签行附委托清单）
// - POST   /approval          添加事项 / 登记委托（rule:edit）
// - PATCH  /approval/:id      行内修改（rule:edit；行类型不可改）
// 权限口径（用户 2026-12-21 定）：全部人员可见 → GET 不挂能力点（仅登录态，AuthGuardMiddleware 已保证）；
//   部门经理及以上可修改 → 写操作挂既有 rule:edit（两经理 + gm / owner / system_admin），不新增能力点。
import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { ApprovalItemInput } from '@icap/domain';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { ApprovalService } from './approval.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('approval')
@UseGuards(PermissionGuard)
export class ApprovalController {
  constructor(private readonly svc: ApprovalService) {}

  @Get()
  list(
    @Query('kind') kind?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ): Promise<Record<string, unknown>[]> {
    return this.svc.list({ kind, q, limit: limit ? Number(limit) : undefined });
  }

  @Get('options')
  options(): Promise<{ value: number; label: string }[]> {
    return this.svc.options();
  }

  @Get('enforcer-candidates')
  enforcerCandidates(): Promise<{ value: string; label: string; kind: string }[]> {
    return this.svc.enforcerCandidates();
  }

  @Get(':id')
  detail(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.svc.detail(Number(id));
  }

  @Post()
  @RequireCapability('rule:edit')
  create(@Body() body: Omit<ApprovalItemInput, 'kind'> & { kind?: string | null }, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.svc.create(body ?? {}, req.user!.userId);
  }

  @Patch(':id')
  @RequireCapability('rule:edit')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.svc.update(Number(id), body ?? {}, req.user!.userId);
  }
}

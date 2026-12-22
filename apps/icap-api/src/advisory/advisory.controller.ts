// 预警与建议端点（WP-26 / M4-06）。
// - GET  /advisory              建议卡列表（advisory:view；可按 status/kind/audience 过滤）。
// - POST /advisory/generate     规则扫描生成建议卡（advisory:decide；只读业务表，不执行业务动作）。
// - POST /advisory/:id/adopt    人工确认采纳：workbench 级真实执行改派/回收/入队，management 级仅确认留痕（advisory:decide）。
// - POST /advisory/:id/dismiss  忽略：必须附理由留痕（advisory:decide）。
import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { AdvisoryService } from './advisory.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('advisory')
@UseGuards(PermissionGuard)
export class AdvisoryController {
  constructor(private readonly advisory: AdvisoryService) {}

  @Get()
  @RequireCapability('advisory:view')
  async list(@Query('status') status?: string, @Query('kind') kind?: string, @Query('audience') audience?: string, @Query('limit') limit?: string): Promise<unknown[]> {
    return this.advisory.list({ status: status || undefined, kind: kind || undefined, audience: audience || undefined, limit: limit ? Number(limit) : undefined });
  }

  @Post('generate')
  @RequireCapability('advisory:decide')
  async generate(@Req() req: AuthedReq): Promise<{ created: number; skipped: number; items: { id: string; kind: string; title: string }[] }> {
    return this.advisory.generate(req.user?.userId ?? null);
  }

  @Post(':id/adopt')
  @RequireCapability('advisory:decide')
  async adopt(
    @Param('id') id: string,
    @Body() body: { note?: string },
    @Req() req: AuthedReq,
  ): Promise<{ id: number; status: string; outcome: Record<string, unknown> }> {
    return this.advisory.adopt(Number(id), body.note?.trim() || undefined, req.user?.userId ?? null);
  }

  @Post(':id/dismiss')
  @RequireCapability('advisory:decide')
  async dismiss(
    @Param('id') id: string,
    @Body() body: { reason: string },
    @Req() req: AuthedReq,
  ): Promise<{ id: number; status: string }> {
    return this.advisory.dismiss(Number(id), body.reason, req.user?.userId ?? null);
  }
}

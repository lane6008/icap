// 背调端点（WP-11 / M3-01）。销售执行业务背调，主管及以上人工"确认可开发"。
// - POST /diligence/run            执行背调（diligence:run，快/深调 + 合规筛查 + 红线冻结）
// - GET  /diligence/pending        待人工审核队列（diligence:view）
// - GET  /diligence/:id            报告详情（diligence:view）
// - POST /diligence/:id/review     人工审核：approved/overridden（diligence:review，红线不得直接批准）
// - POST /diligence/gate           主动触达门（diligence:view，供首响/跟单执行前校验）
import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { ReviewStatus } from '@icap/domain';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { DiligenceService, type DiligenceReport, type RunDiligenceInput } from './diligence.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('diligence')
@UseGuards(PermissionGuard)
export class DiligenceController {
  constructor(private readonly diligence: DiligenceService) {}

  @Post('run')
  @RequireCapability('diligence:run')
  async run(@Body() body: RunDiligenceInput, @Req() req: AuthedReq): Promise<DiligenceReport> {
    return this.diligence.run({ ...body, actorUserId: req.user?.userId });
  }

  @Get('pending')
  @RequireCapability('diligence:view')
  async pending(): Promise<unknown[]> {
    return this.diligence.listPending();
  }

  @Post('gate')
  @RequireCapability('diligence:view')
  async gate(@Body() body: { inquiryId?: number; customerId?: number }): Promise<{ canOutreach: boolean; freeze: boolean; reason: string }> {
    return this.diligence.checkOutreachGate({
      inquiryId: body.inquiryId != null ? Number(body.inquiryId) : undefined,
      customerId: body.customerId != null ? Number(body.customerId) : undefined,
    });
  }

  @Get(':id')
  @RequireCapability('diligence:view')
  async get(@Param('id') id: string): Promise<unknown> {
    return this.diligence.getReport(Number(id));
  }

  @Post(':id/review')
  @RequireCapability('diligence:review')
  async review(
    @Param('id') id: string,
    @Body() body: { to: ReviewStatus; reason?: string },
    @Req() req: AuthedReq,
  ): Promise<{ reviewStatus: ReviewStatus }> {
    return this.diligence.review(Number(id), body.to, body.reason, req.user!.userId);
  }
}

// 报价单/审批端点（WP-13 / M3-03-01/03/06/07）。
// - POST /quotation                    建报价草稿（quotation:create）
// - POST /quotation/:id/submit         提交审批（quotation:submit；缺要素禁提审，自决自动生成已批记录）
// - POST /quotation/:id/approve        上级批准（quotation:approve；非自决须严格上级）
// - POST /quotation/:id/reject         驳回回草稿（quotation:approve）
// - POST /quotation/nodes/:id/decide   职能会签决定（countersign:decide）
// - POST /quotation/:id/revise         另起新版本（quotation:create；已批准版本不可覆盖）
// - GET  /quotation/:id                详情（quotation:view）
// - GET  /quotation/:id/cost           核价视图（quotation:view；成本链按 scope 脱敏）
import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { QuotationService, type CreateQuotationInput } from './quotation.service.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('quotation')
@UseGuards(PermissionGuard)
export class QuotationController {
  constructor(private readonly quotation: QuotationService) {}

  @Post()
  @RequireCapability('quotation:create')
  async create(@Body() body: CreateQuotationInput, @Req() req: AuthedReq) {
    return this.quotation.create({ ...body, actorUserId: req.user!.userId });
  }

  @Post(':id/submit')
  @RequireCapability('quotation:submit')
  async submit(@Param('id') id: string, @Req() req: AuthedReq) {
    return this.quotation.submit(Number(id), req.user!.userId);
  }

  @Post(':id/approve')
  @RequireCapability('quotation:approve')
  async approve(@Param('id') id: string, @Req() req: AuthedReq) {
    return this.quotation.approve(Number(id), req.user!.userId);
  }

  @Post(':id/reject')
  @RequireCapability('quotation:approve')
  async reject(@Param('id') id: string, @Body() body: { reason?: string }, @Req() req: AuthedReq) {
    return this.quotation.reject(Number(id), body.reason ?? '', req.user!.userId);
  }

  @Post('nodes/:id/decide')
  @RequireCapability('countersign:decide')
  async decide(@Param('id') id: string, @Body() body: { to: 'approved' | 'rejected'; reason?: string }, @Req() req: AuthedReq) {
    return this.quotation.decideNode(Number(id), body.to, body.reason, req.user!.userId);
  }

  @Post(':id/revise')
  @RequireCapability('quotation:create')
  async revise(@Param('id') id: string, @Body() body: Partial<CreateQuotationInput>, @Req() req: AuthedReq) {
    return this.quotation.revise(Number(id), body, req.user!.userId);
  }

  @Get(':id')
  @RequireCapability('quotation:view')
  async get(@Param('id') id: string): Promise<unknown> {
    return this.quotation.getQuotation(Number(id));
  }

  @Get(':id/cost')
  @RequireCapability('quotation:view')
  async cost(@Param('id') id: string, @Req() req: AuthedReq) {
    return this.quotation.viewCost(Number(id), req.user?.roles ?? []);
  }
}

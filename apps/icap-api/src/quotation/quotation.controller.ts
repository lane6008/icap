// 报价单/审批端点（WP-13 / M3-03-01/03/06/07）。
// - GET  /quotation/pending-inquiries  待报价询盘列表（quotation:view；报价环节全部待办）
// - GET  /quotation/draft-preview      报价要素预填回显（quotation:view；只读，不落库）
// - POST /quotation                    建报价草稿（quotation:create）
// - POST /quotation/:id/submit         提交审批（quotation:submit；缺要素禁提审，自决自动生成已批记录）
// - POST /quotation/:id/approve        上级批准（quotation:approve；非自决须严格上级）
// - POST /quotation/:id/reject         驳回回草稿（quotation:approve）
// - POST /quotation/nodes/:id/decide   职能会签决定（countersign:decide）
// - POST /quotation/:id/revise         另起新版本（quotation:create；已批准版本不可覆盖）
// - GET  /quotation/:id                详情（quotation:view；附带该单待决职能会签节点，供按单号兜底会签）
// - GET  /quotation/:id/cost           核价视图（quotation:view；成本链按 scope 脱敏）
import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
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

  @Get('pending-inquiries')
  @RequireCapability('quotation:view')
  async pendingInquiries(@Req() req: AuthedReq): Promise<Record<string, unknown>[]> {
    return this.quotation.listPendingInquiries(req.user!.userId);
  }

  // 静态路由必须声明在 :id 之前（Nest 按声明顺序匹配，否则 pending-inquiries / draft-preview 会被 :id 吞掉）
  @Get('draft-preview')
  @RequireCapability('quotation:view')
  async draftPreview(@Query('inquiryId') inquiryId: string): Promise<Record<string, unknown>> {
    const id = Number(inquiryId);
    if (!Number.isFinite(id) || id <= 0) throw new BadRequestException('询盘编号非法');
    return this.quotation.draftPreview(id);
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

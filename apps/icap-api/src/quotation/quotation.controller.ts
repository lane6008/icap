// 报价单/审批端点（WP-13 / M3-05-01/03/06/07）。
// - GET  /quotation/pending-inquiries  待报价询盘列表（quotation:view；报价环节全部待办）
// - GET  /quotation/quoted-inquiries   已报价商机列表（quotation:view；已出过报价单的询盘）
// - GET  /quotation/draft-preview      报价要素预填回显（quotation:view；只读，不落库）
// - POST /quotation                    建报价草稿（quotation:create）
// - POST /quotation/:id/submit         提交审批（quotation:submit；缺要素禁提审，自决生成上级已批留痕但仍需财务会签）
// - POST /quotation/:id/approve        上级批准（quotation:approve；非自决须严格上级）
// - POST /quotation/:id/reject         驳回回草稿（quotation:approve）
// - POST /quotation/nodes/:id/decide   职能会签决定（countersign:decide；仅被指账号或 gm/owner/system_admin）
// - POST /quotation/:id/revise         另起新版本（quotation:create；已批准版本不可覆盖）
// - POST /quotation/:id/modify         就地修改并重新提交会签（quotation:submit；调出已有单改后清旧节点、重过要素门、回 pending_review）
// - POST /quotation/:id/cancel         取消/作废报价单（quotation:create；置 voided + 撤销未决节点，S6 且无其它已批单时回退 S6→S5）
// - GET  /quotation/:id                详情（quotation:view；附带该单待决职能会签节点，供按单号兜底会签）
// - GET  /quotation/:id/edit-preview   修改表单初值回显（quotation:view；只读，映射为 create 表单同名字段）
// - GET  /quotation/:id/cost           核价视图（quotation:view；成本链按 scope 脱敏）
// - GET  /quotation/doc-preview        专业报价单工作台初值与纸面视图（quotation:view；按 quotationId 或 inquiryId 取单，合并要素/单据资料/客户与卖方记忆）
// - POST /quotation/doc-render         专业报价单表单实时渲染 DocSheet（quotation:view；不落库，DRAFT 状态以库内为准）
// - POST /quotation/doc-save           保存报价单资料并同步 15 要素（quotation:submit；submit=true 时重过要素硬门并重新提交会签）
// - POST /quotation/doc-export         导出标准报价单 Word(.docx) / Excel(.xlsx)（quotation:view；缺项硬门、作废禁导、未批准带 DRAFT、写审计）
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
    return this.quotation.decideNode(Number(id), body.to, body.reason, { userId: req.user!.userId, roles: req.user!.roles ?? [] });
  }

  @Post(':id/revise')
  @RequireCapability('quotation:create')
  async revise(@Param('id') id: string, @Body() body: Partial<CreateQuotationInput>, @Req() req: AuthedReq) {
    return this.quotation.revise(Number(id), body, req.user!.userId);
  }

  // 就地修改并重新提交会签（M3-05 待报价询盘行内「修改」）：需 quotation:submit（本动作以重新提审收尾）。
  @Post(':id/modify')
  @RequireCapability('quotation:submit')
  async modify(@Param('id') id: string, @Body() body: Partial<CreateQuotationInput>, @Req() req: AuthedReq) {
    return this.quotation.modifyAndResubmit(Number(id), body, req.user!.userId);
  }

  // 取消（作废）报价单（M3-05 待报价询盘行内「取消」）：需 quotation:create（出单人可撤回自己的单）。
  @Post(':id/cancel')
  @RequireCapability('quotation:create')
  async cancel(@Param('id') id: string, @Body() body: { reason?: string }, @Req() req: AuthedReq) {
    return this.quotation.cancel(Number(id), body.reason ?? '', req.user!.userId);
  }

  @Get('pending-inquiries')
  @RequireCapability('quotation:view')
  async pendingInquiries(@Req() req: AuthedReq): Promise<Record<string, unknown>[]> {
    return this.quotation.listPendingInquiries(req.user!.userId);
  }

  // 已报价商机列表（M3-05 页面下部）：已出过报价单的询盘，行内可看报价单 / 重新报价
  @Get('quoted-inquiries')
  @RequireCapability('quotation:view')
  async quotedInquiries(@Req() req: AuthedReq): Promise<Record<string, unknown>[]> {
    return this.quotation.listQuotedInquiries(req.user!.userId);
  }

  // 静态路由必须声明在 :id 之前（Nest 按声明顺序匹配，否则 pending-inquiries / draft-preview 会被 :id 吞掉）
  @Get('draft-preview')
  @RequireCapability('quotation:view')
  async draftPreview(@Query('inquiryId') inquiryId: string): Promise<Record<string, unknown>> {
    const id = Number(inquiryId);
    if (!Number.isFinite(id) || id <= 0) throw new BadRequestException('询盘编号非法');
    return this.quotation.draftPreview(id);
  }

  // 专业报价单静态路由必须声明在 @Get(':id') 之前，避免被 :id 吞掉。
  @Get('doc-preview')
  @RequireCapability('quotation:view')
  async docPreview(@Query('quotationId') quotationId: string | undefined, @Query('inquiryId') inquiryId: string | undefined, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    const qid = quotationId != null && quotationId !== '' ? Number(quotationId) : null;
    const iid = inquiryId != null && inquiryId !== '' ? Number(inquiryId) : null;
    if ((qid != null && (!Number.isFinite(qid) || qid <= 0)) || (iid != null && (!Number.isFinite(iid) || iid <= 0))) {
      throw new BadRequestException('报价单编号或询盘编号非法');
    }
    return this.quotation.docPreview({ quotationId: qid, inquiryId: iid }, req.user!.userId);
  }

  @Post('doc-render')
  @RequireCapability('quotation:view')
  async docRender(@Body() body: Record<string, unknown>, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.quotation.renderDoc(body, req.user!.userId);
  }

  @Post('doc-save')
  @RequireCapability('quotation:submit')
  async docSave(@Body() body: Record<string, unknown>, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    const id = Number(body.quotationId ?? body.id);
    if (!Number.isFinite(id) || id <= 0) throw new BadRequestException('报价单编号非法');
    return this.quotation.saveDoc(id, body, req.user!.userId, body.submit === true);
  }

  @Post('doc-export')
  @RequireCapability('quotation:view')
  async docExport(@Body() body: Record<string, unknown>, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    const id = Number(body.quotationId ?? body.id);
    if (!Number.isFinite(id) || id <= 0) throw new BadRequestException('报价单编号非法');
    return this.quotation.exportDoc(id, body, { userId: req.user!.userId });
  }

  @Get(':id')
  @RequireCapability('quotation:view')
  async get(@Param('id') id: string): Promise<unknown> {
    return this.quotation.getQuotation(Number(id));
  }

  // 修改表单初值回显（只读）：按报价单号取当前值映射为表单字段（与 create 表单同名）。
  @Get(':id/edit-preview')
  @RequireCapability('quotation:view')
  async editPreview(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.quotation.editPreview(Number(id));
  }

  @Get(':id/cost')
  @RequireCapability('quotation:view')
  async cost(@Param('id') id: string, @Req() req: AuthedReq) {
    return this.quotation.viewCost(Number(id), req.user?.roles ?? []);
  }
}

// 外贸工具箱端点（WP-18）。只读计算 + 审计，无业务表写入；沿用所属单据既有 capability（不新增能力点）。
// - POST /toolbox/first-response   {inquiryId}            首响 SLA 倒计时（workbench:view）
// - POST /toolbox/won-checklist    {inquiryId}            赢单凭证 Checklist（won:confirm）
// - POST /toolbox/quotation-diff   {quotationId}          报价版本 Diff（quotation:view）
// - POST /toolbox/lead-time        {orderDate,...}        交期试算（workbench:view）
// - POST /toolbox/container        {lengthCm,...}         CBM 与柜型估算（workbench:view）
import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { CartonSpec } from '@icap/domain';
import { ToolboxService } from './toolbox.service.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('toolbox')
@UseGuards(PermissionGuard)
export class ToolboxController {
  constructor(private readonly tools: ToolboxService) {}

  @Post('first-response')
  @RequireCapability('workbench:view')
  firstResponse(@Body() body: { inquiryId: number }, @Req() req: AuthedReq): Promise<unknown> {
    return this.tools.firstResponse(Number(body.inquiryId), req.user!.userId);
  }

  @Post('won-checklist')
  @RequireCapability('won:confirm')
  wonChecklist(@Body() body: { inquiryId: number }, @Req() req: AuthedReq): Promise<unknown> {
    return this.tools.wonChecklist(Number(body.inquiryId), req.user!.userId);
  }

  @Post('quotation-diff')
  @RequireCapability('quotation:view')
  quotationDiff(@Body() body: { quotationId: number }, @Req() req: AuthedReq): Promise<unknown> {
    return this.tools.quotationDiff(Number(body.quotationId), req.user!.userId);
  }

  @Post('lead-time')
  @RequireCapability('workbench:view')
  leadTime(@Body() body: { orderDate?: string | null; productionDays?: number | null; transitDays?: number | null }, @Req() req: AuthedReq): Promise<unknown> {
    return this.tools.leadTime(body, req.user!.userId);
  }

  @Post('container')
  @RequireCapability('workbench:view')
  container(@Body() body: CartonSpec, @Req() req: AuthedReq): Promise<unknown> {
    return this.tools.container(body, req.user!.userId);
  }
}

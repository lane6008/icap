// 外贸工具箱端点（WP-18）。只读计算 + 审计，无业务表写入；沿用所属单据既有 capability。
// - POST /toolbox/first-response   {inquiryId}            首响 SLA 倒计时（workbench:view）
// - POST /toolbox/won-checklist    {inquiryId}            赢单凭证 Checklist（won:confirm）
// - POST /toolbox/quotation-diff   {quotationId}          报价版本 Diff（quotation:view）
// - POST /toolbox/lead-time        {orderDate,...}        交期试算（workbench:view）
// - POST /toolbox/container        {lengthCm,...}         CBM 与柜型估算（workbench:view）
// - POST /toolbox/inbound-scan     {text}                 入站注入安全检测（guardrail:scan，2026-12-15 自 M9 安全护栏迁入）
// - POST /toolbox/outbound-scan    {text}                 出境数据防泄漏扫描（guardrail:scan，同上）
// 注：两个扫描端点只做「贴一段文本的只读检测」并写审计，不读业务数据、不写业务库、不带任何配置权；
//     策略 / 快照 / 熔断仍属 M9 安全护栏（guardrail:edit，仅系统管理员）。
import { BadRequestException, Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { CartonSpec } from '@icap/domain';
import { ToolboxService } from './toolbox.service.js';
import { GuardrailService } from '../guardrail/guardrail.service.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

/** 单次检测文本上限：工具箱面向业务人员粘贴文本，超长直接拒（避免滥用与留痕膨胀）。 */
const SCAN_TEXT_MAX = 10_000;

/** 扫描入参校验：必须是非空文本且不超上限（空白与超长一律 400，不静默截断）。 */
function scanText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  if (!text.trim()) throw new BadRequestException('请先填写要检测的文本');
  if (text.length > SCAN_TEXT_MAX) throw new BadRequestException(`文本过长（上限 ${SCAN_TEXT_MAX} 字），请分段检测`);
  return text;
}

@Controller('toolbox')
@UseGuards(PermissionGuard)
export class ToolboxController {
  constructor(
    private readonly tools: ToolboxService,
    private readonly guard: GuardrailService,
  ) {}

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

  /** 入站注入安全检测：高危拒绝入上下文，中危清洗后放行；全程留痕（业务人员可用）。 */
  @Post('inbound-scan')
  @RequireCapability('guardrail:scan')
  inboundScan(@Body() body: { text?: string }, @Req() req: AuthedReq): Promise<unknown> {
    return this.guard.scanInbound(scanText(body?.text), req.user!.userId);
  }

  /** 出境数据防泄漏扫描：凭据 / 成本阻断，个人信息脱敏后放行；全程留痕（业务人员可用）。 */
  @Post('outbound-scan')
  @RequireCapability('guardrail:scan')
  outboundScan(@Body() body: { text?: string }, @Req() req: AuthedReq): Promise<unknown> {
    return this.guard.scanOutbound(scanText(body?.text), req.user!.userId);
  }
}

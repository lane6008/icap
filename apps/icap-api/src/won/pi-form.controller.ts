// PI 制作与会签端点（M3-07「PI修改」/ M3-01「赢单」跳转打开 PI 制作表单 / M6-09「PI会签」执行链）。
// 独立挂 /won/pi-form 前缀，避开既有 GET /won/pi/:inquiryId 参数路由（签署件读取）冲突。
// 权限口径：不新增能力点、不挂单一报价能力点（避免误拦无 quotation:view/submit 的治理层兜底人及运营岗财务/产品会签人），
//   统一仅要求登录态（PermissionGuard + AuthGuardMiddleware），由 PiFormService 逐单硬校验：
//   · 保存草稿 / 提交会签：仅询盘归属人本人（person_id 口径）或 gm/owner/system_admin 治理层兜底；
//   · 会签决定：仅节点被指会签人 / 其 M6-09 受托人 / 系统外节点与治理层兜底，全部写 agent_audit_event。
//   PI 会签为财务/法务/产品/总经理四方并行节点（0081）：一次提交各生成一条待决节点，全部放行整单生效、任一否决整单退回。
import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { PiFormService } from './pi-form.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('won/pi-form')
@UseGuards(PermissionGuard)
export class PiFormController {
  constructor(private readonly piForm: PiFormService) {}

  @Get('preview')
  async preview(@Query('inquiryId') inquiryId: string): Promise<Record<string, unknown>> {
    return this.piForm.preview(Number(inquiryId));
  }

  @Get('list')
  async list(@Query('inquiryId') inquiryId: string | undefined, @Query('status') status: string | undefined, @Query('limit') limit: string | undefined, @Req() req: AuthedReq): Promise<Record<string, unknown>[]> {
    return this.piForm.list({ inquiryId, status, limit }, { userId: Number(req.user?.userId), roles: req.user?.roles ?? [] });
  }

  @Post('render')
  renderPreview(@Body() body: Record<string, unknown>): Record<string, unknown> {
    return this.piForm.renderPreview(body);
  }

  @Post('export')
  async exportDoc(@Body() body: Record<string, unknown>, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.piForm.exportDoc(body, { userId: Number(req.user?.userId), roles: req.user?.roles ?? [] });
  }

  @Post('draft')
  async saveDraft(@Body() body: Record<string, unknown>, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.piForm.saveDraft(body, { userId: Number(req.user?.userId), roles: req.user?.roles ?? [] });
  }

  @Post('submit')
  async submit(@Body() body: Record<string, unknown>, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.piForm.submit(body, { userId: Number(req.user?.userId), roles: req.user?.roles ?? [] });
  }

  @Post('nodes/:nodeId/decide')
  async decideNode(@Param('nodeId') nodeId: string, @Body() body: { to?: string; reason?: string }, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.piForm.decideNode(Number(nodeId), String(body.to ?? ''), body.reason, { userId: Number(req.user?.userId), roles: req.user?.roles ?? [] });
  }
}

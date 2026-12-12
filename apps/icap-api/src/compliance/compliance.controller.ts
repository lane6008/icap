// 跨境合规门禁 + 规则上线端点（WP-17）。均限 compliance:manage（system_admin/gm/owner；销售链显式 deny）。
// - GET  /compliance/gate            门禁状态（放行/回落 + 原因）
// - POST /compliance/gate/attest     联签/回写三要素（PIA/出境路径/法定路径）
// - GET  /compliance/rules           已上线规则（M6-01/03）
// - POST /compliance/rules/collection 上线采集过滤规则（M6-01）
// - POST /compliance/rules/diligence  上线分渠道背调规则（M6-03）
// - GET  /compliance/export-manifest  出境字段最小化清单（白名单）
import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { CollectionFilterRule } from '@icap/domain';
import { ComplianceService } from './compliance.service.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('compliance')
@UseGuards(PermissionGuard)
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  @Get('gate')
  @RequireCapability('compliance:manage')
  gate(): Promise<unknown> {
    return this.compliance.gateStatus();
  }

  @Post('gate/attest')
  @RequireCapability('compliance:manage')
  attest(
    @Body() body: { piaApproved: boolean; exportPathConfirmed: boolean; lawfulBasis: string | null; reviewDocRef?: string; note?: string },
    @Req() req: AuthedReq,
  ): Promise<unknown> {
    return this.compliance.recordAttestation(req.user!.userId, body);
  }

  @Get('rules')
  @RequireCapability('compliance:manage')
  rules(): Promise<unknown> {
    return this.compliance.getRules();
  }

  @Post('rules/collection')
  @RequireCapability('compliance:manage')
  saveCollection(@Body() body: Partial<CollectionFilterRule>, @Req() req: AuthedReq): Promise<unknown> {
    return this.compliance.saveCollectionRules(req.user!.userId, body);
  }

  @Post('rules/diligence')
  @RequireCapability('compliance:manage')
  saveDiligence(
    @Body() body: Record<string, { plan?: string; dataSources?: string[]; redlineList?: string }>,
    @Req() req: AuthedReq,
  ): Promise<unknown> {
    return this.compliance.saveDiligenceRules(req.user!.userId, body);
  }

  @Get('export-manifest')
  @RequireCapability('compliance:manage')
  manifest(): unknown {
    return this.compliance.exportManifest();
  }
}

// 跨境合规门禁 + 规则上线端点（WP-17）。
// 能力分口（M6 业务口 / M8 运维口 区隔，迁移 0045）：
//   * 业务规则（采集过滤 / 背调 / 境外 Agent 审核规则 + 其变更申请）走 rule:view / rule:edit / rule:approve；
//   * 跨境门禁与出境字段清单属运维口，仍限 compliance:manage（system_admin/gm/owner；销售链显式 deny）。
// - GET  /compliance/gate            门禁状态（放行/回落 + 原因）            compliance:manage
// - GET  /compliance/gate/items      门禁三要素逐行列表（页面用；每行带齐三要素供行内联签预填）
// - POST /compliance/gate/attest     联签/回写三要素（PIA/出境路径/法定路径）
// - GET  /compliance/rules           已上线规则（M6-01/03）                   rule:view
// - POST /compliance/rules/collection 上线采集过滤规则（M6-01）                rule:edit
// - POST /compliance/rules/diligence  上线分渠道背调规则（M6-03）              rule:edit
// - GET  /compliance/rules/diligence-verdict  背调通过与不通过判定规则（M6-03）  rule:view
// - POST /compliance/rules/diligence-verdict  上线判定规则（保存即生效）        rule:edit
// - GET  /compliance/export-manifest  出境字段最小化清单（白名单）             compliance:manage
// - GET  /compliance/export-manifest/rows  出境字段逐行列表（页面用；中文名，不直出字段码）
// —— 境外 Agent 审核规则（M6：sg_agent_review）：可维护默认，修改须审核 + 会签后生效 ——
// - GET  /compliance/rules/sg-agent-review           当前生效规则（含强制项告警）  rule:view
// - GET  /compliance/rules/sg-agent-review/items     当前生效规则逐项列表（页面用）rule:view
// - POST /compliance/rules/sg-agent-review/propose   提交变更申请（不生效）        rule:edit
// - GET  /compliance/rule-changes                    变更申请列表（含审核/会签留痕）rule:view
// - POST /compliance/rule-changes/:id/review         审核（不得自审）              rule:approve
// - POST /compliance/rule-changes/:id/countersign    会签（不得与审核人/申请人同人）→ 生效  rule:approve
import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { AgentReviewRule, CollectionFilterRule, DiligenceVerdictRule } from '@icap/domain';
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

  @Get('gate/items')
  @RequireCapability('compliance:manage')
  gateItems(): Promise<Array<Record<string, unknown>>> {
    return this.compliance.gateItems();
  }

  @Post('gate/attest')
  @RequireCapability('compliance:manage')
  async attest(
    @Body() body: { piaApproved: boolean; exportPathConfirmed: boolean; lawfulBasis: string | null; reviewDocRef?: string; note?: string },
    @Req() req: AuthedReq,
  ): Promise<Record<string, unknown>> {
    const g = await this.compliance.recordAttestation(req.user!.userId, body);
    // 页面回显口径：键名走 ops/labels.ts 的中文列名（是否放行 / 门禁结论 / 未放行原因），不直出英文字段名。
    return { gate_allowed: g.allowed, gate_mode: g.mode, gate_reasons: g.reasons, review_doc_ref: g.reviewDocRef };
  }

  @Get('rules')
  @RequireCapability('rule:view')
  rules(): Promise<unknown> {
    return this.compliance.getRules();
  }

  @Post('rules/collection')
  @RequireCapability('rule:edit')
  saveCollection(@Body() body: Partial<CollectionFilterRule>, @Req() req: AuthedReq): Promise<unknown> {
    return this.compliance.saveCollectionRules(req.user!.userId, body);
  }

  @Post('rules/diligence')
  @RequireCapability('rule:edit')
  saveDiligence(
    @Body() body: Record<string, { plan?: string; dataSources?: string[]; redlineList?: string }>,
    @Req() req: AuthedReq,
  ): Promise<unknown> {
    return this.compliance.saveDiligenceRules(req.user!.userId, body);
  }

  @Get('rules/diligence-verdict')
  @RequireCapability('rule:view')
  diligenceVerdict(): Promise<unknown> {
    return this.compliance.getDiligenceVerdict();
  }

  @Post('rules/diligence-verdict')
  @RequireCapability('rule:edit')
  saveDiligenceVerdict(@Body() body: Partial<DiligenceVerdictRule>, @Req() req: AuthedReq): Promise<unknown> {
    return this.compliance.saveDiligenceVerdict(req.user!.userId, body);
  }

  @Get('export-manifest')
  @RequireCapability('compliance:manage')
  manifest(): unknown {
    return this.compliance.exportManifest();
  }

  @Get('export-manifest/rows')
  @RequireCapability('compliance:manage')
  manifestRows(): Array<Record<string, unknown>> {
    return this.compliance.exportManifestRows();
  }

  @Get('rules/sg-agent-review')
  @RequireCapability('rule:view')
  agentRule(): Promise<unknown> {
    return this.compliance.getAgentReviewRule();
  }

  @Get('rules/sg-agent-review/items')
  @RequireCapability('rule:view')
  agentRuleItems(): Promise<Array<Record<string, unknown>>> {
    return this.compliance.agentRuleItems();
  }

  @Post('rules/sg-agent-review/propose')
  @RequireCapability('rule:edit')
  proposeAgentRule(
    @Body() body: { config?: Partial<AgentReviewRule>; reason?: string },
    @Req() req: AuthedReq,
  ): Promise<unknown> {
    return this.compliance.proposeAgentRuleChange(req.user!.userId, body?.config ?? {}, body?.reason ?? '');
  }

  @Get('rule-changes')
  @RequireCapability('rule:view')
  ruleChanges(@Query('status') status?: string, @Query('limit') limit?: string): Promise<Array<Record<string, unknown>>> {
    return this.compliance.listRuleChanges(status, Number(limit ?? 50));
  }

  @Post('rule-changes/:id/review')
  @RequireCapability('rule:approve')
  reviewRuleChange(
    @Param('id') id: string,
    @Body() body: { approve?: boolean; note?: string },
    @Req() req: AuthedReq,
  ): Promise<unknown> {
    return this.compliance.reviewRuleChange(req.user!.userId, Number(id), Boolean(body?.approve), body?.note);
  }

  @Post('rule-changes/:id/countersign')
  @RequireCapability('rule:approve')
  countersignRuleChange(@Param('id') id: string, @Body() body: { note?: string }, @Req() req: AuthedReq): Promise<unknown> {
    return this.compliance.countersignRuleChange(req.user!.userId, Number(id), body?.note);
  }
}

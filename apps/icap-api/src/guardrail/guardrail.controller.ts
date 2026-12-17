// 风控闸门 + 安全护栏端点（WP-14 / M8-05/06）。仅 system_admin 可配置（能力 + 权限矩阵）。
// 注：入站注入安全检测与出境防泄漏扫描已迁至外贸工具箱（POST /toolbox/inbound-scan、/toolbox/outbound-scan，
//     能力 guardrail:scan，业务人员可用）；本页只保留策略 / 快照 / 熔断等配置与治理操作。
// - POST /guardrail/authorize         执行前三态授权（allow/ask/deny，硬规则不可降级）
// - POST /guardrail/policies          保存动作策略（is_hard_rule）
// - GET  /guardrail/policies          动作策略清单（策略名称 / 适用动作 / 决策 / 硬规则 / 状态），供列表页逐行修改
// - GET  /guardrail/snapshots         批量动作快照清单（作用范围 / 影响条数 / 状态），供列表页行内审批与回滚
// - GET  /guardrail/risk-gate/items   闸门项目清单（项目 / 阈值 / 状态），供列表页逐行操作（risk_gate:view 只读）
// - POST /guardrail/risk-gate/change  提交单项阈值变更申请（不立即生效；risk_gate:edit）
// - POST /guardrail/risk-gate/change/:id/approve|reject   审批（不得自审）→ 跑测试集，全通过才生效（risk_gate:edit）
// - GET  /guardrail/risk-gate         读取生效阈值（只读；risk_gate:view）
// - POST /guardrail/circuit-breaker   一键熔断 / 解除
// - POST /guardrail/snapshot          批量动作留快照（超阈值待审批）
// - POST /guardrail/snapshot/:id/approve|rollback   审批放行 / 整轮回滚
// - GET  /guardrail/audit/export      审计导出（≥2 年，traceId 回放）
// 注：整包直存阈值的旧接口已撤下——阈值只能经「申请 → 审批 → 测试集全通过」变更。
import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { GuardrailService, type ActionInput } from './guardrail.service.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('guardrail')
@UseGuards(PermissionGuard)
export class GuardrailController {
  constructor(private readonly guard: GuardrailService) {}

  @Post('authorize')
  @RequireCapability('guardrail:edit')
  authorize(@Body() body: ActionInput, @Req() req: AuthedReq) {
    return this.guard.evaluateAction(body, req.user!.userId);
  }

  @Post('policies')
  @RequireCapability('guardrail:edit')
  savePolicy(@Body() body: { code: string; tool: string; decision: 'allow' | 'ask' | 'deny'; isHardRule: boolean; note?: string; conditions?: Record<string, unknown> }, @Req() req: AuthedReq) {
    return this.guard.savePolicy(body, req.user!.userId);
  }

  @Get('policies')
  @RequireCapability('guardrail:edit')
  listPolicies(): Promise<Array<Record<string, unknown>>> {
    return this.guard.listPolicyRows();
  }

  @Get('snapshots')
  @RequireCapability('guardrail:edit')
  listSnapshots(@Query('limit') limit?: string): Promise<Array<Record<string, unknown>>> {
    return this.guard.listSnapshots(limit ? Number(limit) : 50);
  }

  @Get('risk-gate/items')
  @RequireCapability('risk_gate:view')
  listRiskGateItems(): Promise<Array<Record<string, unknown>>> {
    return this.guard.listRiskGateItems();
  }

  @Post('risk-gate/change')
  @RequireCapability('risk_gate:edit')
  proposeRiskGateChange(@Body() body: { item: string; value: unknown; reason: string }, @Req() req: AuthedReq) {
    return this.guard.proposeRiskGateChange(body, req.user!.userId);
  }

  @Post('risk-gate/change/:id/approve')
  @RequireCapability('risk_gate:edit')
  approveRiskGateChange(@Param('id') id: string, @Req() req: AuthedReq) {
    return this.guard.approveRiskGateChange(Number(id), req.user!.userId);
  }

  @Post('risk-gate/change/:id/reject')
  @RequireCapability('risk_gate:edit')
  rejectRiskGateChange(@Param('id') id: string, @Req() req: AuthedReq) {
    return this.guard.rejectRiskGateChange(Number(id), req.user!.userId);
  }

  @Get('risk-gate')
  @RequireCapability('risk_gate:view')
  getRiskGate(@Query('code') code?: string): Promise<unknown> {
    return this.guard.getRiskGateConfig(code ?? 'default');
  }

  @Post('circuit-breaker')
  @RequireCapability('circuit_breaker:engage')
  breaker(@Body() body: { engaged: boolean }, @Req() req: AuthedReq) {
    return this.guard.engageCircuitBreaker(!!body.engaged, req.user!.userId);
  }

  @Post('snapshot')
  @RequireCapability('guardrail:edit')
  createSnapshot(@Body() body: { scope: string; affectedCount: number; destructive: boolean; refs?: unknown[]; payload?: Record<string, unknown> }, @Req() req: AuthedReq) {
    return this.guard.createSnapshot({ ...body, actorId: req.user!.userId });
  }

  @Post('snapshot/:id/approve')
  @RequireCapability('snapshot:rollback')
  approve(@Param('id') id: string, @Req() req: AuthedReq): Promise<{ status: string }> {
    return this.guard.approveSnapshot(Number(id), req.user!.userId);
  }

  @Post('snapshot/:id/rollback')
  @RequireCapability('snapshot:rollback')
  rollback(@Param('id') id: string, @Req() req: AuthedReq): Promise<{ status: string }> {
    return this.guard.rollbackSnapshot(Number(id), req.user!.userId);
  }

  @Get('audit/export')
  @RequireCapability('audit:export')
  exportAudit(@Query('limit') limit?: string, @Query('traceId') traceId?: string): Promise<unknown[]> {
    return this.guard.exportAudit(limit ? Number(limit) : 500, traceId);
  }
}

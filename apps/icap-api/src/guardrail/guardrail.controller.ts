// 风控闸门 + 安全护栏端点（WP-14 / M8-05/06）。仅 system_admin 可配置（能力 + 权限矩阵）。
// - POST /guardrail/inbound           入站注入识别与清洗（guardrail:edit）
// - POST /guardrail/outbound          出口 DLP 扫描/脱敏（guardrail:edit）
// - POST /guardrail/authorize         执行前三态授权（allow/ask/deny，硬规则不可降级）
// - POST /guardrail/policies          保存动作策略（is_hard_rule）
// - GET  /guardrail/policies          列出生效策略
// - POST /guardrail/risk-gate         保存闸门阈值（测试集保存前跑通才生效）
// - GET  /guardrail/risk-gate         读取生效阈值
// - POST /guardrail/circuit-breaker   一键熔断 / 解除
// - POST /guardrail/snapshot          批量动作留快照（超阈值待审批）
// - POST /guardrail/snapshot/:id/approve|rollback   审批放行 / 整轮回滚
// - GET  /guardrail/audit/export      审计导出（≥2 年，traceId 回放）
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

  @Post('inbound')
  @RequireCapability('guardrail:edit')
  scanInbound(@Body() body: { text: string }, @Req() req: AuthedReq) {
    return this.guard.scanInbound(body.text, req.user!.userId);
  }

  @Post('outbound')
  @RequireCapability('guardrail:edit')
  scanOutbound(@Body() body: { text: string }, @Req() req: AuthedReq) {
    return this.guard.scanOutbound(body.text, req.user!.userId);
  }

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
  listPolicies(): Promise<unknown> {
    return this.guard.listPolicies();
  }

  @Post('risk-gate')
  @RequireCapability('risk_gate:edit')
  saveRiskGate(@Body() body: { code: string; config: Record<string, unknown> }, @Req() req: AuthedReq) {
    return this.guard.saveRiskGateConfig(body.code, body.config as never, req.user!.userId);
  }

  @Get('risk-gate')
  @RequireCapability('risk_gate:edit')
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

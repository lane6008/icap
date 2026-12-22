// 智能分派 + 公私海端点（WP-06）。
// - POST /assign/inquiry/:id     对有效询盘执行分派（assign:execute）
// - POST /assign/manual/:id      手动分派：仅 AI 自动分派未落到人时可用（assign:execute）
// - GET  /assign/candidates      手动分派候选（销售业务画像 + 当前负载；inquiry:view）
// - POST /assign/claim/:id       销售认领公海（ownership:claim）
// - POST /assign/reassign/:id    主管改派（ownership:manage）
// - POST /assign/release/:id     释放回公海（ownership:manage）
// - POST /assign/return/:id      退单：已派单线索退回公海（待分派），阶段一并回 S3 线索分派；理由必填并留痕（ownership:manage）
// - GET  /assign/public          公海列表（publicsea:manage 或 inquiry:view）
// - POST /assign/recycle-sweep   回收扫描（ownership:manage；生产随 BullMQ 定时，本包提供入口；台账「公海回收确认」启用时只落确认待办不释放）
// - POST /assign/recycle-confirm/:id  回收确认（ownership:manage；recycle=确认回收 / keep=保留并重算保护期）
import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { AssignService, type AssignDecision } from './assign.service.js';
import { FunnelService, type ReturnResult } from '../funnel/funnel.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('assign')
@UseGuards(PermissionGuard)
export class AssignController {
  constructor(
    private readonly assign: AssignService,
    private readonly funnel: FunnelService,
  ) {}

  @Post('inquiry/:id')
  @RequireCapability('assign:execute')
  async assignOne(@Param('id') id: string): Promise<AssignDecision> {
    return this.assign.assignInquiryFor(Number(id));
  }

  @Post('manual/:id')
  @RequireCapability('assign:execute')
  async manualAssign(
    @Param('id') id: string,
    @Body() body: { toPersonId: number; reason: string },
    @Req() req: AuthedReq,
  ): Promise<AssignDecision> {
    return this.assign.manualAssign(Number(id), Number(body?.toPersonId), String(body?.reason ?? ''), req.user?.userId ?? null);
  }

  /** 手动分派候选：销售业务画像（区域 / 产品线 / 语言 / 资深级）+ 当前私海负载。 */
  @Get('candidates')
  @RequireCapability('inquiry:view')
  async candidates(): Promise<unknown[]> {
    return this.assign.listCandidates();
  }

  @Post('claim/:id')
  @RequireCapability('ownership:claim')
  async claim(@Param('id') id: string, @Req() req: AuthedReq): Promise<AssignDecision> {
    const user = req.user!;
    // ownership.owner_person_id 存 person 编号，与 icap_user.id 不同源；认领人即归属人，须先换算
    const personId = await this.assign.personIdOf(user.userId);
    if (personId == null) {
      throw new BadRequestException('当前账号未关联人员档案，无法认领');
    }
    return this.assign.claim(Number(id), personId, user.roles ?? [], user.userId);
  }

  @Post('reassign/:id')
  @RequireCapability('ownership:manage')
  async reassign(@Param('id') id: string, @Body() body: { toPersonId: number }, @Req() req: AuthedReq): Promise<AssignDecision> {
    return this.assign.reassign(Number(id), Number(body.toPersonId), req.user?.userId ?? null);
  }

  @Post('release/:id')
  @RequireCapability('ownership:manage')
  async release(@Param('id') id: string, @Req() req: AuthedReq): Promise<{ ok: boolean }> {
    await this.assign.releaseToPublic(Number(id), req.user?.userId ?? null);
    return { ok: true };
  }

  /**
   * 退单（ownership:manage）：已派单线索退回公海（待分派），阶段一并回 S3 线索分派；
   * 理由必填，写入漏斗事件流（事件时间轴可查）与归属备注。
   * 顺序：先校验可退 → 写阶段事件 → 释放归属（阶段不可退时归属不被释放；重试幂等）。
   */
  @Post('return/:id')
  @RequireCapability('ownership:manage')
  async returnToPublic(
    @Param('id') id: string,
    @Body() body: { reason: string },
    @Req() req: AuthedReq,
  ): Promise<{ ok: boolean; inquiryId: number; stageEvent: ReturnResult }> {
    const reason = String(body?.reason ?? '').trim();
    if (reason.length === 0) throw new BadRequestException('退单必须填写理由');
    const inquiryId = Number(id);
    const actorUserId = req.user?.userId ?? null;
    await this.assign.assertReturnable(inquiryId);
    const stageEvent = await this.funnel.submitReturnEvent(inquiryId, { reason, actorUserId });
    await this.assign.returnToPublic(inquiryId, reason, actorUserId);
    return { ok: true, inquiryId, stageEvent };
  }

  @Get('public')
  @RequireCapability('inquiry:view')
  async listPublic(@Query('limit') limit?: string): Promise<unknown[]> {
    return this.assign.listPublic(limit ? Number(limit) : 50);
  }

  @Post('recycle-sweep')
  @RequireCapability('ownership:manage')
  async sweep(): Promise<{ recycled: number; reminded: number; pendingConfirm: number }> {
    return this.assign.runRecycleSweep();
  }

  /**
   * 回收确认（M6-10 台账 sea.recycle_confirm 环节结论）：recycle=确认回收、keep=保留（重算保护期）；
   * 同时闭环 recycle_confirm 待办并留痕（ownership:manage）。
   */
  @Post('recycle-confirm/:id')
  @RequireCapability('ownership:manage')
  async recycleConfirm(
    @Param('id') id: string,
    @Body() body: { decision: 'recycle' | 'keep'; reason?: string },
    @Req() req: AuthedReq,
  ): Promise<{ customerId: number; decision: string; sea: string; protectionEnd: string | null }> {
    return this.assign.confirmRecycle(Number(id), body?.decision, req.user?.userId ?? null, body?.reason);
  }
}

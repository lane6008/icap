// 智能分派 + 公私海端点（WP-06）。
// - POST /assign/inquiry/:id     对有效询盘执行分派（assign:execute）
// - POST /assign/claim/:id       销售认领公海（ownership:claim）
// - POST /assign/reassign/:id    主管改派（ownership:manage）
// - POST /assign/release/:id     释放回公海（ownership:manage）
// - GET  /assign/public          公海列表（publicsea:manage 或 inquiry:view）
// - POST /assign/recycle-sweep   回收扫描（ownership:manage；生产随 BullMQ 定时，本包提供入口）
import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { AssignService, type AssignDecision } from './assign.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('assign')
@UseGuards(PermissionGuard)
export class AssignController {
  constructor(private readonly assign: AssignService) {}

  @Post('inquiry/:id')
  @RequireCapability('assign:execute')
  async assignOne(@Param('id') id: string): Promise<AssignDecision> {
    return this.assign.assignInquiryFor(Number(id));
  }

  @Post('claim/:id')
  @RequireCapability('ownership:claim')
  async claim(@Param('id') id: string, @Req() req: AuthedReq): Promise<AssignDecision> {
    const user = req.user!;
    // ownership.owner_person_id 存 person 编号，与 icap_user.id 不同源；认领人即归属人，须先换算
    const personId = await this.assign.personIdOf(user.userId);
    if (personId == null) {
      throw new BadRequestException('当前账号未关联人员主数据（person），无法认领');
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

  @Get('public')
  @RequireCapability('inquiry:view')
  async listPublic(@Query('limit') limit?: string): Promise<unknown[]> {
    return this.assign.listPublic(limit ? Number(limit) : 50);
  }

  @Post('recycle-sweep')
  @RequireCapability('ownership:manage')
  async sweep(): Promise<{ recycled: number; reminded: number }> {
    return this.assign.runRecycleSweep();
  }
}

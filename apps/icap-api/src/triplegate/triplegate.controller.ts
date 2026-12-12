// 三道关端点（WP-05）。
// - POST /triplegate/process/:rawId  对已入库原始询盘跑三道关并落库（inquiry:qualify）。
// - POST /triplegate/manual          手动新增：入库 + 立即过三道关（不绕过查重/过滤，M2-02）。
// - GET  /triplegate/inquiries       有效询盘列表（inquiry:view）。
// - POST /triplegate/raw/:rawId/adjudicate  台账人工裁定：修正三关当前结论（inquiry:qualify；原始件不可删除）。
import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { TripgateService, type TriageOutcome } from './triplegate.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import type { IdentitySignals } from '@icap/domain';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('triplegate')
@UseGuards(PermissionGuard)
export class TripgateController {
  constructor(private readonly tripgate: TripgateService, private readonly ingest: IngestService) {}

  @Post('process/:rawId')
  @RequireCapability('inquiry:qualify')
  async process(@Param('rawId') rawId: string, @Req() req: AuthedReq): Promise<TriageOutcome> {
    return this.tripgate.processRaw(Number(rawId), { actorUserId: req.user?.userId ?? null });
  }

  @Post('manual')
  @RequireCapability('inquiry:ingest')
  async manual(
    @Body() body: { subject?: string; body: string; lang?: string; identity?: Partial<IdentitySignals> },
    @Req() req: AuthedReq,
  ): Promise<TriageOutcome> {
    // 手动新增先入 inquiry_raw（留痕），再走同一三道关流水线 → 禁止绕过
    const ing = await this.ingest.ingestRaw({
      channel: 'manual',
      rawSubject: body.subject ?? '手动新增询盘',
      rawBody: body.body,
      lang: body.lang ?? null,
    });
    if (ing.rawId == null) throw new Error('手动入库失败');
    return this.tripgate.processRaw(ing.rawId, { identityHints: body.identity, actorUserId: req.user?.userId ?? null });
  }

  @Post('raw/:rawId/adjudicate')
  @RequireCapability('inquiry:qualify')
  async adjudicate(
    @Param('rawId') rawId: string,
    @Body() body: { to: 'active' | 'review' | 'rejected'; level?: string; reason: string },
    @Req() req: AuthedReq,
  ): Promise<{ inquiryId: number; status: string; level: string | null; reviewQueued: boolean; assigned: boolean }> {
    return this.tripgate.adjudicate({
      rawId: Number(rawId),
      to: body.to,
      level: body.level ?? null,
      reason: body.reason,
      actorUserId: req.user?.userId ?? null,
    });
  }

  @Get('inquiries')
  @RequireCapability('inquiry:view')
  async list(
    @Query('level') level?: string,
    @Query('channel') channel?: string,
    @Query('limit') limit?: string,
  ): Promise<unknown[]> {
    return this.tripgate.listValid({ level, channel, limit: limit ? Number(limit) : 50 });
  }
}

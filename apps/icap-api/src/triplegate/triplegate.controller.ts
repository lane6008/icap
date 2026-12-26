// 三道关端点（WP-05）。
// - POST /triplegate/process/:rawId  对已入库原始询盘跑三道关并落库（inquiry:qualify）。
// - POST /triplegate/manual          手动新增：入库 + 立即过三道关（不绕过查重/过滤，M2-02）。
// - GET  /triplegate/inquiries       有效询盘列表（inquiry:view）。
// - POST /triplegate/raw/:rawId/adjudicate  台账人工裁定：修正三关当前结论（inquiry:qualify；原始件不可删除）。
// - POST /triplegate/raw/:rawId/to-manual    转人工：AI 无法判断时挂起为「待审核判断」（不算改判，发起人留痕）。
import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { TripgateService, type AdjudicateGates, type TriageOutcome } from './triplegate.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import type { AgentHints } from './agent.js';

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
    @Body()
    body: {
      subject?: string;
      body: string;
      lang?: string;
      identity?: AgentHints;
      /** 结构化国别（录入表单一字段）：与 identity.country 等价，取其一即可。 */
      country?: string | null;
      destination?: string | null;
    },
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
    // 国别按结构化线索传入①过滤关（采集过滤的剔除/目标国家据此判定）
    const hints: AgentHints = {
      ...body.identity,
      country: body.country ?? body.identity?.country ?? null,
      destination: body.destination ?? body.identity?.destination ?? null,
    };
    return this.tripgate.processRaw(ing.rawId, { identityHints: hints, actorUserId: req.user?.userId ?? null });
  }

  @Post('raw/:rawId/adjudicate')
  @RequireCapability('inquiry:qualify')
  async adjudicate(
    @Param('rawId') rawId: string,
    @Body()
    body: {
      to: 'active' | 'review' | 'rejected' | 'escalate';
      level?: string;
      reason: string;
      /** 三道关人工结论：可传嵌套 gates，也可传平铺字段（操作弹窗按平铺提交）；非法取值由服务层拦。 */
      gates?: { filter?: string; identify?: string; dedup?: string };
      gateFilter?: string;
      gateIdentify?: string;
      gateDedup?: string;
    },
    @Req() req: AuthedReq,
  ): Promise<{
    inquiryId: number;
    status: string;
    level: string | null;
    reviewQueued: boolean;
    assigned: boolean;
    gates?: Record<string, { from: string; to: string }>;
    escalation?: { queueId: number; assignedRole: string; dueAt: string | null };
  }> {
    const gates: AdjudicateGates = {};
    const filter = body.gates?.filter ?? body.gateFilter;
    const identify = body.gates?.identify ?? body.gateIdentify;
    const dedup = body.gates?.dedup ?? body.gateDedup;
    if (filter) gates.filter = filter as AdjudicateGates['filter'];
    if (identify) gates.identify = identify as AdjudicateGates['identify'];
    if (dedup) gates.dedup = dedup as AdjudicateGates['dedup'];
    return this.tripgate.adjudicate({
      rawId: Number(rawId),
      to: body.to,
      level: body.level ?? null,
      reason: body.reason,
      gates,
      actorUserId: req.user?.userId ?? null,
      // 销售线改判须按本人可见范围收口（服务层判定），此处必须透传登录角色。
      actorRoles: req.user?.roles ?? [],
    });
  }

  /** 转人工：AI 无法判断时挂起为「待审核判断」，待人工判断后再走改判；发起人留痕，不改三道关结论。 */
  @Post('raw/:rawId/to-manual')
  @RequireCapability('inquiry:qualify')
  async transferToManual(
    @Param('rawId') rawId: string,
    @Body() body: { reason: string },
    @Req() req: AuthedReq,
  ): Promise<{ inquiryId: number; status: string; reviewQueued: boolean; queueId: number | null; alreadyPending: boolean; traceId: string }> {
    return this.tripgate.transferToManual({
      rawId: Number(rawId),
      reason: String(body?.reason ?? ''),
      actorUserId: req.user?.userId ?? null,
    });
  }

  @Get('inquiries')
  @RequireCapability('inquiry:view')
  async list(
    @Query('level') level?: string,
    @Query('channel') channel?: string,
    @Query('limit') limit?: string,
    @Query('scope') scope?: string,
    @Query('includeReview') includeReview?: string,
    @Query('wonReady') wonReady?: string,
    @Req() req?: AuthedReq,
  ): Promise<unknown[]> {
    return this.tripgate.listValid({
      level,
      channel,
      limit: limit ? Number(limit) : 50,
      // scope=mine：只返回「本人有权查看」的询盘（M3 转化漏斗线索列表）；缺省=全量（M2 市场部视图）。
      mine: scope === 'mine',
      // includeReview=1：一并列出「转人工·待审核判断」（status=review），M2 列表用；缺省只列有效询盘。
      includeReview: includeReview === '1' || includeReview === 'true',
      // wonReady=1：只列「可赢单集」（S6已报价 / S7已寄样 / S8已输单），M3-07 赢单页用；缺省不启用。
      wonReady: wonReady === '1' || wonReady === 'true',
      actorUserId: req?.user?.userId,
    });
  }
}

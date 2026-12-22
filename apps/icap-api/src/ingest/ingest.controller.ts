// 采集入库端点（WP-04 / M2-01-01 采集、M2-02 台账、M2-03 采集数据源、M9-01 数据源配置）。
// - POST /ingest/webhook/:channel  机器入站（官网 Webhook）：共享令牌校验（完整 HMAC/IP 白名单见 WP-14）。
// - POST /ingest/manual            手动新增（过同一入库流水线；三道关在 WP-05 强制，不绕过）。
// - POST /ingest/pull/:channel     主动拉取一个渠道（定时采集入口）。
// - 数据源配置与健康度：GET/POST /ingest/sources、POST /ingest/sources/:id/health。
// - 采集计划（业务口）：PATCH /ingest/sources/:id/plan 与批量 PATCH /ingest/sources/plan（channel:plan，仅 启用 / 业务场景 / 自动采集间隔）。
// - 台账只读：GET /ingest/raw（M2-02，不可改）。
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { PermissionService } from '../auth/permissions.js';
import { IngestService, type IngestResult } from './ingest.service.js';
import type { AccessMode, Channel } from '@icap/domain';
import { isChannel, isFerryScenario } from '@icap/domain';
import type { AdapterPayload } from './adapters.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('ingest')
export class IngestController {
  constructor(
    private readonly ingest: IngestService,
    private readonly perms: PermissionService,
  ) {}

  /** 该调用方是否同时持有采集计划能力（channel:plan）；用于阻止仅持 channel:edit 者改计划字段。 */
  private async hasPlanCapability(req: AuthedReq): Promise<boolean> {
    const user = req.user;
    if (!user) return false;
    const org = await this.perms.loadOrgIdentity(user.userId);
    const res = await this.perms.authorize(
      { userId: user.userId, deptId: org.deptId, teamId: org.teamId, personClass: org.personClass },
      'channel:plan',
      { ownerId: String(user.userId), ownerTeamId: org.teamId || undefined, ownerDeptId: org.deptId || undefined },
    );
    return res.allow;
  }

  // —— 机器入站：官网 Webhook（令牌门控，非会话）——
  @Post('webhook/:channel')
  @HttpCode(202)
  async webhook(
    @Param('channel') channel: string,
    @Headers('x-ingest-token') token: string | undefined,
    @Body() payload: AdapterPayload,
  ): Promise<IngestResult | { code: string }> {
    const secret = process.env.ICAP_INGEST_TOKEN;
    if (!secret) {
      // 未配置入站令牌：明确拒绝，绝不静默接收（对齐 E0 降级不谎报）
      throw new ServiceUnavailableException({ code: 'INGEST_NOT_CONFIGURED', message: '入站令牌未配置' });
    }
    if (!token || token !== secret) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Webhook 令牌无效' });
    if (!isChannel(channel)) return { code: 'UNKNOWN_CHANNEL' };
    return this.ingest.ingestFromAdapter(channel, payload);
  }

  // —— 手动新增（走流水线；三道关 WP-05 强制，不绕过查重/过滤）——
  @Post('manual')
  @UseGuards(PermissionGuard)
  @RequireCapability('inquiry:ingest')
  async manual(
    @Body() body: { subject?: string; body: string; lang?: string; contact?: string; ownerId?: string },
  ): Promise<IngestResult> {
    // 手动无渠道原始 ID → external_ref 置空（允许多条），source=manual；后续三道关在 WP-05 接入
    return this.ingest.ingestRaw({
      channel: 'manual',
      rawSubject: body.subject ?? '手动新增询盘',
      rawBody: body.body,
      lang: body.lang ?? null,
    });
  }

  // —— 主动拉取（定时采集入口）——
  @Post('pull/:channel')
  @UseGuards(PermissionGuard)
  @RequireCapability('inquiry:ingest')
  async pull(
    @Param('channel') channel: string,
    @Query('sourceId') sourceId?: string,
  ): Promise<{ ingested: number; degraded: boolean; errors: string[] }> {
    if (!isChannel(channel)) return { ingested: 0, degraded: true, errors: ['unknown_channel'] };
    return this.ingest.pullChannel(channel as Channel, sourceId ? Number(sourceId) : null);
  }

  // —— 数据源配置（M2-03 / M9-01）——
  // ?scenario=inquiry_collect|background_check 可按业务场景过滤（不传=全量）。
  @Get('sources')
  @UseGuards(PermissionGuard)
  @RequireCapability('source:health')
  async listSources(@Query('scenario') scenario?: string): Promise<unknown[]> {
    return this.ingest.listSources({ scenario });
  }

  @Post('sources')
  @UseGuards(PermissionGuard)
  @RequireCapability('channel:edit')
  async registerSource(
    @Body()
    body: {
      channelType: string;
      label: string;
      region?: 'cn' | 'sg';
      accessMode: string;
      credentialRef?: string;
      quotaRps?: number;
      termsNote?: string;
      scenarios?: string[];
      config?: Record<string, unknown>;
    },
  ): Promise<{ id: number }> {
    return this.ingest.registerSource({
      channelType: body.channelType as Channel,
      label: body.label,
      region: body.region,
      accessMode: body.accessMode as AccessMode,
      credentialRef: body.credentialRef,
      quotaRps: body.quotaRps,
      termsNote: body.termsNote,
      scenarios: body.scenarios,
      config: body.config,
    });
  }

  @Post('sources/:id/health')
  @UseGuards(PermissionGuard)
  @RequireCapability('channel:edit')
  async sourceHealth(@Param('id') id: string, @Body() body: { health: 'ok' | 'degraded' | 'down' }): Promise<{ ok: boolean }> {
    await this.ingest.updateSourceHealth(Number(id), body.health);
    return { ok: true };
  }

  // —— 采集计划批量（业务口）：一次对多个数据源套用同一套采集计划 ——
  // 必须声明在 sources/:id 之前，否则会被参数路由吃掉（:id='plan'）。
  @Patch('sources/plan')
  @UseGuards(PermissionGuard)
  @RequireCapability('channel:plan')
  async updateSourcesPlan(
    @Body() body: { ids?: (number | string)[]; enabled?: boolean; scenarios?: string[]; pullIntervalMin?: number },
  ): Promise<{ ok: boolean; updated: number[]; skipped: { id: number; reason: string }[]; warnings: string[] }> {
    const ids = (Array.isArray(body.ids) ? body.ids : [])
      .map((x) => Number(x))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) {
      throw new BadRequestException({ code: 'NO_SOURCES_SELECTED', message: '请至少选择一个数据源' });
    }
    const res = await this.ingest.updateSourcesPlan(ids, {
      enabled: body.enabled,
      scenarios: body.scenarios,
      pullIntervalMin: body.pullIntervalMin,
    });
    if (res.updated.length === 0) {
      throw new BadRequestException({
        code: 'PLAN_NOT_APPLIED',
        message: `所选数据源均未更新：${res.skipped.map((s) => `#${s.id} ${s.reason}`).join('；')}`,
      });
    }
    return res;
  }

  // —— 修改数据源配置（M9-01，运维口）：仅更新传入字段，渠道类型不可改 ——
  // 采集计划三字段（启用 / 业务场景 / 自动采集间隔）属业务口 channel:plan：
  // 仅持 channel:edit 的调用方不得借本端点改计划，防越权（同时持有 channel:plan 者不受限）。
  @Patch('sources/:id')
  @UseGuards(PermissionGuard)
  @RequireCapability('channel:edit')
  async updateSource(
    @Param('id') id: string,
    @Req() req: AuthedReq,
    @Body()
    body: {
      label?: string;
      region?: 'cn' | 'sg';
      accessMode?: string;
      credentialRef?: string;
      quotaRps?: number;
      termsNote?: string;
      enabled?: boolean;
      scenarios?: string[];
      config?: Record<string, unknown>;
    },
  ): Promise<{ ok: boolean; warnings: string[] }> {
    const planHits = [
      body.enabled !== undefined ? '启用' : null,
      body.scenarios !== undefined ? '业务场景' : null,
      body.config?.pullIntervalMin !== undefined ? '自动采集间隔' : null,
    ].filter((x): x is string => x !== null);
    if (planHits.length > 0 && !(await this.hasPlanCapability(req))) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: `采集计划字段（${planHits.join(' / ')}）需「数据源采集计划」权限，请走采集计划入口`,
      });
    }
    return this.ingest.updateSource(Number(id), {
      label: body.label,
      region: body.region,
      accessMode: body.accessMode as AccessMode | undefined,
      credentialRef: body.credentialRef,
      quotaRps: body.quotaRps,
      termsNote: body.termsNote,
      enabled: body.enabled,
      scenarios: body.scenarios,
      config: body.config,
    });
  }

  // —— 采集计划（业务口）：仅 启用 / 业务场景 / 自动采集间隔；凭据、接入方式、区域、限流仍归运维口 ——
  @Patch('sources/:id/plan')
  @UseGuards(PermissionGuard)
  @RequireCapability('channel:plan')
  async updateSourcePlan(
    @Param('id') id: string,
    @Body() body: { enabled?: boolean; scenarios?: string[]; pullIntervalMin?: number },
  ): Promise<{ ok: boolean; warnings: string[] }> {
    return this.ingest.updateSource(Number(id), {
      enabled: body.enabled,
      scenarios: body.scenarios,
      config: body.pullIntervalMin !== undefined ? { pullIntervalMin: Number(body.pullIntervalMin) } : undefined,
    });
  }

  // —— 按业务场景取可选数据源（M3 背调选源）：挂 diligence:view，不要求 source:health 管理面能力 ——
  @Get('sources/scenario/:scenario')
  @UseGuards(PermissionGuard)
  @RequireCapability('diligence:view')
  async listScenarioSources(
    @Param('scenario') scenario: string,
    @Query('enabledOnly') enabledOnly?: string,
  ): Promise<unknown[]> {
    if (!isFerryScenario(scenario)) return [];
    return this.ingest.listScenarioSources(scenario, { enabledOnly: enabledOnly === '1' || enabledOnly === 'true' });
  }

  // —— 展会名片采集（M2 card）：拖拉图片→mock 解析提取字段→可编辑→确认入库 ——
  @Post('card/parse')
  @UseGuards(PermissionGuard)
  @RequireCapability('inquiry:ingest')
  async parseCards(
    @Body() body: { sourceId: number; files: { name: string; type?: string; size?: number }[] },
  ): Promise<{ fileName: string; fileType?: string; fields: Record<string, string> }[]> {
    return this.ingest.parseCards(Number(body.sourceId), Array.isArray(body.files) ? body.files : []);
  }

  @Post('card/ingest')
  @UseGuards(PermissionGuard)
  @RequireCapability('inquiry:ingest')
  async ingestCards(
    @Body() body: { sourceId: number; cards: { fileName?: string; fields: Record<string, string> }[] },
  ): Promise<{ ingested: number; rawIds: number[] }> {
    return this.ingest.ingestCards(Number(body.sourceId), Array.isArray(body.cards) ? body.cards : []);
  }

  // —— 采集台账（M2-02）：原始件仅追加留痕，只读；带出三道关后的状态，可操作但不可删除 ——
  @Get('raw')
  @UseGuards(PermissionGuard)
  @RequireCapability('inquiry:view')
  async listRaw(
    @Query('channel') channel?: string,
    @Query('state') state?: string,
    @Query('limit') limit?: string,
  ): Promise<unknown[]> {
    return this.ingest.listRaw({
      channel: channel && isChannel(channel) ? (channel as Channel) : undefined,
      state: state && ['unprocessed', 'passed', 'review', 'rejected'].includes(state) ? state : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('raw/:id')
  @UseGuards(PermissionGuard)
  @RequireCapability('inquiry:view')
  async getRaw(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.ingest.getRaw(Number(id));
  }
}

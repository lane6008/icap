// 基础 BI 看板端点（WP-15 / M4-02/02/03、PRD 9.1）。
// 只读聚合 + 物化视图刷新；口径与 9.1 一致（详见 AnalyticsService / @icap/domain/analytics/metrics）。
// - GET  /analytics/overview 经营总览（KPI/趋势/分布/RFM/指标一览，analytics:view）
// - GET  /analytics/funnel   漏斗阶段存量/流量/转化/流失（analytics:view）
// - GET  /analytics/channels 渠道运营统计（analytics:view）
// - GET  /analytics/marketing-roi 市场媒体投放 ROI 统计（读取外部资料库渠道投放表，analytics:view）
// - GET  /analytics/people   销售人员统计（analytics:view）
// - GET  /analytics/sales    首响达标 · 3 次跟进覆盖 · 赢单率 · 报价→赢单 · 成交周期（analytics:view）
// - GET  /analytics/recon    投影 vs 事件流回放对账差异（analytics:view）
// - POST /analytics/refresh  刷新 mv_funnel_stage（analytics:refresh，技术维护）
import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { AnalyticsService } from './analytics.service.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';

@Controller('analytics')
@UseGuards(PermissionGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  @RequireCapability('analytics:view')
  overview(@Query('sinceDays') sinceDays?: string): Promise<unknown> {
    return this.analytics.overview(sinceDays ? Number(sinceDays) : undefined);
  }

  @Get('funnel')
  @RequireCapability('analytics:view')
  funnel(@Query('sinceDays') sinceDays?: string): Promise<unknown> {
    return this.analytics.funnel(sinceDays ? Number(sinceDays) : undefined);
  }

  @Get('channels')
  @RequireCapability('analytics:view')
  channels(@Query('sinceDays') sinceDays?: string): Promise<unknown> {
    return this.analytics.channels(sinceDays ? Number(sinceDays) : undefined);
  }

  @Get('marketing-roi')
  @RequireCapability('analytics:view')
  marketingRoi(@Query('sinceDays') sinceDays?: string, @Query('platform') platform?: string): Promise<unknown> {
    return this.analytics.marketingRoi(sinceDays ? Number(sinceDays) : undefined, platform || undefined);
  }

  @Get('people')
  @RequireCapability('analytics:view')
  people(@Query('sinceDays') sinceDays?: string): Promise<unknown> {
    return this.analytics.people(sinceDays ? Number(sinceDays) : undefined);
  }

  @Get('sales')
  @RequireCapability('analytics:view')
  sales(@Query('sinceDays') sinceDays?: string): Promise<unknown> {
    return this.analytics.sales(sinceDays ? Number(sinceDays) : undefined);
  }

  @Get('recon')
  @RequireCapability('analytics:view')
  recon(@Query('limit') limit?: string): Promise<unknown> {
    return this.analytics.recon(limit ? Number(limit) : undefined);
  }

  @Post('refresh')
  @RequireCapability('analytics:refresh')
  refresh(): Promise<{ refreshedAt: string }> {
    return this.analytics.refresh();
  }
}

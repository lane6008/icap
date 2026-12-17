// DB 自检端点（WP-10 / M8-07、M1-03-03）。仅 system_admin（dbcheck:view）；登录降级由 /health 的 db 字段承载。
// - GET /dbcheck  全量自检报告（overall + 各项 checks）
// - GET /dbcheck/summary  仅失败/告警项（红点直达）
// - GET /dbcheck/checks  逐行列表（项目/结论/明细/指标/处理入口；onlyIssues=true 仅问题项）
// - GET /dbcheck/stats  顶部统计（总数/通过/告警/失败）
// - GET /dbcheck/report 导出用文本报告（文件名 + 正文，前端据此下载；只读不写库）
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { failingChecks, type DbCheckResult, type OverallStatus } from '@icap/domain';
import { DbcheckService } from './dbcheck.service.js';

@Controller('dbcheck')
@UseGuards(PermissionGuard)
export class DbcheckController {
  constructor(private readonly dbcheck: DbcheckService) {}

  @Get()
  @RequireCapability('dbcheck:view')
  async run(): Promise<{ overall: OverallStatus; checks: DbCheckResult[]; at: string }> {
    return this.dbcheck.runAll();
  }

  @Get('summary')
  @RequireCapability('dbcheck:view')
  async summary(): Promise<{ overall: OverallStatus; issues: DbCheckResult[] }> {
    const r = await this.dbcheck.runAll();
    return { overall: r.overall, issues: failingChecks(r.checks) };
  }

  @Get('checks')
  @RequireCapability('dbcheck:view')
  checks(@Query('onlyIssues') onlyIssues?: string): Promise<Array<Record<string, unknown>>> {
    return this.dbcheck.listChecks(onlyIssues === 'true');
  }

  @Get('stats')
  @RequireCapability('dbcheck:view')
  stats(): Promise<{ total: number; ok: number; warn: number; fail: number }> {
    return this.dbcheck.stats();
  }

  @Get('report')
  @RequireCapability('dbcheck:view')
  report(): Promise<{ filename: string; text: string }> {
    return this.dbcheck.report();
  }
}

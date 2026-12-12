// DB 自检端点（WP-10 / M8-07、M1-03-03）。仅 system_admin（dbcheck:view）；登录降级由 /health 的 db 字段承载。
// - GET /dbcheck  全量自检报告（overall + 各项 checks）
// - GET /dbcheck/summary  仅失败/告警项（红点直达）
import { Controller, Get, UseGuards } from '@nestjs/common';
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
}

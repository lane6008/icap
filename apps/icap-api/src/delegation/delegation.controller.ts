// 事件委托端点（原事件委托页退役留档，只读）：旧表 event_delegation 存量已由迁移 0071 并入 approval_item，
// 登记 / 改期 / 撤销写端点已下线（唯一定义入口＝M6-09「审批与委托规则」，见 /approval 端点）。
// - GET /delegations  历史归档列表（delegation:view，仅供对账查询）
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { DelegationService } from './delegation.service.js';

@Controller('delegations')
@UseGuards(PermissionGuard)
export class DelegationController {
  constructor(private readonly svc: DelegationService) {}

  @Get()
  @RequireCapability('delegation:view')
  list(
    @Query('matter') matter?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ): Promise<Record<string, unknown>[]> {
    return this.svc.list({ matter, status, q, limit: limit ? Number(limit) : undefined });
  }
}

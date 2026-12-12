// 系统域示例端点（WP-02A 验收用）：证明"能力 + 范围"判定链在业务侧生效。
// setting:edit 仅 system_admin（company）持有；其余角色访问 → 403。
import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { PermissionGuard } from './permission.guard.js';
import { RequireCapability } from './capability.decorator.js';
import { PermissionService } from './permissions.js';

@Controller('system')
@UseGuards(PermissionGuard)
export class SystemController {
  constructor(private readonly perms: PermissionService) {}

  @Get('settings')
  @RequireCapability('setting:edit')
  settings(): { ok: boolean } {
    return { ok: true };
  }

  // 赢单确认：sales_rep 命中 deny(self) → 403；上级 team/company → 放行。演示 deny 优先 + 严格上级。
  @Post('won-confirm')
  @RequireCapability('won:confirm')
  async confirm(@Body() body: { ownerId?: string }): Promise<{ ok: boolean }> {
    void body;
    return { ok: true };
  }
}

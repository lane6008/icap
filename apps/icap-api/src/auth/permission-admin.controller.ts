// 权限设置控制器（M9-03）：角色 × 功能 双视角矩阵的读写与恢复默认。
// 全部端点需 setting:edit（system_admin 恒有，见安全不变量）；GET 供矩阵页与页面加载。
import { Body, Controller, Get, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from './permission.guard.js';
import { RequireCapability } from './capability.decorator.js';
import { PermissionAdminService, type CapabilityEdit, type MenuMatrix, type PermissionMatrixView } from './permission-admin.service.js';
import type { AuthedUser } from './auth.service.js';

@Controller('system/permission')
@UseGuards(PermissionGuard)
export class PermissionAdminController {
  constructor(private readonly admin: PermissionAdminService) {}

  @Get()
  @RequireCapability('setting:edit')
  matrix(): Promise<PermissionMatrixView> {
    return this.admin.getMatrix();
  }

  @Put('capabilities')
  @RequireCapability('setting:edit')
  async saveCapabilities(@Body() body: { grants?: CapabilityEdit[] }): Promise<{ ok: boolean; count: number }> {
    const grants = Array.isArray(body?.grants) ? body.grants : [];
    await this.admin.applyCapabilityEdits(grants);
    return { ok: true, count: grants.length };
  }

  @Put('menu')
  @RequireCapability('setting:edit')
  async saveMenu(@Body() body: MenuMatrix, @Req() req: Request & { user?: AuthedUser }): Promise<{ ok: boolean }> {
    await this.admin.saveMenu(body, req.user?.userId ?? 0);
    return { ok: true };
  }

  @Post('reset')
  @RequireCapability('setting:edit')
  async reset(): Promise<{ ok: boolean }> {
    await this.admin.resetDefaults();
    return { ok: true };
  }
}

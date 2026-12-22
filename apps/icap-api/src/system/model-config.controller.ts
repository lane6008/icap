// 按业务 Agent 配置大模型选择端点（M9-10 系统设置）。写操作仅 setting:edit（system_admin）。
// - GET   /system/models              维护页列表（12 类 Agent，敏感项不回显；登录态即可）
// - GET   /system/models/options      provider 候选（登录态即可）
// - PATCH /system/models/:agentCode   保存单行（apiKey 留空=不改）
import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { ModelConfigService, type ModelInput } from './model-config.service.js';

@Controller('system/models')
@UseGuards(PermissionGuard)
export class ModelConfigController {
  constructor(private readonly svc: ModelConfigService) {}

  @Get()
  list(): Promise<Record<string, unknown>[]> {
    return this.svc.listAll();
  }

  @Get('options')
  options(): { value: string; label: string }[] {
    return this.svc.options();
  }

  @Patch(':agentCode')
  @RequireCapability('setting:edit')
  update(@Param('agentCode') agentCode: string, @Body() body: ModelInput): Promise<Record<string, unknown>> {
    return this.svc.update(agentCode, body);
  }
}

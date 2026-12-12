// 管理工作台任务定义端点（M8 系统设置）。写操作仅 setting:edit（system_admin）。
// - GET    /system/workbench-tasks        维护页列表（含停用项）
// - POST   /system/workbench-tasks        新增业务定义
// - PATCH  /system/workbench-tasks/:id    编辑（含启停 / 改处理角色）
// - DELETE /system/workbench-tasks/:id    软删除
import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { WorkbenchTaskService, type TaskInput } from './workbench-task.service.js';

@Controller('system/workbench-tasks')
@UseGuards(PermissionGuard)
export class WorkbenchTaskController {
  constructor(private readonly svc: WorkbenchTaskService) {}

  @Get()
  @RequireCapability('setting:edit')
  list(): Promise<Record<string, unknown>[]> {
    return this.svc.listAll();
  }

  @Post()
  @RequireCapability('setting:edit')
  create(@Body() body: TaskInput): Promise<Record<string, unknown>> {
    return this.svc.create(body);
  }

  @Patch(':id')
  @RequireCapability('setting:edit')
  update(@Param('id') id: string, @Body() body: TaskInput): Promise<Record<string, unknown>> {
    return this.svc.update(Number(id), body);
  }

  @Delete(':id')
  @RequireCapability('setting:edit')
  remove(@Param('id') id: string): Promise<{ id: number; removed: boolean }> {
    return this.svc.remove(Number(id));
  }
}

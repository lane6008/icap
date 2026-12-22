// M4-07 资料导入与 BI 外部数据读取端点（挂载在 /analytics 命名空间下，明确归属 BI 模块调用）。
// - GET    /analytics/external-datasets              外部资料列表 + 总体汇总（external_data:view）
// - GET    /analytics/external-datasets/summary      BI 看板专用外部资料汇总（external_data:view）
// - GET    /analytics/external-datasets/:id          外部资料详情（含表格 headers/rows 供 BI 读取，external_data:view）
// - GET    /analytics/external-datasets/:id/file     下载原始文件 base64（external_data:view）
// - POST   /analytics/external-datasets              导入外部资料（表格解析行列 / 文档归档，external_data:import）
// - DELETE /analytics/external-datasets/:id          软删除外部资料（external_data:import）
// 边界：仅落 external_bi_dataset 独立表，不写入知识库。
import { Body, Controller, Delete, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { ExternalDataService, type ExternalImportInput } from './external-data.service.js';
import type { AuthedUser } from '../auth/auth.service.js';

type AuthedReq = Request & { user?: AuthedUser };

@Controller('analytics/external-datasets')
@UseGuards(PermissionGuard)
export class ExternalDataController {
  constructor(private readonly svc: ExternalDataService) {}

  @Get()
  @RequireCapability('external_data:view')
  list(@Query('category') category?: string, @Query('keyword') keyword?: string, @Query('limit') limit?: string): Promise<unknown> {
    return this.svc.list({ category: category || undefined, keyword: keyword || undefined, limit: limit ? Number(limit) : undefined });
  }

  @Get('summary')
  @RequireCapability('external_data:view')
  summary(): Promise<unknown> {
    return this.svc.biSummary();
  }

  @Get(':id')
  @RequireCapability('external_data:view')
  detail(@Param('id') id: string): Promise<unknown> {
    return this.svc.detail(Number(id), true);
  }

  @Get(':id/file')
  @RequireCapability('external_data:view')
  file(@Param('id') id: string): Promise<unknown> {
    return this.svc.file(Number(id));
  }

  @Post()
  @RequireCapability('external_data:import')
  create(@Body() body: ExternalImportInput, @Req() req: AuthedReq): Promise<unknown> {
    return this.svc.create(body ?? {}, req.user?.userId ?? null);
  }

  @Delete(':id')
  @RequireCapability('external_data:import')
  remove(@Param('id') id: string, @Req() req: AuthedReq): Promise<unknown> {
    return this.svc.remove(Number(id), req.user?.userId ?? null);
  }
}

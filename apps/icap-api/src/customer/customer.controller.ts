// 客户主数据端点（WP-09 / M5-03）。多源导入过查重 + 错误报告 + 单条增删改 + 合并仲裁 + 时间线。
// - POST /customer/import     批量导入（customer:import）：Excel/CSV/vCard 解析后统一行结构提交
// - POST /customer/create     单条新增客户（customer:import）
// - GET  /customer/list       客户列表（customer:view；支持 q/country/region 模糊 + level/valueTier/sourceChannel/tradeRole/lifecycle/blacklist/admitted 筛选；默认只列已入册客户）
// - PATCH /customer/:id       修改客户（customer:merge）
// - PATCH /customer/:id/blacklist   拉黑客户（customer:blacklist）：原因必填，之后新询盘在①过滤关拦为废单
// - PATCH /customer/:id/unblacklist 解除拉黑（customer:blacklist）：原因必填，恢复采集（历史废单不回改）
// - DELETE /customer/:id      删除客户·软删（customer:merge）
// - POST /customer/merge      合并仲裁（customer:merge）
// - GET  /customer/:id/timeline  360° 时间线（customer:view）
// - GET  /customer/:id/detail    360° 数据·全部信息详情（customer:view）
// - GET  /customer/:id/contact-verifications  各联系方式验证状态扁平列表（customer:view）
// - PATCH /customer/:id/contacts/:contactId/verify-state  人工核验登记联系方式验证状态（customer:import，依据必填，全程审计）
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { ImportReport, RawCustomerRow } from '@icap/domain';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { CustomerService, type CustomerInput } from './customer.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('customer')
@UseGuards(PermissionGuard)
export class CustomerController {
  constructor(private readonly customer: CustomerService) {}

  @Post('import')
  @RequireCapability('customer:import')
  async importCustomers(
    @Body() body: { rows: RawCustomerRow[]; sourceChannel?: string },
    @Req() req: AuthedReq,
  ): Promise<ImportReport> {
    return this.customer.importCustomers(body.rows ?? [], body.sourceChannel ?? 'manual', req.user?.userId ?? null);
  }

  @Post('create')
  @RequireCapability('customer:import')
  async create(@Body() body: CustomerInput, @Req() req: AuthedReq): Promise<{ customerId: number }> {
    return this.customer.createCustomer(body, req.user?.userId ?? null);
  }

  @Get('list')
  @RequireCapability('customer:view')
  async list(
    @Query('q') q?: string,
    @Query('country') country?: string,
    @Query('region') region?: string,
    @Query('level') level?: string,
    @Query('valueTier') valueTier?: string,
    @Query('sourceChannel') sourceChannel?: string,
    @Query('tradeRole') tradeRole?: string,
    @Query('lifecycle') lifecycle?: string,
    @Query('blacklist') blacklist?: string,
    @Query('admitted') admitted?: string,
    @Query('limit') limit?: string,
  ): Promise<unknown[]> {
    return this.customer.listCustomers({ q, country, region, level, valueTier, sourceChannel, tradeRole, lifecycle, blacklist, admitted, limit: limit ? Number(limit) : 50 });
  }

  @Patch(':id')
  @RequireCapability('customer:merge')
  async update(
    @Param('id') id: string,
    @Body() body: CustomerInput,
    @Req() req: AuthedReq,
  ): Promise<{ ok: boolean }> {
    return this.customer.updateCustomer(Number(id), body, req.user?.userId ?? null);
  }

  @Patch(':id/blacklist')
  @RequireCapability('customer:blacklist')
  async blacklist(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @Req() req: AuthedReq,
  ): Promise<{ ok: boolean; customerId: number }> {
    return this.customer.blacklistCustomer(Number(id), req.user!.userId, body?.reason);
  }

  @Patch(':id/unblacklist')
  @RequireCapability('customer:blacklist')
  async unblacklist(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @Req() req: AuthedReq,
  ): Promise<{ ok: boolean; customerId: number }> {
    return this.customer.releaseBlacklist(Number(id), req.user!.userId, body?.reason);
  }

  @Delete(':id')
  @RequireCapability('customer:merge')
  async remove(@Param('id') id: string, @Req() req: AuthedReq): Promise<{ ok: boolean }> {
    return this.customer.deleteCustomer(Number(id), req.user!.userId);
  }

  @Post('merge')
  @RequireCapability('customer:merge')
  async merge(@Body() body: { sourceId: number; targetId: number }, @Req() req: AuthedReq): Promise<{ ok: boolean }> {
    return this.customer.mergeCustomers(Number(body.sourceId), Number(body.targetId), req.user!.userId);
  }

  @Get(':id/timeline')
  @RequireCapability('customer:view')
  async timeline(@Param('id') id: string): Promise<unknown[]> {
    return this.customer.timeline(Number(id));
  }

  @Get(':id/detail')
  @RequireCapability('customer:view')
  async detail360(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.customer.detail360(Number(id));
  }

  @Get(':id/contact-verifications')
  @RequireCapability('customer:view')
  async contactVerifications(@Param('id') id: string): Promise<unknown[]> {
    return this.customer.listContactVerifications(Number(id));
  }

  @Patch(':id/contacts/:contactId/verify-state')
  @RequireCapability('customer:import')
  async updateContactVerifyState(
    @Param('id') id: string,
    @Param('contactId') contactId: string,
    @Body() body: { fieldKey?: string; status?: string; note?: string },
    @Req() req: AuthedReq,
  ): Promise<Record<string, unknown>> {
    return this.customer.updateContactVerifyState(Number(id), Number(contactId), body, req.user?.userId ?? null);
  }
}

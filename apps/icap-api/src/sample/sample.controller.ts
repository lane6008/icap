// 寄样登记端点（M3-04-01 手动登记部分）。
// - POST /sample               登记寄样：寄样说明（必填）+ 寄样凭证（图片 / PDF，base64，≤5MB）（sample:manage）
// - GET  /sample               寄样记录列表（不回传凭证内容）（sample:view）
// - GET  /sample/:id/voucher   读取单条凭证内容（base64）（sample:view）
import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { SampleService, type CreateSampleInput, type VoucherView } from './sample.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('sample')
@UseGuards(PermissionGuard)
export class SampleController {
  constructor(private readonly sample: SampleService) {}

  @Post()
  @RequireCapability('sample:manage')
  async create(@Body() body: CreateSampleInput, @Req() req: AuthedReq): Promise<{ id: number; inquiryId: number; hasVoucher: boolean }> {
    return this.sample.create({ ...body, actorUserId: req.user?.userId ?? null });
  }

  @Get()
  @RequireCapability('sample:view')
  async list(@Query('inquiryId') inquiryId?: string, @Query('limit') limit?: string): Promise<unknown[]> {
    return this.sample.list({
      inquiryId: inquiryId ? Number(inquiryId) : undefined,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Get(':id/voucher')
  @RequireCapability('sample:view')
  async voucher(@Param('id') id: string): Promise<VoucherView> {
    return this.sample.getVoucher(Number(id));
  }
}

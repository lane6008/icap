// 知识库端点（WP-12A / M7）。条目管理 + 验证工作流 + RAG 检索引用。
// - POST /knowledge/entries          新建（knowledge:edit）
// - PATCH /knowledge/entries/:id     修订（版本链，knowledge:edit）
// - GET  /knowledge/entries          列表（knowledge:view）
// - GET  /knowledge/entries/pending  待验证队列（knowledge:verify）
// - GET  /knowledge/entries/:id      详情（knowledge:view）
// - POST /knowledge/entries/:id/verify  验证 submit/approve/reject（knowledge:verify，类型授权）
// - POST /knowledge/search           RAG 检索（knowledge:view，承诺类仅已验证）
import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { EvidenceTier, KnowledgeType, VerifyAction } from '@icap/domain';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { KnowledgeService, type AttachmentView, type CreateEntryInput, type SearchResponse } from './knowledge.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('knowledge')
@UseGuards(PermissionGuard)
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Post('entries')
  @RequireCapability('knowledge:edit')
  async create(@Body() body: CreateEntryInput, @Req() req: AuthedReq): Promise<{ id: number; evidenceTier: EvidenceTier }> {
    return this.knowledge.create({ ...body, actorUserId: req.user?.userId });
  }

  @Patch('entries/:id')
  @RequireCapability('knowledge:edit')
  async revise(@Param('id') id: string, @Body() body: Partial<CreateEntryInput>, @Req() req: AuthedReq): Promise<{ id: number; version: number }> {
    return this.knowledge.revise(Number(id), body, req.user!.userId);
  }

  @Get('entries/pending')
  @RequireCapability('knowledge:verify')
  async pending(): Promise<unknown[]> {
    return this.knowledge.pending();
  }

  @Get('entries')
  @RequireCapability('knowledge:view')
  async list(@Query('type') type?: KnowledgeType, @Query('tier') tier?: EvidenceTier): Promise<unknown[]> {
    return this.knowledge.list({ type, tier });
  }

  @Get('entries/:id')
  @RequireCapability('knowledge:view')
  async get(@Param('id') id: string): Promise<unknown> {
    return this.knowledge.get(Number(id));
  }

  // 单条附件内容（base64）：详情只回元数据，点具体附件时按索引单独读取（与寄样凭证同口径）。
  @Get('entries/:id/attachments/:idx')
  @RequireCapability('knowledge:view')
  async attachment(@Param('id') id: string, @Param('idx') idx: string): Promise<AttachmentView> {
    return this.knowledge.getAttachment(Number(id), Number(idx));
  }

  @Post('entries/:id/verify')
  @RequireCapability('knowledge:verify')
  async verify(
    @Param('id') id: string,
    @Body() body: { action: VerifyAction; reason?: string },
    @Req() req: AuthedReq,
  ): Promise<{ evidenceTier: EvidenceTier }> {
    return this.knowledge.verify(Number(id), body.action, body.reason, req.user!.userId, req.user?.roles ?? []);
  }

  @Post('search')
  @RequireCapability('knowledge:view')
  async search(
    @Body() body: { query: string; commitment?: boolean; type?: KnowledgeType; limit?: number; context?: { type?: string; id?: number } },
    @Req() req: AuthedReq,
  ): Promise<SearchResponse> {
    return this.knowledge.search(body.query, {
      commitment: !!body.commitment,
      type: body.type,
      limit: body.limit,
      context: { ...body.context, userId: req.user?.userId },
    });
  }
}

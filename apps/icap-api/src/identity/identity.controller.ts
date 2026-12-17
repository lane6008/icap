// 人员主数据端点（WP-09 / M5-01/02）。identity-admin：账号/角色/业务层级/duty_tag/受托确认人/在线状态/工作统计。
// - GET   /identity/users                        人员列表 + 在线（identity:user:view；支持 username/displayName/email/role/status/dutyTag 多种模糊查询）
// - POST  /identity/users                        开通账号（identity:user:manage）
// - PATCH /identity/users/:id                    修改账号信息（identity:user:manage）
// - DELETE /identity/users/:id                   删除账号·软删（identity:user:manage）
// - PATCH /identity/users/:id/status             启停/离职（identity:user:manage）
// - PATCH /identity/users/:id/duty-tag           授予/撤销 duty_tag（identity:duty_tag:manage，仅 system_admin）
// - PATCH /identity/users/:id/delegated-confirmer 登记受托确认人（identity:delegate:manage）
// - POST  /identity/heartbeat                    会话心跳（仅需会话，无 capability）
// - GET   /identity/presence-config              在线判定窗口（心跳 TTL）回显（setting:edit）
// - PATCH /identity/presence-config              保存在线判定窗口（setting:edit；改后人员列表在线判定即时生效）
// - GET   /identity/home-routes                  角色 → 登录跳转首页列表（登录态即可）
// - GET   /identity/home-routes/options          可选落地页白名单（登录态即可）
// - PATCH /identity/home-routes/:role            保存某角色的登录跳转首页（setting:edit）
// - GET   /identity/users/:id/stats              工作统计（identity:stats:view）
// - GET   /identity/persons?line=marketing|sales      花名册（person 表基本信息，按部门线过滤；identity:user:view）
// - POST  /identity/persons/:personId/enroll    从花名册添加到系统（生成 icap_user+role；identity:user:manage）
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { DutyTag } from '@icap/domain';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { IdentityAdminService, type PersonRow, type UserRow } from './identity-admin.service.js';

type AuthedReq = Request & { user?: { userId: number; roles?: string[] } };

@Controller('identity')
@UseGuards(PermissionGuard)
export class IdentityController {
  constructor(private readonly identity: IdentityAdminService) {}

  @Get('users')
  @RequireCapability('identity:user:view')
  async listUsers(
    @Query('username') username?: string,
    @Query('displayName') displayName?: string,
    @Query('email') email?: string,
    @Query('role') role?: string,
    @Query('status') status?: string,
    @Query('dutyTag') dutyTag?: string,
    @Query('line') line?: string,
  ): Promise<UserRow[]> {
    const ln = line === 'marketing' || line === 'sales' ? line : undefined;
    return this.identity.listUsers({ username, displayName, email, role, status, dutyTag, line: ln });
  }

  @Get('persons')
  @RequireCapability('identity:user:view')
  async listPersons(@Query('line') line?: string): Promise<PersonRow[]> {
    return this.identity.listPersons(line === 'sales' ? 'sales' : 'marketing');
  }

  @Post('persons/:personId/enroll')
  @RequireCapability('identity:user:manage')
  async enrollPerson(
    @Param('personId') personId: string,
    @Body() body: { role?: string; roles?: string[]; concurrentRoles?: string[]; managerUserId?: number | null },
    @Req() req: AuthedReq,
  ): Promise<{ userId: number; tempPassword: string }> {
    return this.identity.enrollPerson(Number(personId), body, { userId: req.user!.userId, roles: req.user!.roles ?? [] });
  }

  @Post('users')
  @RequireCapability('identity:user:manage')
  async createUser(
    @Body() body: { username: string; displayName: string; email?: string; role?: string; roles?: string[]; concurrentRoles?: string[]; managerUserId?: number; personId?: number },
    @Req() req: AuthedReq,
  ): Promise<{ userId: number; tempPassword: string }> {
    return this.identity.createUser(body, { userId: req.user!.userId, roles: req.user!.roles ?? [] });
  }

  @Patch('users/:id')
  @RequireCapability('identity:user:manage')
  async updateUser(
    @Param('id') id: string,
    @Body() body: { displayName?: string; email?: string; phone?: string; status?: 'active' | 'disabled' | 'resigned'; role?: string; roles?: string[]; concurrentRoles?: string[]; managerUserId?: number | null },
    @Req() req: AuthedReq,
  ): Promise<{ ok: boolean }> {
    return this.identity.updateUser(Number(id), body, { userId: req.user!.userId, roles: req.user!.roles ?? [] });
  }

  @Delete('users/:id')
  @RequireCapability('identity:user:manage')
  async deleteUser(@Param('id') id: string, @Req() req: AuthedReq): Promise<{ ok: boolean }> {
    return this.identity.deleteUser(Number(id), { userId: req.user!.userId, roles: req.user!.roles ?? [] });
  }

  @Patch('users/:id/status')
  @RequireCapability('identity:user:manage')
  async setStatus(@Param('id') id: string, @Body() body: { status: 'active' | 'disabled' | 'resigned' }): Promise<{ ok: boolean }> {
    return this.identity.setStatus(Number(id), body.status);
  }

  @Patch('users/:id/duty-tag')
  @RequireCapability('identity:duty_tag:manage')
  async setDutyTag(@Param('id') id: string, @Body() body: { dutyTag: DutyTag | null }, @Req() req: AuthedReq): Promise<{ userId: number; dutyTag: string | null }> {
    const user = req.user!;
    return this.identity.setDutyTag(Number(id), body.dutyTag, { userId: user.userId, roles: user.roles ?? [] });
  }

  @Patch('users/:id/delegated-confirmer')
  @RequireCapability('identity:delegate:manage')
  async setDelegatedConfirmer(@Param('id') id: string, @Body() body: { delegatedConfirmerId: number | null }, @Req() req: AuthedReq): Promise<{ userId: number; delegateId: number | null }> {
    const user = req.user!;
    return this.identity.setDelegatedConfirmer(Number(id), body.delegatedConfirmerId, { userId: user.userId, roles: user.roles ?? [] });
  }

  @Post('heartbeat')
  async heartbeat(@Req() req: AuthedReq): Promise<{ ok: boolean }> {
    return this.identity.heartbeat(req.user!.userId);
  }

  /** 在线判定窗口（心跳 TTL）配置：M8-11「登录防护与会话」页维护，仅 setting:edit（system_admin）。 */
  @Get('presence-config')
  @RequireCapability('setting:edit')
  async presenceConfig(): Promise<Record<string, unknown>> {
    return this.identity.presenceConfig();
  }

  @Patch('presence-config')
  @RequireCapability('setting:edit')
  async savePresenceConfig(@Body() body: { ttlSeconds?: number }, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.identity.savePresenceConfig(body?.ttlSeconds, { userId: req.user!.userId });
  }

  /** 角色 → 登录跳转首页（M8-10）：列表与候选仅需登录（gm/owner 也能看），保存需 setting:edit。 */
  @Get('home-routes')
  async listHomeRoutes(): Promise<Record<string, unknown>[]> {
    return this.identity.listHomeRoutes();
  }

  @Get('home-routes/options')
  homeRouteOptions(): { route: string; label: string }[] {
    return this.identity.homeRouteOptions();
  }

  @Patch('home-routes/:role')
  @RequireCapability('setting:edit')
  async saveHomeRoute(
    @Param('role') role: string,
    @Body() body: { route?: string },
    @Req() req: AuthedReq,
  ): Promise<Record<string, unknown>> {
    return this.identity.saveHomeRoute(role, body?.route, { userId: req.user!.userId });
  }

  @Get('users/:id/stats')
  @RequireCapability('identity:stats:view')
  async workStats(@Param('id') id: string): Promise<Record<string, number>> {
    return this.identity.workStats(Number(id));
  }
}

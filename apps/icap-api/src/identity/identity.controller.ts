// 人员主数据端点（WP-09 / M5-01/02）。identity-admin：账号 / 角色 / 业务层级 / 在线状态 / 工作统计。
// - GET   /identity/users                        人员列表 + 在线（identity:user:view；支持 username/displayName/email/role/status 多种模糊查询）
// - POST  /identity/users                        开通账号（identity:user:manage）
// - PATCH /identity/users/:id                    修改账号信息（identity:user:manage）：角色/直属上级/状态/业务画像
// - GET   /identity/users/:id/detail             人员详情·全部字段（identity:user:view；密码散列不出库）
// - DELETE /identity/users/:id                   删除账号·软删（identity:user:manage）
// - PATCH /identity/users/:id/status             启停/离职（identity:user:manage）
// - POST  /identity/heartbeat                    会话心跳（仅需会话，无 capability）
// - GET   /identity/presence-config              在线判定窗口回显（分钟 1~60，默认 5；setting:edit）
// - PATCH /identity/presence-config              保存在线判定窗口（ttlMinutes，分钟；setting:edit）
// - GET   /identity/session-idle-config          会话空闲超时回显（无操作退回登录页，分钟 10~60，默认 15；setting:edit）
// - PATCH /identity/session-idle-config          保存会话空闲超时（idleMinutes，分钟；setting:edit，保存即生效）
// - GET   /identity/home-routes                  角色 → 登录跳转首页列表（登录态即可）
// - GET   /identity/home-routes/options          可选落地页白名单（登录态即可）
// - PATCH /identity/home-routes/:role            保存某角色的登录跳转首页（setting:edit）
// - GET   /identity/users/:id/stats              工作统计（identity:stats:view）
// - GET   /identity/persons?line=marketing|sales      花名册（person 表基本信息，按部门线过滤；identity:user:view）
// - POST  /identity/persons/:personId/enroll    从花名册添加到系统（生成 icap_user+role；identity:user:manage）
// 注：原 PATCH /identity/users/:id/delegated-confirmer（登记受托确认人）已于 0063 迁往「事件委托」页
//     /delegations（matter='deal_confirm'），delegated_confirmer_id 转为派生快照列，本页只读展示。
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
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
    @Query('line') line?: string,
  ): Promise<UserRow[]> {
    const ln = line === 'marketing' || line === 'sales' ? line : undefined;
    return this.identity.listUsers({ username, displayName, email, role, status, line: ln });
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
    @Body() body: { role?: string; roles?: string[]; concurrentRoles?: string[]; managerUserId?: number | null; region?: string; productLines?: string[] | string; languages?: string[] | string; seniority?: number | string; loadCap?: number | string },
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
    @Body() body: {
      displayName?: string; email?: string; phone?: string; status?: 'active' | 'disabled' | 'resigned';
      role?: string; roles?: string[]; concurrentRoles?: string[]; managerUserId?: number | null;
      region?: string; productLines?: string[] | string; languages?: string[] | string; seniority?: number | string;
      loadCap?: number | string; groupTags?: string[] | string; assignEnabled?: boolean;
    },
    @Req() req: AuthedReq,
  ): Promise<{ ok: boolean }> {
    return this.identity.updateUser(Number(id), body, { userId: req.user!.userId, roles: req.user!.roles ?? [] });
  }

  /** 人员详情（全部字段）：账号 + 角色层级 + 只读 person 花名册 + 业务分派画像 + 登录安全；部门经理限本部门线。 */
  @Get('users/:id/detail')
  @RequireCapability('identity:user:view')
  async userDetail(@Param('id') id: string, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.identity.userDetail(Number(id), { userId: req.user!.userId, roles: req.user!.roles ?? [] });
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

  @Post('heartbeat')
  async heartbeat(@Req() req: AuthedReq): Promise<{ ok: boolean }> {
    return this.identity.heartbeat(req.user!.userId);
  }

  /** 在线判定窗口（心跳 TTL）配置：M9-09「登录防护与会话」页维护，仅 setting:edit（system_admin）。 */
  @Get('presence-config')
  @RequireCapability('setting:edit')
  async presenceConfig(): Promise<Record<string, unknown>> {
    return this.identity.presenceConfig();
  }

  @Patch('presence-config')
  @RequireCapability('setting:edit')
  async savePresenceConfig(@Body() body: { ttlMinutes?: number }, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.identity.savePresenceConfig(body?.ttlMinutes, { userId: req.user!.userId });
  }

  /** 会话空闲超时（无操作退回登录页）配置：M9-09 维护，仅 setting:edit。 */
  @Get('session-idle-config')
  @RequireCapability('setting:edit')
  async sessionIdleConfig(): Promise<Record<string, unknown>> {
    return this.identity.sessionIdleConfig();
  }

  @Patch('session-idle-config')
  @RequireCapability('setting:edit')
  async saveSessionIdleConfig(@Body() body: { idleMinutes?: number }, @Req() req: AuthedReq): Promise<Record<string, unknown>> {
    return this.identity.saveSessionIdleConfig(body?.idleMinutes, { userId: req.user!.userId });
  }

  /** 角色 → 登录跳转首页（M9-08）：列表与候选仅需登录（gm/owner 也能看），保存需 setting:edit。 */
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

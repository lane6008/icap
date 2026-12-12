// 权限守卫（WP-02A / M8-04）：能力 + 行范围判定链的业务侧执行点。
// 顺序：会话（中间件已注入 req.user）→ 能力授予 → 行范围 → 放行；越范围/无授权 → 403 并入审计。
// 审计落 agent_audit_event 由 WP-14 固化；本阶段以结构化日志记录被拒判定（不记敏感明文）。
import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { RowContext } from '@icap/domain';
import { PermissionService } from './permissions.js';
import { CAPABILITY_KEY } from './capability.decorator.js';
import type { AuthedUser } from './auth.service.js';

@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger('authz');

  constructor(private readonly perms: PermissionService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const capability = this.reflector.getAllAndOverride<string | undefined>(CAPABILITY_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!capability) return true; // 未声明能力的端点：仅需会话（中间件已保证）

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthedUser }>();
    const user = req.user;
    if (!user) throw new ForbiddenException({ code: 'UNAUTHENTICATED', message: '未登录' });

    // 组织身份：从只读 HR 表 person 注入 deptId/class，使 department/team 范围可解析（修复部门档失效）。
    const org = await this.perms.loadOrgIdentity(user.userId);

    // 行上下文：显式 owner 优先；否则按"本人且本部门"解析——即粗粒度闸门下的"我可见自己部门的数据"，
    // 具体行过滤由各 service 负责。无部门归属（deptId 空）时回落纯 self。
    const body = (req.body ?? {}) as { ownerId?: string | number; ownerTeamId?: string; ownerDeptId?: string };
    const row: RowContext = {
      ownerId: body.ownerId != null ? String(body.ownerId) : String(user.userId),
      ownerTeamId: body.ownerTeamId,
      ownerDeptId: body.ownerDeptId ?? (org.deptId || undefined),
    };

    const result = await this.perms.authorize(
      { userId: user.userId, deptId: org.deptId, teamId: org.teamId, personClass: org.personClass },
      capability,
      row,
    );
    if (!result.allow) {
      // 越范围/无授权：入审计（结构化，不含 PII 明文）
      this.logger.warn(
        JSON.stringify({
          event: 'authz_deny',
          userId: user.userId,
          capability,
          scope: result.scope ?? null,
          reason: result.denyReason ?? null,
          path: req.originalUrl,
          at: new Date().toISOString(),
        }),
      );
      throw new ForbiddenException({ code: 'FORBIDDEN', message: '无权访问该资源' });
    }
    return true;
  }
}

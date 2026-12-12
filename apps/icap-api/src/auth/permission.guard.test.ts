// PermissionGuard 单元测试（WP-02A）：验证装饰器↔守卫↔服务粘合，不依赖数据库。
import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { PermissionGuard } from './permission.guard.js';
import type { PermissionService } from './permissions.js';
import type { AuthorizeResult } from '@icap/domain';

function fakeCtx(user: unknown, body: unknown, handler: unknown): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => ({ user, body, originalUrl: '/api/system/settings' }),
    }),
  } as unknown as ExecutionContext;
}

// 组织身份桩：无部门归属（deptId 空）→ 行上下文回落纯 self，便于断言。
const ORG = { deptId: '', teamId: '', personClass: null };

function guardWith(grants: AuthorizeResult | null, capability: string | undefined) {
  const perms = {
    authorize: vi.fn().mockResolvedValue(grants ?? { allow: false, denyReason: 'x' }),
    loadOrgIdentity: vi.fn().mockResolvedValue(ORG),
  } as unknown as PermissionService;
  const reflector = {
    getAllAndOverride: vi.fn().mockReturnValue(capability),
  } as unknown as import('@nestjs/core').Reflector;
  return { guard: new PermissionGuard(perms, reflector), perms };
}

describe('PermissionGuard', () => {
  it('未声明能力 → 直接放行（仅需会话）', async () => {
    const { guard } = guardWith(null, undefined);
    await expect(guard.canActivate(fakeCtx({ userId: 1 }, {}, {}))).resolves.toBe(true);
  });

  it('无 req.user → 401/403 拒绝', async () => {
    const { guard } = guardWith(null, 'setting:edit');
    await expect(guard.canActivate(fakeCtx(undefined, {}, {}))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('判定 allow → 放行', async () => {
    const { guard } = guardWith({ allow: true, scope: 'company' }, 'setting:edit');
    await expect(guard.canActivate(fakeCtx({ userId: 5 }, {}, {}))).resolves.toBe(true);
  });

  it('判定 deny → 403 且不调用业务', async () => {
    const { guard, perms } = guardWith({ allow: false, denyReason: 'deny 优先' }, 'won:confirm');
    await expect(guard.canActivate(fakeCtx({ userId: 7 }, { ownerId: '7' }, {}))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(perms.authorize).toHaveBeenCalledWith({ ...ORG, userId: 7 }, 'won:confirm', {
      ownerId: '7',
      ownerTeamId: undefined,
      ownerDeptId: undefined,
    });
  });
});

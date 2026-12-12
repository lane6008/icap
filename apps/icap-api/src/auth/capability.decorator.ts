// 能力声明装饰器（WP-02A）：标注端点所需 capability，交由 PermissionGuard 判定。
// 行范围（ownerId/ownerTeamId/ownerDeptId）由请求上下文提供（body.ownerId / param / 本人），
// 无显式行属主时按"本人"解析（self 场景）；company/department 由后续 WP 在各自端点补行上下文。
import { SetMetadata } from '@nestjs/common';

export const CAPABILITY_KEY = 'icap:capability';

export const RequireCapability = (capability: string): MethodDecorator =>
  SetMetadata(CAPABILITY_KEY, capability);

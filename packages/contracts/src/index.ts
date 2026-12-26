// 共享契约：角色枚举（10 角色，owner/gm 分设，signer 为独立会签职能岗）、通用 DTO、错误码。
// 前后端与 agent-core 复用，保证类型一致（PDP B3 Monorepo contracts）。
import { z } from 'zod';

export const ROLES = [
  'owner',
  'gm',
  'system_admin',
  'ops_specialist',
  'ops_supervisor',
  'marketing_manager',
  'sales_rep',
  'sales_supervisor',
  'sales_manager',
  'signer',
] as const;
export type Role = (typeof ROLES)[number];

export const roleSchema = z.enum(ROLES);

// 统一错误码（M9 安全/审计与前端提示复用）
export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN_SCOPE',
  'VALIDATION',
  'CONFLICT',
  'RATE_LIMITED',
  'ACCOUNT_LOCKED',
  'DB_UNAVAILABLE',
  'AGENT_DENIED',
  'GATE_BLOCKED',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const apiErrorSchema = z.object({
  code: z.enum(ERROR_CODES),
  message: z.string(),
  traceId: z.string().optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export interface Pagination {
  page: number;
  pageSize: number;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

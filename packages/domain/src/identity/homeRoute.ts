// 登录落地页（角色 → 首页）纯逻辑（M9-08）。
// 口径：10 个角色各配一个落地页；多角色（含兼任）按 HOME_ROUTE_PRIORITY 取靠前角色的首页。
// 缺省映射与前端 LoginPage.tsx 的 ROLE_HOME 同源；在线覆盖存 icap_setting(key='home.route_by_role')，
// 由 M9「角色化跳转首页」页维护，且只接受 HOME_ROUTE_OPTIONS 白名单内的落地页（不含规划中页面）。
import { ROLES, isKnownRole, type RoleCode } from '../rbac/roles.js';

export interface HomeRouteOption {
  route: string;
  label: string;
}

/** 可作为登录落地页的页面（白名单）。 */
export const HOME_ROUTE_OPTIONS: HomeRouteOption[] = [
  { route: '/app/M1/today-marketing', label: '市场工作台' },
  { route: '/app/M1/today-sales', label: '销售工作台' },
  { route: '/app/M1/today-admin', label: '系统管理工作台' },
  { route: '/app/M1/signer-workbench', label: '会签工作台' },
  { route: '/app/M4/overview', label: '经营看板 · 经营总览' },
  { route: '/app/M4/funnel', label: '经营看板 · 漏斗统计' },
  { route: '/app/M4/operations', label: '经营看板 · 运营统计' },
  { route: '/app/M4/sales', label: '经营看板 · 销售统计' },
];

/** 缺省映射（与前端 LoginPage.tsx 的 ROLE_HOME 一致）：owner/gm→经营总览；system_admin→admin工作台；市场线→市场工作台；销售线→销售工作台；signer→会签工作台。 */
export const DEFAULT_HOME_ROUTES: Record<RoleCode, string> = {
  owner: '/app/M4/overview',
  gm: '/app/M4/overview',
  system_admin: '/app/M1/today-admin',
  marketing_manager: '/app/M1/today-marketing',
  ops_supervisor: '/app/M1/today-marketing',
  ops_specialist: '/app/M1/today-marketing',
  sales_manager: '/app/M1/today-sales',
  sales_supervisor: '/app/M1/today-sales',
  sales_rep: '/app/M1/today-sales',
  signer: '/app/M1/signer-workbench',
};

/** 多角色（含兼任）取首页的优先级：老板/总经理 > 系统管理员 > 销售线 > 市场线 > 会签人（独立职能岗放末位，不抢业务线首页）。 */
export const HOME_ROUTE_PRIORITY: RoleCode[] = [
  'owner',
  'gm',
  'system_admin',
  'sales_manager',
  'sales_supervisor',
  'sales_rep',
  'marketing_manager',
  'ops_supervisor',
  'ops_specialist',
  'signer',
];

/** 角色集为空 / 全为未知角色时的兜底落地页。 */
export const HOME_ROUTE_FALLBACK = '/app/M1/today-marketing';

/** 落地页是否在白名单内。 */
export function isValidHomeRoute(v: unknown): v is string {
  return typeof v === 'string' && HOME_ROUTE_OPTIONS.some((o) => o.route === v);
}

/** 落地页 → 中文名（不在白名单内原样返回，便于暴露脏数据）。 */
export function homeRouteLabel(route: string): string {
  return HOME_ROUTE_OPTIONS.find((o) => o.route === route)?.label ?? route;
}

/** 归一化角色 → 首页映射：未知角色丢弃，非法 / 越界路由回落缺省（读配置时用，不抛错）。 */
export function normalizeHomeRoutes(raw: unknown): Record<string, string> {
  const src = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const role of ROLES) {
    const v = src[role];
    out[role] = isValidHomeRoute(v) ? v : DEFAULT_HOME_ROUTES[role];
  }
  return out;
}

/** 按优先级解析本人登录落地页（routes 缺省 = 用缺省映射）。 */
export function resolveHomeRoute(roles: readonly string[], routes?: Record<string, string> | null): string {
  const map = routes ?? DEFAULT_HOME_ROUTES;
  for (const r of HOME_ROUTE_PRIORITY) {
    if (roles.includes(r)) return map[r] ?? DEFAULT_HOME_ROUTES[r];
  }
  return HOME_ROUTE_FALLBACK;
}

/** 角色是否为本系统 10 角色之一（保存接口入参校验用）。 */
export function isHomeRouteRole(v: unknown): v is RoleCode {
  return isKnownRole(v);
}

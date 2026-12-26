// 权限矩阵（M9-03）前端模型：把「菜单/页面可见性」这条维度从硬编码 menu.ts 抽成可编辑矩阵。
//  · DEFAULT_MENU：由 menu.ts 现结构算出的默认矩阵（含 system_admin/gm/owner 全开旁路）——即「目前已实现的权限定义」。
//  · 后端 icap_setting(key='permission.menu') 存「生效覆盖」（整份矩阵）；缺省（null）= 全用 DEFAULT_MENU。
//  · 前端导航实时读取覆盖：可见=任一本人角色该格 visible；可操作=任一本人角色该格 visible&&operable。
import { MENU } from './menu.js';

// 系统固定 10 角色（边界铁律）；code 顺序即展示顺序。
export const ROLE_CODES = [
  'owner',
  'gm',
  'system_admin',
  'marketing_manager',
  'sales_manager',
  'sales_supervisor',
  'sales_rep',
  'ops_supervisor',
  'ops_specialist',
  'signer',
] as const;

export const FULL_ACCESS_ROLES = ['system_admin', 'gm', 'owner'];

export interface PermCell {
  visible: boolean;
  operable: boolean;
}
export type MenuMatrix = Record<string, Record<string, PermCell>>;

export interface MenuItem {
  itemKey: string; // 模块：'M9'；叶子：'M9.permission'
  type: 'module' | 'leaf';
  moduleKey: string; // 所属一级模块 key
  moduleTitle: string;
  title: string;
}

// 展平的一级 + 二级目录（矩阵行）。
export const MENU_ITEMS: MenuItem[] = MENU.flatMap((m) => [
  { itemKey: m.key, type: 'module' as const, moduleKey: m.key, moduleTitle: m.title, title: m.title },
  ...m.items.map((it) => ({
    itemKey: `${m.key}.${it.key}`,
    type: 'leaf' as const,
    moduleKey: m.key,
    moduleTitle: m.title,
    title: it.title,
  })),
]);

// 由 menu.ts 现规则算默认格（等价旧硬编码判定 + FULL 旁路）。
// 判定优先级：denyRoles 黑名单 > sysOnly > roles 白名单（缺省=全角色可见）> FULL 旁路；
// 黑名单只为个别角色收口而设（如 signer 只留 M1-04），不影响 FULL 三角色与其他 9 角色。
function buildDefaultMenu(): MenuMatrix {
  const out: MenuMatrix = {};
  for (const role of ROLE_CODES) {
    const full = FULL_ACCESS_ROLES.includes(role);
    const cells: Record<string, PermCell> = {};
    for (const m of MENU) {
      const modVis = (full || !m.roles || m.roles.includes(role)) && !m.denyRoles?.includes(role);
      cells[m.key] = { visible: modVis, operable: modVis };
      for (const it of m.items) {
        const key = `${m.key}.${it.key}`;
        // sysOnly 凌驾全开旁路：仅 system_admin（如数据摆渡设置，后端能力点也只授它，其他管理岗进来只会拿到 403）。
        const sysOk = !it.sysOnly || role === 'system_admin';
        const vis = modVis && sysOk && (full || !it.roles || it.roles.includes(role)) && !it.denyRoles?.includes(role);
        const readOnly = !full && !!it.viewOnly?.includes(role);
        cells[key] = { visible: vis, operable: vis && !readOnly };
      }
    }
    out[role] = cells;
  }
  return out;
}

export const DEFAULT_MENU: MenuMatrix = buildDefaultMenu();

/** 单格解析：覆盖优先，回落默认。 */
export function resolveCell(override: MenuMatrix | null, role: string, itemKey: string): PermCell {
  return override?.[role]?.[itemKey] ?? DEFAULT_MENU[role]?.[itemKey] ?? { visible: false, operable: false };
}

/** 用户（可多角色）对某项是否可见：任一角色可见即真。 */
export function canSeeItem(override: MenuMatrix | null, userRoles: string[], itemKey: string): boolean {
  return userRoles.some((r) => resolveCell(override, r, itemKey).visible);
}

/** 用户是否可操作某项：某角色 visible&&operable 即真。 */
export function canOperateItem(override: MenuMatrix | null, userRoles: string[], itemKey: string): boolean {
  return userRoles.some((r) => {
    const c = resolveCell(override, r, itemKey);
    return c.visible && c.operable;
  });
}

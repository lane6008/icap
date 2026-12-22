// 权限设置在线配置服务（M9-03）。
// 两条正交维度，改即生效：
//  ① 能力授予（可操作）——直接读写 icap_role_permission；后端 PermissionGuard 每请求实时读该表，故改后立即影响接口鉴权。
//     默认基线冻结在 icap_role_permission_default（迁移 0036 安装时灌入），「恢复默认设置」整体回退。
//  ② 菜单/页面可见性（可见 + 可操作）——整份生效矩阵以 jsonb 存 icap_setting(key='permission.menu')；
//     缺省（无该行）= 前端回落代码内置默认（nav/menu.ts）。恢复默认 = 删除该覆盖行。
// 安全不变量：无论怎么改，system_admin 始终保留 setting:edit 能力与 M9 / M9.permission 页面可见可操作，
// 避免管理员把自己锁在权限设置页外而无法「恢复默认」。
import { ForbiddenException, Injectable } from '@nestjs/common';
import { appPool, tx } from '@icap/db';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const MENU_SETTING_KEY = 'permission.menu';

export interface PermCell {
  visible: boolean;
  operable: boolean;
}
export type MenuMatrix = Record<string, Record<string, PermCell>>; // role → itemKey → cell

export interface GrantCell {
  effect: 'allow' | 'deny';
  scope: string;
}

export interface CapabilityEdit {
  roleCode: string;
  capability: string;
  operable: boolean;
}

export interface PermissionMatrixView {
  roles: { code: string; name: string }[];
  capabilities: string[];
  grants: Record<string, Record<string, GrantCell>>; // 当前生效（icap_role_permission）
  defaults: Record<string, Record<string, GrantCell>>; // 默认基线（icap_role_permission_default）
  menuOverride: MenuMatrix | null; // null = 未自定义，前端用代码默认
}

@Injectable()
export class PermissionAdminService {
  /** 全量矩阵视图：角色 / 能力清单 / 当前授予 / 默认基线 / 菜单覆盖。 */
  async getMatrix(): Promise<PermissionMatrixView> {
    const [roles, grantRows, defaultRows, menuOverride] = await Promise.all([
      appPool.query(`SELECT code, name FROM icap_role WHERE org_id = $1`, [ORG_ID]).then((r) => r.rows),
      appPool
        .query(`SELECT role_code, capability, effect, scope FROM icap_role_permission WHERE org_id = $1`, [ORG_ID])
        .then((r) => r.rows),
      appPool
        .query(`SELECT role_code, capability, effect, scope FROM icap_role_permission_default WHERE org_id = $1`, [ORG_ID])
        .then((r) => r.rows),
      this.getMenuOverride(),
    ]);

    const toMap = (rows: { role_code: string; capability: string; effect: string; scope: string }[]) => {
      const m: Record<string, Record<string, GrantCell>> = {};
      for (const r of rows) {
        (m[r.role_code] ??= {})[r.capability] = { effect: r.effect as 'allow' | 'deny', scope: r.scope };
      }
      return m;
    };

    const capSet = new Set<string>();
    for (const r of grantRows) capSet.add(r.capability as string);
    for (const r of defaultRows) capSet.add(r.capability as string);

    return {
      roles: roles.map((r) => ({ code: r.code as string, name: r.name as string })),
      capabilities: [...capSet].sort(),
      grants: toMap(grantRows),
      defaults: toMap(defaultRows),
      menuOverride,
    };
  }

  /** 读取菜单可见性覆盖（供 /auth/me 附带与矩阵页共用）。缺省 null。 */
  async getMenuOverride(): Promise<MenuMatrix | null> {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id = $1 AND key = $2`, [
      ORG_ID,
      MENU_SETTING_KEY,
    ]);
    const v = rows[0]?.value;
    return v ? (v as MenuMatrix) : null;
  }

  /** 保存菜单可见性覆盖（整份生效矩阵）。强制保留 system_admin 的 M9 / M9.permission。 */
  async saveMenu(matrix: MenuMatrix, userId: number): Promise<void> {
    if (!matrix || typeof matrix !== 'object') throw new ForbiddenException({ code: 'VALIDATION', message: '菜单矩阵不合法' });
    const guarded: MenuMatrix = JSON.parse(JSON.stringify(matrix));
    const sa = (guarded['system_admin'] ??= {});
    sa['M9'] = { visible: true, operable: true };
    sa['M9.permission'] = { visible: true, operable: true };

    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, MENU_SETTING_KEY, JSON.stringify(guarded), userId],
    );
  }

  /**
   * 应用能力开关（可操作 on/off）。
   * on  → upsert allow（范围沿用现存行 → 默认基线 → company）；
   * off → 删除授予（回落默认拒绝）。
   * 安全：拒绝关闭 system_admin 的 setting:edit（防自锁）。
   */
  async applyCapabilityEdits(edits: CapabilityEdit[]): Promise<void> {
    if (!Array.isArray(edits) || edits.length === 0) return;
    const [{ rows: curRows }, { rows: defRows }] = await Promise.all([
      appPool.query(`SELECT role_code, capability, effect, scope FROM icap_role_permission WHERE org_id = $1`, [ORG_ID]),
      appPool.query(`SELECT role_code, capability, scope FROM icap_role_permission_default WHERE org_id = $1`, [ORG_ID]),
    ]);
    const cur = new Map<string, { effect: string; scope: string }>();
    for (const r of curRows) cur.set(`${r.role_code}|${r.capability}`, { effect: r.effect, scope: r.scope });
    const def = new Map<string, string>();
    for (const r of defRows) def.set(`${r.role_code}|${r.capability}`, r.scope);

    await tx(async (q) => {
      for (const e of edits) {
        const key = `${e.roleCode}|${e.capability}`;
        const locked = e.roleCode === 'system_admin' && e.capability === 'setting:edit';
        if (e.operable) {
          const existing = cur.get(key);
          if (existing && existing.effect === 'allow') continue; // 已是 allow，不动（保留原范围）
          const scope = def.get(key) ?? existing?.scope ?? 'company';
          await q(
            `INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope)
             VALUES ($1,$2,$3,'allow',$4)
             ON CONFLICT (org_id, role_code, capability) DO UPDATE SET effect='allow', scope=EXCLUDED.scope, updated_at=now()`,
            [ORG_ID, e.roleCode, e.capability, scope],
          );
        } else {
          if (locked) continue; // 安全不变量：不关闭系统管理员的 setting:edit
          await q(`DELETE FROM icap_role_permission WHERE org_id=$1 AND role_code=$2 AND capability=$3`, [
            ORG_ID,
            e.roleCode,
            e.capability,
          ]);
        }
      }
    });
  }

  /** 恢复默认设置：能力表整体回退到基线快照 + 删除菜单覆盖。 */
  async resetDefaults(): Promise<void> {
    await tx(async (q) => {
      await q(`DELETE FROM icap_role_permission WHERE org_id = $1`, [ORG_ID]);
      await q(
        `INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope)
         SELECT org_id, role_code, capability, effect, scope FROM icap_role_permission_default WHERE org_id = $1`,
        [ORG_ID],
      );
      await q(`DELETE FROM icap_setting WHERE org_id = $1 AND key = $2`, [ORG_ID, MENU_SETTING_KEY]);
    });
  }
}

// 权限服务（WP-02A / M8-04）：把纯函数 authorize() 接到数据库授予与范围闭包上。
// - getGrants：联 icap_user_role → icap_role_permission，取该用户全部角色的能力并集（含 deny）。
// - subordinateIds：读 icap_user_closure（ancestor_id=本人 → 其全部下级），闭包过期（>5min）触发重建。
// - authorize：构造 Requester，委托 @icap/domain 判定式；越范围默认拒绝。
// - isStrictSuperior：赢单/会签严格上级校验（禁自确认、禁同级）。
import { appPool } from '@icap/db';
import {
  authorize as authorizePure,
  isStrictSuperior as isStrictSuperiorPure,
  scopeFromClass,
  type AuthorizeResult,
  type PermissionGrant,
  type Requester,
  type RowContext,
  type Scope,
} from '@icap/domain';

const CLOSURE_TTL_MS = 5 * 60 * 1000; // 变更后 5min 重建
const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

export interface AuthContext {
  userId: number;
  teamId?: string; // 业务层级来源（WP-09 前可为空）；team 范围有 ownerTeamId 时优先用它
  deptId?: string;
  personClass?: number | null; // person.class：驱动 rankScope（数据范围/层级），与 role 解耦
}

export interface OrgIdentity {
  deptId: string;
  teamId: string;
  personClass: number | null;
}

export class PermissionService {
  private closureBuiltAt = 0;

  /** 该用户所有角色叠加后的能力授予（能力并集，保留 deny 供判定式优先处理）。 */
  async getGrants(userId: number): Promise<PermissionGrant[]> {
    const { rows } = await appPool.query(
      `SELECT rp.capability, rp.effect, rp.scope
         FROM icap_user_role ur
         JOIN icap_role_permission rp
           ON rp.role_code = ur.role_code AND rp.org_id = ur.org_id
        WHERE ur.user_id = $1`,
      [userId],
    );
    return rows.map((r) => ({
      capability: r.capability as string,
      effect: r.effect as 'allow' | 'deny',
      scope: r.scope as Scope,
    }));
  }

  /** 确保闭包新鲜（>5min 或首次则重建），返回本人 + 全部下级 id 集合。 */
  async loadSubordinateIds(userId: number): Promise<Set<string>> {
    const now = Date.now();
    if (this.closureBuiltAt === 0 || now - this.closureBuiltAt > CLOSURE_TTL_MS) {
      await appPool.query('SELECT build_user_closure($1)', [ORG_ID]);
      this.closureBuiltAt = now;
    }
    const { rows } = await appPool.query(
      `SELECT user_id::text AS id FROM icap_user_closure WHERE ancestor_id = $1`,
      [userId],
    );
    const set = new Set<string>(rows.map((r) => r.id as string));
    set.add(String(userId)); // 保证含本人，即使闭包表尚未落该自环
    return set;
  }

  /**
   * 读取用户的组织身份（person.dept_id / person.class）。
   * icap_user 无 dept/class 列，须经 person_id 联只读 HR 表 person。无 person 关联（如通用演示号）→ 空 dept/class。
   */
  async loadOrgIdentity(userId: number): Promise<OrgIdentity> {
    const { rows } = await appPool.query(
      `SELECT p.dept_id::text AS dept_id, p.class AS person_class
         FROM icap_user u
         JOIN person p ON p.id = u.person_id
        WHERE u.id = $1`,
      [userId],
    );
    const r = rows[0];
    return {
      deptId: (r?.dept_id as string) ?? '',
      teamId: '', // 无独立 team 列：team 范围靠 subordinateIds 闭包回落（组织树）
      personClass: (r?.person_class as number) ?? null,
    };
  }

  /** 构造判定式请求者上下文。 */
  async buildRequester(ctx: AuthContext): Promise<Requester> {
    const subordinateIds = await this.loadSubordinateIds(ctx.userId);
    return {
      id: String(ctx.userId),
      teamId: ctx.teamId ?? '',
      deptId: ctx.deptId ?? '',
      subordinateIds,
      rankScope: scopeFromClass(ctx.personClass),
    };
  }

  /** 能力 + 行范围授权判定。默认拒绝。 */
  async authorize(ctx: AuthContext, capability: string, row: RowContext): Promise<AuthorizeResult> {
    const [grants, requester] = await Promise.all([this.getGrants(ctx.userId), this.buildRequester(ctx)]);
    return authorizePure({ requester, grants, capability, row });
  }

  /** 严格上级：descendant 必须是 ancestor 的下级且非本人。 */
  async isStrictSuperior(ancestorUserId: number, descendantId: string): Promise<boolean> {
    const subordinateIds = await this.loadSubordinateIds(ancestorUserId);
    return isStrictSuperiorPure({ id: String(ancestorUserId), teamId: '', deptId: '', subordinateIds }, descendantId);
  }

  /** 手动失效闭包缓存（角色/层级变更后调用）。 */
  invalidateClosure(): void {
    this.closureBuiltAt = 0;
  }
}

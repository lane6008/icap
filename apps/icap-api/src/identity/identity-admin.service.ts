// 人员主数据 / identity-admin（WP-09 / M5-01/02）。ICAP 自建用户表：账号/角色/业务层级/分派画像/在线状态/工作统计。
// 受托确认人授予仅 system_admin 可写并审计（应用层守卫 + capability）。在线取 icap_session 心跳。
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { appPool, tx } from '@icap/db';
import { isOnline, FULL_ACCESS_ROLES, MARKETING_LINE, SALES_LINE, normalizeRoleAssignment, sortRoles, scopeFromClass, heartbeatTtlMs, normalizeHeartbeatTtlSeconds, isValidHeartbeatTtlMinutes, heartbeatTtlSecondsFromMinutes, heartbeatTtlMinutesFromSeconds, HEARTBEAT_TTL_DEFAULT_MINUTES, HEARTBEAT_TTL_MIN_MINUTES, HEARTBEAT_TTL_MAX_MINUTES, isValidSessionIdleMinutes, normalizeSessionIdleMinutes, SESSION_IDLE_DEFAULT_MINUTES, SESSION_IDLE_MIN_MINUTES, SESSION_IDLE_MAX_MINUTES, HOME_ROUTE_OPTIONS, HOME_ROUTE_PRIORITY, DEFAULT_HOME_ROUTES, isValidHomeRoute, isHomeRouteRole, normalizeHomeRoutes, homeRouteLabel } from '@icap/domain';
import { hashPassword, generateTempPassword } from '../auth/password.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
/** 在线判定窗口（心跳 TTL）设置键：M9-09「登录防护与会话」页维护（1~60 分钟），底层存秒，缺省（无该行）= 5 分钟。 */
const PRESENCE_SETTING_KEY = 'presence.heartbeat_ttl_seconds';
/** 会话空闲超时（无操作退回登录页）设置键：M9-09 维护，存 { idleMinutes }，缺省（无该行）= 15 分钟。 */
const SESSION_IDLE_SETTING_KEY = 'session.idle_timeout_minutes';
/** 角色 → 登录跳转首页设置键：M9-08「角色化跳转首页」页维护，缺省（无该行）= 代码默认映射。 */
const HOME_ROUTE_SETTING_KEY = 'home.route_by_role';

// 9 角色、部门线、角色层级与兼任规则一律取自 @icap/domain（rbac/roles.ts），此处不再镜像。

/** 返回 actor 可管理的角色集（部门线）；返回 null 表示不限（高层/system_admin）。 */
function manageableRoles(actorRoles: string[]): Set<string> | null {
  if (actorRoles.some((r) => (FULL_ACCESS_ROLES as string[]).includes(r))) return null;
  const set = new Set<string>();
  if (actorRoles.includes('marketing_manager')) for (const r of MARKETING_LINE) set.add(r);
  if (actorRoles.includes('sales_manager')) for (const r of SALES_LINE) set.add(r);
  return set;
}

/** 断言 actor 可管理目标现有角色集（全部落在本部门线内）；不限时直接放行。 */
function assertManages(actorRoles: string[], targetRoles: string[]): void {
  const allowed = manageableRoles(actorRoles);
  if (!allowed) return;
  if (targetRoles.some((r) => !allowed.has(r))) {
    throw new ForbiddenException({ code: 'FORBIDDEN', message: '只能管理本部门线（市场/销售）内的人员' });
  }
}

/** 严格依 person.job 岗位名称推导单一角色（对齐 demo_seed 的 CASE 映射）。 */
function roleFromJob(job?: string | null): string {
  const j = job ?? '';
  if (j.includes('老板')) return 'owner';
  if (j.includes('系统管理员')) return 'system_admin';
  if (j.includes('市场部经理')) return 'marketing_manager';
  if (j.includes('销售部经理')) return 'sales_manager';
  if (j.includes('销售主管')) return 'sales_supervisor';
  if (j.includes('销售业务')) return 'sales_rep';
  if (j.includes('运营主管') || j.includes('设计部经理')) return 'ops_supervisor';
  if (j.includes('运营专员') || j.includes('设计师')) return 'ops_specialist';
  return 'ops_specialist';
}

/** 部门线 → 本部门根节点名（花名册/人员列表按部门子树过滤，非角色线）：市场部页显市场部子树、销售部页显销售部子树。 */
const LINE_DEPT_ROOT: Record<'marketing' | 'sales', string> = { marketing: '市场部', sales: '销售部' };

/** 取某部门根及其全部子孙部门 id（递归 department.parent_id）。 */
async function deptSubtreeIds(rootName: string): Promise<number[]> {
  const { rows } = await appPool.query(
    `WITH RECURSIVE t AS (
       SELECT id FROM department WHERE org_id=$1 AND name=$2
       UNION ALL
       SELECT d.id FROM department d JOIN t ON d.parent_id = t.id WHERE d.org_id=$1
     ) SELECT id FROM t`,
    [ORG_ID, rootName],
  );
  return rows.map((r) => Number(r.id));
}

/**
 * 组合授予入参为完整角色集合：roles（整包，主角色在任意位置均可，由层级定序）优先；
 * 其次 role（主角色）+ concurrentRoles（兼任）；三者均未给 → null = 本次不改角色。
 * 主角色缺省（仅改兼任）时回落到当前主角色，避免 PATCH 半量入参丢主角色。
 */
function requestedRoles(input: { roles?: string[]; role?: string; concurrentRoles?: string[] }, currentPrimary?: string | null): string[] | null {
  if (input.roles !== undefined) return Array.isArray(input.roles) ? input.roles : [];
  if (input.role === undefined && input.concurrentRoles === undefined) return null;
  const primary = input.role ?? currentPrimary;
  if (!primary) return null;
  return [primary, ...(Array.isArray(input.concurrentRoles) ? input.concurrentRoles : [])];
}

/** 校验角色集合（层级/兼任上限/部门线）并返回规范化结果；越线或非法均就地抛出。 */
function assertRolesAssignable(roles: string[], allowed: Set<string> | null): string[] {
  const r = normalizeRoleAssignment(roles);
  if (!r.ok) throw new BadRequestException(r.message);
  if (allowed && r.roles.some((x) => !allowed.has(x))) {
    throw new ForbiddenException({ code: 'FORBIDDEN', message: '只能授予/调整为本部门线（市场/销售）内的角色' });
  }
  return r.roles;
}

/** 画像多选值归一：数组逐项 trim，或逗号/顿号/空格分隔的文本串拆分为去重非空字符串数组。 */
function toStrArray(v: unknown): string[] {
  const raw = Array.isArray(v)
    ? v.map((x) => String(x))
    : typeof v === 'string'
      ? v.split(/[,，、\s]+/)
      : [];
  const out: string[] = [];
  for (const s of raw) {
    const t = s.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export interface PersonRow {
  personId: number;
  username: string | null;
  realName: string | null;
  job: string | null;
  deptName: string | null;
  phone: string | null;
  email: string | null;
  derivedRole: string;
  enrolled: boolean;
  accountUserId: number | null;
  accountRoles: string[];
  accountStatus: string | null;
  superUserId: number | null;
}

export interface UserRow {
  userId: number;
  username: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  status: string;
  /** 全部角色，按层级由高到低（首元素即主角色）。 */
  roles: string[];
  primaryRole: string | null;
  /** 兼任角色（roles 去掉主角色后的余项，最多 2 个）。 */
  concurrentRoles: string[];
  managerUserId: number | null;
  delegatedConfirmerId: number | null;
  lastLoginAt: string | null;
  online: boolean;
  /** 业务画像（assign_profile）概要；未建画像时为 null / 空数组。 */
  region: string | null;
  productLines: string[];
  languages: string[];
  seniority: number | null;
  loadCap: number | null;
  /** 候选组标签（供 assign_rule.group_tag 圈定候选）与是否参与分派。 */
  groupTags: string[];
  profileEnabled: boolean;
}

/** 人员列表多字段模糊查询口径：文本列 ILIKE 包含匹配，role 走 icap_user_role 存在性匹配。 */
export interface UserFilter {
  username?: string;
  displayName?: string;
  email?: string;
  role?: string;
  status?: string;
  /** 部门线过滤：仅返回角色落在该线（市场/销售）内的账号；缺省=不限（系统管理/账号页用）。 */
  line?: 'marketing' | 'sales' | null;
}

@Injectable()
export class IdentityAdminService {
  private readonly logger = new Logger('identity');

  /** 人员列表 + 在线状态（≤1 分钟，取每用户最近有效会话心跳）；支持账号/姓名/邮箱/角色/状态多种模糊查询。 */
  async listUsers(filter: UserFilter = {}): Promise<UserRow[]> {
    const ttlMs = heartbeatTtlMs(await this.presenceTtlSeconds());
    const conds = ['u.org_id=$1', 'u.deleted_at IS NULL'];
    const params: unknown[] = [ORG_ID];
    const push = (clause: string, val: unknown): void => {
      params.push(val);
      conds.push(clause.replace('?', `$${params.length}`));
    };
    if (filter.username) push('u.username ILIKE ?', `%${filter.username}%`);
    if (filter.displayName) push('u.display_name ILIKE ?', `%${filter.displayName}%`);
    if (filter.email) push('u.email ILIKE ?', `%${filter.email}%`);
    if (filter.status) push('u.status = ?', filter.status);
    if (filter.role) push('EXISTS (SELECT 1 FROM icap_user_role ur WHERE ur.org_id=u.org_id AND ur.user_id=u.id AND ur.role_code = ?)', filter.role);
    if (filter.line === 'marketing' || filter.line === 'sales') {
      const deptIds = await deptSubtreeIds(LINE_DEPT_ROOT[filter.line]);
      push('EXISTS (SELECT 1 FROM person pp WHERE pp.id = u.person_id AND pp.dept_id = ANY(?))', deptIds);
    }
    const { rows } = await appPool.query(
      `SELECT u.id, u.username, u.display_name, u.email, u.phone, u.status, u.manager_user_id, u.delegated_confirmer_id, u.last_login_at,
              ap.region, ap.product_lines, ap.languages, ap.seniority, ap.load_cap, ap.group_tags, ap.enabled
         FROM icap_user u
         LEFT JOIN assign_profile ap ON ap.org_id = u.org_id AND ap.person_id = u.person_id AND ap.deleted_at IS NULL
        WHERE ${conds.join(' AND ')} ORDER BY u.id`,
      params,
    );
    const { rows: roleRows } = await appPool.query(`SELECT user_id, array_agg(role_code) AS roles FROM icap_user_role WHERE org_id=$1 GROUP BY user_id`, [ORG_ID]);
    const rolesByUser = new Map<number, string[]>(roleRows.map((r) => [Number(r.user_id), r.roles as string[]]));
    const { rows: sess } = await appPool.query(
      `SELECT DISTINCT ON (user_id) user_id, last_active_at FROM icap_session WHERE org_id=$1 AND revoked_at IS NULL ORDER BY user_id, last_active_at DESC`,
      [ORG_ID],
    );
    const lastActive = new Map<number, string>(sess.map((s) => [Number(s.user_id), s.last_active_at as string]));
    return rows.map((u) => {
      const la = lastActive.get(Number(u.id));
      // array_agg 不保证顺序，故按角色层级归一：主角色恒为首位，兼任取其后的余项。
      const roles = sortRoles((rolesByUser.get(Number(u.id)) as string[] | null) ?? []);
      return {
        userId: Number(u.id),
        username: u.username,
        displayName: u.display_name,
        email: u.email ?? null,
        phone: u.phone ?? null,
        status: u.status,
        roles,
        primaryRole: roles[0] ?? null,
        concurrentRoles: roles.slice(1),
        managerUserId: u.manager_user_id != null ? Number(u.manager_user_id) : null,
        delegatedConfirmerId: u.delegated_confirmer_id != null ? Number(u.delegated_confirmer_id) : null,
        lastLoginAt: u.last_login_at ? new Date(u.last_login_at).toISOString() : null,
        online: isOnline({ lastActiveAt: la ?? null }, ttlMs),
        region: u.region ?? null,
        productLines: Array.isArray(u.product_lines) ? (u.product_lines as string[]) : [],
        languages: Array.isArray(u.languages) ? (u.languages as string[]) : [],
        seniority: u.seniority != null ? Number(u.seniority) : null,
        loadCap: u.load_cap != null ? Number(u.load_cap) : null,
        groupTags: Array.isArray(u.group_tags) ? (u.group_tags as string[]) : [],
        profileEnabled: u.enabled == null ? true : Boolean(u.enabled),
      };
    });
  }

  /**
   * 人员详情（全部字段）：账号 icap_user + 角色层级 + 只读 person 花名册 + 业务分派画像 assign_profile + 登录与安全。
   * 密码散列（password_hash）属机密列，任何接口均不出库；部门经理仅可看本部门线（市场/销售）内人员，同 updateUser 口径。
   * 键名按展示口径取 ops/labels.ts 已收录的 snake_case（person.job → job_title、assign_profile.region → assign_region），避免同名字段跨模块歧义。
   */
  async userDetail(userId: number, actor: { userId: number; roles: string[] }): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(
      `SELECT u.id, u.org_id, u.person_id, u.username, u.display_name, u.email, u.phone, u.status,
              u.manager_user_id, mu.display_name AS manager_name,
              u.delegated_confirmer_id, du.display_name AS delegated_confirmer_name,
              u.must_change_password, u.failed_attempts, u.locked_until, u.last_login_at, u.pwd_updated_at,
              u.hash_algo, u.feishu_open_id, u.created_at, u.updated_at, u.deleted_at,
              (SELECT array_agg(ur.role_code) FROM icap_user_role ur WHERE ur.org_id=u.org_id AND ur.user_id=u.id) AS roles,
              (SELECT s.last_active_at FROM icap_session s
                WHERE s.org_id=u.org_id AND s.user_id=u.id AND s.revoked_at IS NULL
                ORDER BY s.last_active_at DESC LIMIT 1) AS last_active_at,
              p.real_name AS person_name, p.job AS job_title, p.class AS person_class, p.status AS person_status,
              d.name AS dept_name, sp.real_name AS super_person_name, su.id AS super_user_id,
              ap.region AS assign_region, ap.product_lines, ap.languages, ap.seniority, ap.load_cap, ap.group_tags,
              ap.enabled AS assign_enabled, COALESCE(cl.n, 0)::int AS current_load
         FROM icap_user u
         LEFT JOIN icap_user mu ON mu.org_id=u.org_id AND mu.id=u.manager_user_id AND mu.deleted_at IS NULL
         LEFT JOIN icap_user du ON du.org_id=u.org_id AND du.id=u.delegated_confirmer_id AND du.deleted_at IS NULL
         LEFT JOIN person p ON p.id = u.person_id
         LEFT JOIN department d ON d.id = p.dept_id
         LEFT JOIN person sp ON sp.id = p.super_id
         LEFT JOIN icap_user su ON su.org_id=$1 AND su.person_id = sp.id AND su.deleted_at IS NULL
         LEFT JOIN assign_profile ap ON ap.org_id=u.org_id AND ap.person_id = u.person_id AND ap.deleted_at IS NULL
         LEFT JOIN (
           SELECT owner_person_id, count(*)::int n FROM ownership
            WHERE org_id=$1 AND entity_type='customer' AND sea='private' AND deleted_at IS NULL
            GROUP BY owner_person_id
         ) cl ON cl.owner_person_id = u.person_id
        WHERE u.org_id=$1 AND u.id=$2 AND u.deleted_at IS NULL`,
      [ORG_ID, userId],
    );
    if (rows.length === 0) throw new NotFoundException(`user ${userId} 不存在`);
    const u = rows[0];
    const roles = sortRoles((u.roles as string[] | null) ?? []);
    assertManages(actor.roles, roles);
    const ttlMs = heartbeatTtlMs(await this.presenceTtlSeconds());
    return {
      账号: {
        user_id: Number(u.id),
        org_id: u.org_id,
        username: u.username,
        display_name: u.display_name,
        email: u.email ?? null,
        phone: u.phone ?? null,
        status: u.status,
        created_at: u.created_at,
        updated_at: u.updated_at,
        deleted_at: u.deleted_at,
      },
      角色与层级: {
        role: roles[0] ?? null,
        concurrent_roles: roles.slice(1),
        manager_user_id: u.manager_user_id ?? null,
        manager_name: u.manager_name ?? null,
        delegated_confirmer_id: u.delegated_confirmer_id ?? null,
        delegated_confirmer_name: u.delegated_confirmer_name ?? null,
      },
      '花名册基本信息（只读 person，不可在本系统修改）':
        u.person_id == null
          ? '未关联人事档案（手动开通的账号），无花名册基本信息'
          : {
              person_id: Number(u.person_id),
              person_name: u.person_name ?? null,
              job_title: u.job_title ?? null,
              dept_name: u.dept_name ?? null,
              person_class: u.person_class,
              rank_scope: scopeFromClass(u.person_class) ?? null,
              person_status: Number(u.person_status) === 1 ? '在职' : '离职',
              super_person_name: u.super_person_name ?? null,
              super_user_id: u.super_user_id ?? null,
            },
      '业务分派画像（assign_profile，M6-05 分派候选池）':
        u.assign_enabled == null
          ? '未建立画像（不在分派候选池内，可在「修改」表单补录）'
          : {
              assign_region: u.assign_region ?? null,
              product_lines: Array.isArray(u.product_lines) ? (u.product_lines as string[]) : [],
              languages: Array.isArray(u.languages) ? (u.languages as string[]) : [],
              seniority: Number(u.seniority),
              load_cap: Number(u.load_cap),
              group_tags: Array.isArray(u.group_tags) ? (u.group_tags as string[]) : [],
              assign_enabled: Boolean(u.assign_enabled),
              current_load: Number(u.current_load),
            },
      登录与安全: {
        online: isOnline({ lastActiveAt: u.last_active_at ?? null }, ttlMs),
        last_login_at: u.last_login_at ?? null,
        last_active_at: u.last_active_at ?? null,
        pwd_updated_at: u.pwd_updated_at ?? null,
        must_change_password: Boolean(u.must_change_password),
        failed_attempts: Number(u.failed_attempts),
        locked_until: u.locked_until ?? null,
        hash_algo: u.hash_algo ?? null,
        feishu_open_id: u.feishu_open_id ?? null,
      },
    };
  }

  /** 开通账号（临时密码 CSPRNG，首登强制改密）。返回一次性临时密码（仅此次展示，不落日志）。
   *  部门经理仅可在本部门线（市场/销售）内建号；高层/system_admin 不限。 */
  async createUser(
    input: { username: string; displayName: string; email?: string; role?: string; roles?: string[]; concurrentRoles?: string[]; managerUserId?: number; personId?: number },
    actor: { userId: number; roles: string[] },
  ): Promise<{ userId: number; tempPassword: string }> {
    if (!input.username || !input.displayName) throw new BadRequestException('username/displayName 必填');
    const allowed = manageableRoles(actor.roles);
    const wanted = requestedRoles(input);
    if (allowed && !wanted?.length) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: '只能在本部门线（市场/销售）内开通账号并指定该线角色' });
    }
    const grant = wanted?.length ? assertRolesAssignable(wanted, allowed) : [];
    const temp = generateTempPassword();
    const { hash, algo } = await hashPassword(temp);
    const userId = await tx(async (q) => {
      const r = await q(
        `INSERT INTO icap_user (org_id, person_id, username, display_name, email, password_hash, hash_algo, must_change_password, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,true,'active') RETURNING id`,
        [ORG_ID, input.personId ?? null, input.username, input.displayName, input.email ?? null, hash, algo],
      );
      const id = Number(r.rows[0].id);
      if (input.managerUserId) await q(`UPDATE icap_user SET manager_user_id=$2 WHERE org_id=$1 AND id=$3`, [ORG_ID, input.managerUserId, id]);
      for (const r of grant) await q(`INSERT INTO icap_user_role (org_id, user_id, role_code) VALUES ($1,$2,$3) ON CONFLICT (org_id, user_id, role_code) DO NOTHING`, [ORG_ID, id, r]);
      return id;
    });
    // 重建层级闭包（若设了上级）
    if (input.managerUserId) await appPool.query(`SELECT build_user_closure($1)`, [ORG_ID]);
    this.logger.log(JSON.stringify({ event: 'identity_user_create', userId, roles: grant.join('+'), actor: 'system' }));
    return { userId, tempPassword: temp };
  }

  async setStatus(userId: number, status: 'active' | 'disabled' | 'resigned'): Promise<{ ok: boolean }> {
    const { rowCount } = await appPool.query(`UPDATE icap_user SET status=$2, updated_at=now() WHERE org_id=$1 AND id=$3 AND deleted_at IS NULL`, [ORG_ID, status, userId]);
    if (!rowCount) throw new NotFoundException(`user ${userId} 不存在`);
    // 停用/离职：撤销在途会话
    if (status !== 'active') await appPool.query(`UPDATE icap_session SET revoked_at=now() WHERE org_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [ORG_ID, userId]);
    this.logger.log(JSON.stringify({ event: 'identity_user_status', userId, status }));
    return { ok: true };
  }

  /** 修改账号信息（改）：仅更新传入字段；角色非空则整体替换用户角色集合（1 主 + 至多 2 下属兼任）并重建层级闭包。
   *  部门经理仅可改本部门线内人员，且不得把人员改到本线之外；高层/system_admin 不限。
   *  姓名/邮箱/电话以只读 person 为唯一来源，M5 表单不开放（入参保留，供后续人事回写通道）。
   *  受托确认人：值未变化时不做权限判定（表单会把当前值预填回来，非管理员只改其他字段不应吃 403）；值有变化则仅 system_admin。
   *  业务画像：region/productLines/languages/seniority/loadCap/groupTags/assignEnabled 任一给出即按「现值兜底 + 本次覆盖」整包 upsert assign_profile。 */
  async updateUser(
    userId: number,
    input: {
      displayName?: string;
      email?: string;
      phone?: string;
      status?: 'active' | 'disabled' | 'resigned';
      role?: string;
      roles?: string[];
      concurrentRoles?: string[];
      managerUserId?: number | null;
      region?: string;
      productLines?: string[] | string;
      languages?: string[] | string;
      seniority?: number | string;
      loadCap?: number | string;
      groupTags?: string[] | string;
      assignEnabled?: boolean;
    },
    actor: { userId: number; roles: string[] },
  ): Promise<{ ok: boolean }> {
    const { rows } = await appPool.query(
      `SELECT u.id, u.person_id,
              (SELECT array_agg(role_code) FROM icap_user_role ur WHERE ur.org_id=u.org_id AND ur.user_id=u.id) AS roles
         FROM icap_user u WHERE u.org_id=$1 AND u.id=$2 AND u.deleted_at IS NULL`,
      [ORG_ID, userId],
    );
    if (rows.length === 0) throw new NotFoundException(`user ${userId} 不存在`);
    const currentRoles = sortRoles((rows[0].roles as string[] | null) ?? []);
    assertManages(actor.roles, currentRoles);
    const allowed = manageableRoles(actor.roles);
    const asked = requestedRoles(input, currentRoles[0] ?? null);
    const grant = asked ? assertRolesAssignable(asked, allowed) : null;
    if (input.status && !['active', 'disabled', 'resigned'].includes(input.status)) throw new BadRequestException(`非法状态：${String(input.status)}`);

    // 受托确认人不再在本接口维护：0063 起 icap_user.delegated_confirmer_id 退化为 event_delegation
    // （matter='deal_confirm'）的派生快照，登记/撤销一律走 M6-09「审批与委托规则」台账（0071 起），此处传入同名字段将被忽略。

    // 业务（分派）画像：按 person_id 一人一画像，未建的补建（入系统时未填画像的销售岗也可从此补齐）
    const wantsProfile =
      input.region !== undefined || input.productLines !== undefined || input.languages !== undefined ||
      input.seniority !== undefined || input.loadCap !== undefined || input.groupTags !== undefined || input.assignEnabled !== undefined;
    let profile: {
      personId: number; region: string | null; productLines: string[]; languages: string[];
      seniority: number; loadCap: number; groupTags: string[]; enabled: boolean;
    } | null = null;
    if (wantsProfile) {
      if (rows[0].person_id == null) throw new BadRequestException('该账号未关联人事档案，无法维护业务分派画像');
      const personId = Number(rows[0].person_id);
      const { rows: cur } = await appPool.query(
        `SELECT region, product_lines, languages, seniority, load_cap, group_tags, enabled
           FROM assign_profile WHERE org_id=$1 AND person_id=$2 AND deleted_at IS NULL`,
        [ORG_ID, personId],
      );
      const c = (cur[0] ?? {}) as {
        region?: string | null; product_lines?: unknown; languages?: unknown; seniority?: number | null;
        load_cap?: number | null; group_tags?: unknown; enabled?: boolean | null;
      };
      const seniority = input.seniority !== undefined ? Number(input.seniority) : Number(c.seniority ?? 3);
      const loadCap = input.loadCap !== undefined ? Number(input.loadCap) : Number(c.load_cap ?? 50);
      if (!Number.isInteger(seniority) || seniority < 1 || seniority > 5) throw new BadRequestException({ code: 'PROFILE_SENIORITY_INVALID', message: '资深级需为 1~5 的整数' });
      if (!Number.isInteger(loadCap) || loadCap <= 0) throw new BadRequestException({ code: 'PROFILE_LOADCAP_INVALID', message: '私海负载上限需为正整数' });
      const region = input.region !== undefined ? String(input.region).trim() : (c.region ?? null);
      if (input.region !== undefined && !region) throw new BadRequestException({ code: 'PROFILE_REGION_INVALID', message: '负责区域不可清空；如需保持原值请留空该字段' });
      // 尚无画像的补录路径：负责区域是分派硬性匹配维度，建画像时必须给值（与「修改」表单 hint 同口径）
      if (!cur.length && !region) throw new BadRequestException({ code: 'PROFILE_REGION_REQUIRED', message: '该账号尚无分派画像，首次补录需填写负责区域' });
      profile = {
        personId,
        region: region || null,
        productLines: input.productLines !== undefined ? toStrArray(input.productLines) : toStrArray(c.product_lines ?? []),
        languages: input.languages !== undefined ? toStrArray(input.languages) : toStrArray(c.languages ?? []),
        seniority,
        loadCap,
        groupTags: input.groupTags !== undefined ? toStrArray(input.groupTags) : toStrArray(c.group_tags ?? []),
        enabled: input.assignEnabled !== undefined ? input.assignEnabled === true : Boolean(c.enabled ?? true),
      };
    }

    await tx(async (q) => {
      await q(
        `UPDATE icap_user SET
           display_name = COALESCE($2, display_name),
           email = COALESCE($3, email),
           phone = COALESCE($4, phone),
           status = COALESCE($5, status),
           manager_user_id = CASE WHEN $6::boolean THEN $7 ELSE manager_user_id END,
           updated_at = now()
         WHERE org_id=$1 AND id=$8 AND deleted_at IS NULL`,
        [ORG_ID, input.displayName ?? null, input.email ?? null, input.phone ?? null, input.status ?? null, input.managerUserId !== undefined, input.managerUserId ?? null, userId],
      );
      if (grant) {
        await q(`DELETE FROM icap_user_role WHERE org_id=$1 AND user_id=$2`, [ORG_ID, userId]);
        for (const r of grant) {
          await q(`INSERT INTO icap_user_role (org_id, user_id, role_code) VALUES ($1,$2,$3) ON CONFLICT (org_id, user_id, role_code) DO NOTHING`, [ORG_ID, userId, r]);
        }
      }
      if (profile) {
        await q(
          `INSERT INTO assign_profile (org_id, person_id, region, product_lines, languages, seniority, load_cap, group_tags, enabled)
           VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8::jsonb,$9)
           ON CONFLICT (org_id, person_id) WHERE deleted_at IS NULL
           DO UPDATE SET region=EXCLUDED.region, product_lines=EXCLUDED.product_lines, languages=EXCLUDED.languages,
                         seniority=EXCLUDED.seniority, load_cap=EXCLUDED.load_cap, group_tags=EXCLUDED.group_tags,
                         enabled=EXCLUDED.enabled, updated_at=now()`,
          [
            ORG_ID, profile.personId, profile.region, JSON.stringify(profile.productLines), JSON.stringify(profile.languages),
            profile.seniority, profile.loadCap, JSON.stringify(profile.groupTags), profile.enabled,
          ],
        );
      }
    });
    if (grant || input.managerUserId !== undefined) await appPool.query(`SELECT build_user_closure($1)`, [ORG_ID]);
    if (input.status && input.status !== 'active') await appPool.query(`UPDATE icap_session SET revoked_at=now() WHERE org_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [ORG_ID, userId]);
    this.logger.log(JSON.stringify({ event: 'identity_user_update', userId, roles: grant?.join('+'), status: input.status, profile: wantsProfile }));
    return { ok: true };
  }

  /** 删除账号（软删）：置 deleted_at + 离职状态并撤销在途会话（不物理删，留痕可审）。
   *  部门经理仅可删本部门线内人员；高层/system_admin 不限。 */
  async deleteUser(userId: number, actor: { userId: number; roles: string[] }): Promise<{ ok: boolean }> {
    if (userId === actor.userId) throw new BadRequestException('不可删除本人账号');
    const { rows } = await appPool.query(
      `SELECT (SELECT array_agg(role_code) FROM icap_user_role ur WHERE ur.org_id=u.org_id AND ur.user_id=u.id) AS roles
         FROM icap_user u WHERE u.org_id=$1 AND u.id=$2 AND u.deleted_at IS NULL`,
      [ORG_ID, userId],
    );
    if (rows.length === 0) throw new NotFoundException(`user ${userId} 不存在`);
    assertManages(actor.roles, (rows[0].roles as string[] | null) ?? []);
    const { rowCount } = await appPool.query(`UPDATE icap_user SET deleted_at=now(), status='resigned', updated_at=now() WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, userId]);
    if (!rowCount) throw new NotFoundException(`user ${userId} 不存在`);
    await appPool.query(`UPDATE icap_session SET revoked_at=now() WHERE org_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [ORG_ID, userId]);
    await appPool.query(`SELECT build_user_closure($1)`, [ORG_ID]);
    this.logger.log(JSON.stringify({ event: 'identity_user_delete', userId, actorUserId: actor.userId }));
    return { ok: true };
  }

  /** 花名册：从只读 person 表查人员基本信息，按部门子树（市场部/销售部及其下属组）过滤，
   *  并标注是否已入系统 / 已有账号与上级对应账号。基本信息不可在系统内改，只能从此处“添加到系统”。 */
  async listPersons(line: 'marketing' | 'sales'): Promise<PersonRow[]> {
    const deptIds = await deptSubtreeIds(LINE_DEPT_ROOT[line]);
    const { rows } = await appPool.query(
      `SELECT p.id, p.username, p.real_name, p.job, p.phone, p.email,
              d.name AS dept_name,
              u.id AS account_user_id, u.status AS account_status,
              (SELECT array_agg(role_code) FROM icap_user_role ur WHERE ur.org_id=u.org_id AND ur.user_id=u.id) AS account_roles,
              su.id AS super_user_id
         FROM person p
         LEFT JOIN department d ON d.id = p.dept_id
         LEFT JOIN icap_user u ON u.org_id=$1 AND u.person_id = p.id AND u.deleted_at IS NULL
         LEFT JOIN person sp ON sp.id = p.super_id
         LEFT JOIN icap_user su ON su.org_id=$1 AND su.person_id = sp.id AND su.deleted_at IS NULL
        WHERE p.status = 1 AND p.dept_id = ANY($2)
        ORDER BY p.dept_id, p.id`,
      [ORG_ID, deptIds],
    );
    return rows
      .map((r) => {
        const derivedRole = roleFromJob(r.job);
        return {
          personId: Number(r.id),
          username: r.username ?? null,
          realName: r.real_name ?? null,
          job: r.job ?? null,
          deptName: r.dept_name ?? null,
          phone: r.phone ?? null,
          email: r.email ?? null,
          derivedRole,
          enrolled: r.account_user_id != null,
          accountUserId: r.account_user_id != null ? Number(r.account_user_id) : null,
          accountRoles: sortRoles((r.account_roles as string[] | null) ?? []),
          accountStatus: r.account_status ?? null,
          superUserId: r.super_user_id != null ? Number(r.super_user_id) : null,
        } as PersonRow;
      });
  }

  /** 从花名册“添加到系统”：以 person 为基本信息唯一来源生成 icap_user，并写 icap_user_role（+ 上级闭包）。
   *  主角色默认由 person.job 推导（可由经理传入覆盖），兼任取推导角色的下属角色（最多 2 个）；
   *  部门经理仅可入本部门线人员并授予本线角色。 */
  async enrollPerson(
    personId: number,
    input: { role?: string; roles?: string[]; concurrentRoles?: string[]; managerUserId?: number | null; region?: string; productLines?: string[] | string; languages?: string[] | string; seniority?: number | string; loadCap?: number | string },
    actor: { userId: number; roles: string[] },
  ): Promise<{ userId: number; tempPassword: string }> {
    const { rows } = await appPool.query(`SELECT id, username, real_name, email, phone, job, super_id FROM person WHERE id=$1 AND status=1`, [personId]);
    if (rows.length === 0) throw new NotFoundException(`person ${personId} 不存在或已离职`);
    const p = rows[0];
    const derived = roleFromJob(p.job);
    const allowed = manageableRoles(actor.roles);
    if (allowed && !allowed.has(derived)) throw new ForbiddenException({ code: 'FORBIDDEN', message: '只能添加本部门线（市场/销售）内的人员' });
    const grant = assertRolesAssignable(requestedRoles(input, derived) ?? [derived], allowed);
    const dup = await appPool.query(`SELECT id FROM icap_user WHERE org_id=$1 AND person_id=$2 AND deleted_at IS NULL`, [ORG_ID, personId]);
    if (dup.rows.length) throw new ConflictException({ code: 'ALREADY_ENROLLED', message: '该人员已在系统中' });
    if (!p.username) throw new BadRequestException('person 缺账号名，无法入系统');
    const nameTaken = await appPool.query(`SELECT id FROM icap_user WHERE org_id=$1 AND username=$2 AND deleted_at IS NULL`, [ORG_ID, p.username]);
    if (nameTaken.rows.length) throw new ConflictException({ code: 'USERNAME_TAKEN', message: `账号名 ${p.username} 已被占用` });

    // 直属上级：优先传入值，否则由 person.super_id 对应人员的已有账号推导
    let managerUserId = input.managerUserId ?? null;
    if (managerUserId == null && p.super_id != null) {
      const { rows: su } = await appPool.query(`SELECT u.id FROM icap_user u JOIN person sp ON sp.id=u.person_id WHERE u.org_id=$1 AND sp.id=$2 AND u.deleted_at IS NULL`, [ORG_ID, p.super_id]);
      managerUserId = su[0]?.id != null ? Number(su[0].id) : null;
    }

    const temp = generateTempPassword();
    const { hash, algo } = await hashPassword(temp);
    const email = p.email ?? `${String(p.username).toLowerCase()}@icap.demo`;

    // 销售线入系统必填业务（分派）画像→写 assign_profile（M6-05 分派候选池）；市场/运营线不强制。
    const isSales = grant.some((r) => (SALES_LINE as string[]).includes(r));
    let profile: { region: string; productLines: string[]; languages: string[]; seniority: number; loadCap: number } | null = null;
    if (isSales) {
      const region = String(input.region ?? '').trim();
      const seniority = Number(input.seniority);
      const loadCap = Number(input.loadCap);
      if (!region) throw new BadRequestException({ code: 'PROFILE_REGION_REQUIRED', message: '销售入系统必须填写负责区域（业务画像）' });
      if (!Number.isInteger(seniority) || seniority < 1 || seniority > 5) throw new BadRequestException({ code: 'PROFILE_SENIORITY_INVALID', message: '资深级需为 1~5 的整数' });
      if (!Number.isInteger(loadCap) || loadCap <= 0) throw new BadRequestException({ code: 'PROFILE_LOADCAP_INVALID', message: '私海负载上限需为正整数' });
      profile = { region, productLines: toStrArray(input.productLines), languages: toStrArray(input.languages), seniority, loadCap };
    }

    const userId = await tx(async (q) => {
      const r = await q(
        `INSERT INTO icap_user (org_id, person_id, username, display_name, email, phone, manager_user_id, password_hash, hash_algo, must_change_password, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,'active') RETURNING id`,
        [ORG_ID, personId, p.username, p.real_name, email, p.phone ?? null, managerUserId, hash, algo],
      );
      const id = Number(r.rows[0].id);
      for (const rc of grant) await q(`INSERT INTO icap_user_role (org_id, user_id, role_code) VALUES ($1,$2,$3) ON CONFLICT (org_id, user_id, role_code) DO NOTHING`, [ORG_ID, id, rc]);
      if (profile) {
        await q(
          `INSERT INTO assign_profile (org_id, person_id, region, product_lines, languages, seniority, load_cap, enabled)
           VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,true)
           ON CONFLICT (org_id, person_id) WHERE deleted_at IS NULL
           DO UPDATE SET region=EXCLUDED.region, product_lines=EXCLUDED.product_lines, languages=EXCLUDED.languages, seniority=EXCLUDED.seniority, load_cap=EXCLUDED.load_cap, enabled=true, updated_at=now()`,
          [ORG_ID, personId, profile.region, JSON.stringify(profile.productLines), JSON.stringify(profile.languages), profile.seniority, profile.loadCap],
        );
      }
      return id;
    });
    if (managerUserId) await appPool.query(`SELECT build_user_closure($1)`, [ORG_ID]);
    this.logger.log(JSON.stringify({ event: 'identity_person_enroll', personId, userId, roles: grant.join('+'), actorUserId: actor.userId }));
    return { userId, tempPassword: temp };
  }

  /** 心跳：bump 本人有效会话 last_active_at（在线状态 ≤1 分钟）。 */
  async heartbeat(userId: number): Promise<{ ok: boolean }> {
    await appPool.query(`UPDATE icap_session SET last_active_at=now() WHERE org_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [ORG_ID, userId]);
    return { ok: true };
  }

  /** 在线判定窗口（秒）：读 icap_setting，缺省 / 非法一律回落缺省值（不抛错，保证人员列表恒可用）。 */
  private async presenceTtlSeconds(): Promise<number> {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, PRESENCE_SETTING_KEY]);
    const v = rows[0]?.value as { ttlSeconds?: unknown } | undefined;
    return normalizeHeartbeatTtlSeconds(v?.ttlSeconds);
  }

  /** 在线判定窗口配置回显（M9-09，分钟口径 1~60 默认 5）：当前值 + 允许范围 + 是否仍为缺省。 */
  async presenceConfig(): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(
      `SELECT value, updated_at FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`,
      [ORG_ID, PRESENCE_SETTING_KEY],
    );
    const v = rows[0]?.value as { ttlSeconds?: unknown } | undefined;
    const ttlSeconds = normalizeHeartbeatTtlSeconds(v?.ttlSeconds);
    return {
      ttlMinutes: heartbeatTtlMinutesFromSeconds(ttlSeconds),
      ttlSeconds,
      isDefault: ttlSeconds === heartbeatTtlSecondsFromMinutes(HEARTBEAT_TTL_DEFAULT_MINUTES),
      minMinutes: HEARTBEAT_TTL_MIN_MINUTES,
      maxMinutes: HEARTBEAT_TTL_MAX_MINUTES,
      defaultMinutes: HEARTBEAT_TTL_DEFAULT_MINUTES,
      updatedAt: rows[0]?.updated_at ? new Date(rows[0].updated_at as string).toISOString() : null,
    };
  }

  /** 保存在线判定窗口（分钟，1~60）：非整数 / 越界直接 400；底层存整分钟秒数，落库后在线灯判定即时生效。 */
  async savePresenceConfig(ttlMinutes: unknown, actor: { userId: number }): Promise<Record<string, unknown>> {
    if (!isValidHeartbeatTtlMinutes(ttlMinutes)) {
      throw new BadRequestException({
        code: 'PRESENCE_TTL_INVALID',
        message: `在线判定窗口需为 ${HEARTBEAT_TTL_MIN_MINUTES}~${HEARTBEAT_TTL_MAX_MINUTES} 之间的整数分钟`,
      });
    }
    const n = Number(ttlMinutes);
    const seconds = heartbeatTtlSecondsFromMinutes(n);
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, PRESENCE_SETTING_KEY, JSON.stringify({ ttlSeconds: seconds }), actor.userId],
    );
    this.logger.log(JSON.stringify({ event: 'presence_config_update', ttlMinutes: n, ttlSeconds: seconds, actorUserId: actor.userId }));
    return this.presenceConfig();
  }

  /** 会话空闲超时配置回显（M9-09，退回登录页）：默认 15 分钟，允许 10~60 整数分钟。 */
  async sessionIdleConfig(): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(
      `SELECT value, updated_at FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`,
      [ORG_ID, SESSION_IDLE_SETTING_KEY],
    );
    const v = rows[0]?.value as { idleMinutes?: unknown } | undefined;
    return {
      idleMinutes: normalizeSessionIdleMinutes(v?.idleMinutes),
      isDefault: normalizeSessionIdleMinutes(v?.idleMinutes) === SESSION_IDLE_DEFAULT_MINUTES,
      minMinutes: SESSION_IDLE_MIN_MINUTES,
      maxMinutes: SESSION_IDLE_MAX_MINUTES,
      defaultMinutes: SESSION_IDLE_DEFAULT_MINUTES,
      updatedAt: rows[0]?.updated_at ? new Date(rows[0].updated_at as string).toISOString() : null,
    };
  }

  /** 保存会话空闲超时（分钟，10~60）：非整数 / 越界直接 400；落库后 verifySession 每次校验即时读取生效。 */
  async saveSessionIdleConfig(idleMinutes: unknown, actor: { userId: number }): Promise<Record<string, unknown>> {
    if (!isValidSessionIdleMinutes(idleMinutes)) {
      throw new BadRequestException({
        code: 'SESSION_IDLE_INVALID',
        message: `无操作退回登录页时间需为 ${SESSION_IDLE_MIN_MINUTES}~${SESSION_IDLE_MAX_MINUTES} 之间的整数分钟`,
      });
    }
    const n = Number(idleMinutes);
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, SESSION_IDLE_SETTING_KEY, JSON.stringify({ idleMinutes: n }), actor.userId],
    );
    this.logger.log(JSON.stringify({ event: 'session_idle_config_update', idleMinutes: n, actorUserId: actor.userId }));
    return this.sessionIdleConfig();
  }

  /** 角色 → 登录跳转首页设置原文（icap_setting 单行，缺省空对象）。 */
  private async readHomeRoutesRaw(): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, HOME_ROUTE_SETTING_KEY]);
    const v = rows[0]?.value;
    return (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  }

  /** 角色 → 登录跳转首页（合并在线覆盖，非法回落缺省）。供 /auth/me 与登录响应附带，前端据此跳转。 */
  async homeRoutes(): Promise<Record<string, string>> {
    return normalizeHomeRoutes(await this.readHomeRoutesRaw());
  }

  /** M9-08 列表：每个角色一行（当前首页 + 是否仍为系统默认），按登录优先级排序。 */
  async listHomeRoutes(): Promise<Record<string, unknown>[]> {
    const raw = await this.readHomeRoutesRaw();
    const routes = normalizeHomeRoutes(raw);
    return HOME_ROUTE_PRIORITY.map((role) => {
      const route = routes[role] ?? DEFAULT_HOME_ROUTES[role];
      return {
        id: role,
        role,
        route,
        route_label: homeRouteLabel(route),
        is_default: !isValidHomeRoute(raw[role]) || raw[role] === DEFAULT_HOME_ROUTES[role],
      };
    });
  }

  /** 可选落地页白名单（供前端下拉；不含规划中页面）。 */
  homeRouteOptions(): { route: string; label: string }[] {
    return HOME_ROUTE_OPTIONS.map((o) => ({ route: o.route, label: o.label }));
  }

  /** 保存某角色的登录跳转首页：未知角色 / 非白名单路由一律 400；落库后下次登录生效。 */
  async saveHomeRoute(role: string, route: unknown, actor: { userId: number }): Promise<Record<string, unknown>> {
    if (!isHomeRouteRole(role)) throw new BadRequestException({ code: 'HOME_ROUTE_ROLE_INVALID', message: '未知角色' });
    if (!isValidHomeRoute(route)) {
      throw new BadRequestException({ code: 'HOME_ROUTE_INVALID', message: '跳转首页必须是系统内可选的落地页' });
    }
    const raw = await this.readHomeRoutesRaw();
    const next = normalizeHomeRoutes({ ...raw, [role]: route });
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, HOME_ROUTE_SETTING_KEY, JSON.stringify(next), actor.userId],
    );
    this.logger.log(JSON.stringify({ event: 'home_route_update', role, route, actorUserId: actor.userId }));
    return { role, route, route_label: homeRouteLabel(route) };
  }

  /** 工作统计（仅辅助考评/调度，不自动处罚）：处理量/首响达标/赢单等聚合。 */
  async workStats(userId: number): Promise<Record<string, number>> {
    // inquiry.owner_person_id 存 person 编号（归属同步维护），icap_user.id 与其不同源，须先换算，
    // 否则 owned/responded/won/lost 恒为 0；review_queue.assigned_user_id 仍是 icap_user(id)。
    const { rows: pm } = await appPool.query(`SELECT person_id FROM icap_user WHERE org_id=$1 AND id=$2`, [ORG_ID, userId]);
    const personId = pm[0]?.person_id != null ? Number(pm[0].person_id) : 0;
    const { rows } = await appPool.query(
      `SELECT
         (SELECT count(*) FROM inquiry WHERE org_id=$1 AND owner_person_id=$2 AND deleted_at IS NULL)::int AS owned,
         -- 已首响：S6 报价及之后；S5 商机跟进内已推进到 S5-2 二次跟进 / S5-3 三次跟进（仍在 S5-1 首响的不计）
         (SELECT count(*) FROM inquiry WHERE org_id=$1 AND owner_person_id=$2 AND deleted_at IS NULL
            AND (funnel_stage IN ('S6','S7','S8')
                 OR (funnel_stage='S5' AND COALESCE(funnel_sub_stage,'') IN ('S5-2','S5-3'))))::int AS responded,
         (SELECT count(*) FROM inquiry WHERE org_id=$1 AND owner_person_id=$2 AND deleted_at IS NULL AND funnel_stage='S8')::int AS won,
         (SELECT count(*) FROM inquiry WHERE org_id=$1 AND owner_person_id=$2 AND deleted_at IS NULL AND funnel_stage='lost')::int AS lost,
         (SELECT count(*) FROM review_queue WHERE org_id=$1 AND assigned_user_id=$3 AND closed_at IS NOT NULL)::int AS reviews_closed`,
      [ORG_ID, personId, userId],
    );
    return rows[0] ?? {};
  }
}

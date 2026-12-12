// 权限判定式（PRD 3.2 / M8-04）—— 纯函数，全系统授权唯一权威。
// 判定顺序：能力并集 → 任一 deny 即拒（deny 优先，不可被 allow 覆盖）→
//           scope 取最宽 allow → 行级范围校验 → 空集默认拒绝。
export type Capability = string;
export type Scope = 'self' | 'team' | 'department' | 'company';

export interface PermissionGrant {
  capability: Capability; // 精确能力，或 '*' 通配该角色全部能力
  effect: 'allow' | 'deny';
  scope: Scope;
}

export interface Requester {
  id: string;
  teamId: string;
  deptId: string;
  subordinateIds: Set<string>; // 含本人的下级闭包（由 icap_user_closure / person.super_id 派生）
  // 职级可及范围：由 person.class + 组织树推导（见 scopeFromClass）。
  // 作用是把"数据范围/层级"维度从 role 解耦——role 决定"能不能做"，class 决定"能做多大范围"。
  // 缺省（undefined）表示不额外收紧，退化为沿用 role 授予的 scope（向后兼容）。
  rankScope?: Scope;
}

export interface RowContext {
  ownerId: string | null;
  ownerTeamId?: string;
  ownerDeptId?: string;
}

export interface AuthorizeInput {
  requester: Requester;
  grants: PermissionGrant[];
  capability: Capability;
  row: RowContext;
}

export interface AuthorizeResult {
  allow: boolean;
  scope?: Scope;
  denyReason?: string;
}

const SCOPE_WIDTH: Record<Scope, number> = { self: 1, team: 2, department: 3, company: 4 };

/**
 * 由 person.class（0=最高，数字越小级别越高）推导职级可及范围。
 * 0/1 → company，2 → department，3 → team，≥4 → self；null/undefined → 不收紧（返回 undefined）。
 * class 沿 super_id 汇报链单调递增，故此映射即组织树深度的等价表达。
 */
export function scopeFromClass(cls: number | null | undefined): Scope | undefined {
  if (cls === null || cls === undefined) return undefined;
  if (cls <= 1) return 'company';
  if (cls === 2) return 'department';
  if (cls === 3) return 'team';
  return 'self';
}

/** 收紧：取 role 授予 scope 与职级 rankScope 中更窄的一档；rankScope 缺省则原样返回。 */
function clampByRank(granted: Scope, rank?: Scope): Scope {
  if (!rank) return granted;
  return SCOPE_WIDTH[granted] <= SCOPE_WIDTH[rank] ? granted : rank;
}

function matchesScope(scope: Scope, req: Requester, row: RowContext): boolean {
  switch (scope) {
    case 'company':
      return true;
    case 'department':
      return !!row.ownerDeptId && row.ownerDeptId === req.deptId;
    case 'team':
      return !!row.ownerTeamId
        ? row.ownerTeamId === req.teamId
        : row.ownerId !== null && req.subordinateIds.has(row.ownerId);
    case 'self':
      return row.ownerId === req.id;
  }
}

/** 判定用户对某能力+数据行是否放行。默认拒绝。 */
export function authorize(input: AuthorizeInput): AuthorizeResult {
  const { requester, grants, capability, row } = input;
  const matched = grants.filter((g) => g.capability === capability || g.capability === '*');
  if (matched.length === 0) return { allow: false, denyReason: '无匹配能力授予（默认拒绝）' };
  if (matched.some((g) => g.effect === 'deny'))
    return { allow: false, denyReason: '存在 deny，deny 优先拒绝' };

  const allows = matched.filter((g) => g.effect === 'allow');
  // 职级收紧：每条 allow 的可及范围 = clamp(role 授予 scope, class 推导 rankScope)。
  // rankScope 缺省时等价于沿用授予 scope，既有判定完全不变。
  const clamped = allows.map((g) => ({ ...g, scope: clampByRank(g.scope, requester.rankScope) }));
  // 取最宽 allow，并逐一校验行范围；返回第一个满足的最宽范围
  const sorted = [...clamped].sort((a, b) => SCOPE_WIDTH[b.scope] - SCOPE_WIDTH[a.scope]);
  for (const g of sorted) {
    if (matchesScope(g.scope, requester, row)) return { allow: true, scope: g.scope };
  }
  return { allow: false, scope: sorted[0]?.scope, denyReason: '超出可访问范围' };
}

/**
 * 严格上级判定：descendant 必须在 ancestor 的下级闭包内且非本人。
 * 用于赢单验证人 / 会签：不得自确认、不得同级确认（PRD 3.3、M3-03-07）。
 */
export function isStrictSuperior(ancestor: Requester, descendantId: string): boolean {
  return descendantId !== ancestor.id && ancestor.subordinateIds.has(descendantId);
}

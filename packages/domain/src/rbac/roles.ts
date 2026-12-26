// 角色层级与兼任规则（PRD 3.2 / M5 人员管理）—— 纯函数，身份授予侧的唯一权威。
// 口径：一人 = 1 个主角色 + 至多 2 个兼任角色；兼任只能取「主角色管辖部门线内、且层级更低」的下属角色
//       （全部层级，不限直接下级）。例：marketing_manager（市场部经理）可兼 ops_supervisor（运营主管）
//       + ops_specialist（运营专员）。
// 层级对齐 person.class 的语义（0=老板/系统管理员，1=总经理，2=部门经理，3=主管，4=专员），
//   但不读取 person.class：数据可见范围仍由 class → scopeFromClass 决定，本文件只管「谁能兼谁」。
// 提权护栏：system_admin 与 owner 同处 0 级，故永远不会成为他人的兼任候选（兼任只向下）；
//   反之高层三角色（owner/gm/system_admin）兼任时不限部门线，便于演示与技术支持代岗。
// 注意 deny 优先：兼任角色若自带 deny 护栏（如 sales_rep 的 analytics:view deny），会收紧该能力，
//   这是设计预期（兼任即承担该角色的限制），授予侧不额外拦截。
// signer（会签人）= 独立职能岗（M5-04 会签人管理登记后开通的系统账号，M1-04 会签工作台处理本人待会签）：
//   既不属市场线也不属销售线，且**既不可被他人兼任、自己也不兼任他人**（见 STANDALONE_ROLES）。
export const ROLES = [
  'owner', 'gm', 'system_admin', 'marketing_manager', 'sales_manager', 'ops_supervisor', 'sales_supervisor', 'sales_rep', 'ops_specialist', 'signer',
] as const;
export type RoleCode = (typeof ROLES)[number];

/** 部门线（人员管理行级隔离）：市场线 / 销售线；高层三角色不限。 */
export const MARKETING_LINE: RoleCode[] = ['marketing_manager', 'ops_supervisor', 'ops_specialist'];
export const SALES_LINE: RoleCode[] = ['sales_manager', 'sales_supervisor', 'sales_rep'];
export const FULL_ACCESS_ROLES: RoleCode[] = ['system_admin', 'gm', 'owner'];
/** 独立职能岗：不属任何部门线，不参与兼任关系（不作为他人的可兼候选，自身也不兼别人）。 */
export const STANDALONE_ROLES: RoleCode[] = ['signer'];

/**
 * 纯会签人的运行期最小访问面（M1-04）：角色集只含 signer 时，只放行会签工作台自身端点的首段路径。
 * 口径（用户 2026-12-26）：财务 / 法务 / 产品类外部会签人登录后**只访问 M1-04**，不看也不操作其他页面。
 *   - 前端由 menu.ts 的模块 `denyRoles: ['signer']` 收口导航（M5/M6/M7/M8/M11 不可见，仅留 M1-04 与 M10 账户自助）；
 *   - 后端在此按端点前缀兜底，防绕过前端直接调报价 / 知识 / 规则 / 工具箱等业务接口；
 *   - signer 的 workbench:view / quotation:view 授予只为支撑 M1-04 列表与其单据内容读取，不开放其他页面；
 *   - 叠加了其他角色的账号（M5-04 给在册员工补授 signer，主角色保留）不受本面限制，仍按其主角色访问。
 */
export const SIGNER_ONLY_API_PREFIXES: string[] = ['countersign'];

/** 角色集是否为「纯会签人」（只含 signer，无其他角色）。 */
export function isSignerOnly(roles: readonly string[]): boolean {
  return roles.length > 0 && roles.every((r) => r === 'signer');
}

/**
 * 纯会签人的请求是否落在最小面内。path 取 req.originalUrl（可能带全局前缀 /api），
 * 只比对首段非空路径，故 `/api/countersign/my`、`countersign/decide` 均命中，`/quotation/1` 不命中。
 */
export function signerScopeAllowed(path: string, prefixes: readonly string[] = SIGNER_ONLY_API_PREFIXES): boolean {
  const first = String(path ?? '')
    .replace(/^\/api(?=\/)/, '')
    .split('/')
    .filter(Boolean)[0];
  return first != null && prefixes.includes(first);
}

/** 角色层级（0=最高，数字越大越下属）。同级仅 owner/system_admin（各自链顶，互不兼任）。 */
export const ROLE_LEVEL: Record<RoleCode, number> = {
  owner: 0,
  system_admin: 0,
  gm: 1,
  marketing_manager: 2,
  sales_manager: 2,
  signer: 2,
  ops_supervisor: 3,
  sales_supervisor: 3,
  sales_rep: 4,
  ops_specialist: 4,
};

/** 兼任上限（不含主角色）。即一人最多 3 个角色。 */
export const MAX_CONCURRENT_ROLES = 2;

export function isKnownRole(role: unknown): role is RoleCode {
  return typeof role === 'string' && (ROLES as readonly string[]).includes(role);
}

/** 角色所属部门线；高层三角色与独立职能岗（signer）返回 null（不限线）。 */
export function roleLine(role: RoleCode): 'marketing' | 'sales' | null {
  if (FULL_ACCESS_ROLES.includes(role) || STANDALONE_ROLES.includes(role)) return null;
  return MARKETING_LINE.includes(role) ? 'marketing' : 'sales';
}

/** 按层级由高到低排序（同级取 ROLES 声明序），首元素即主角色；未知角色原样垫底以便暴露问题。 */
export function sortRoles(roles: readonly string[]): string[] {
  const idx = (r: string): number => ROLES.indexOf(r as RoleCode);
  const lvl = (r: string): number => (isKnownRole(r) ? ROLE_LEVEL[r] : Number.MAX_SAFE_INTEGER);
  return [...roles].sort((a, b) => lvl(a) - lvl(b) || idx(a) - idx(b));
}

/** 主角色（层级最高者）；空集返回 null。 */
export function primaryRole(roles: readonly string[]): string | null {
  return sortRoles(roles)[0] ?? null;
}

/**
 * 主角色可兼任的下属角色清单：同部门线（高层不限线）且层级严格更低，按层级由高到低。
 * 未知角色返回空集（无可兼对象）；独立职能岗（signer）既不兼别人、也不被人兼，故两侧都排除。
 */
export function concurrentRoleOptions(primary: string): RoleCode[] {
  if (!isKnownRole(primary)) return [];
  if (STANDALONE_ROLES.includes(primary as RoleCode)) return [];
  const line = roleLine(primary);
  return ROLES.filter((r) => {
    if (STANDALONE_ROLES.includes(r)) return false;
    if (ROLE_LEVEL[r] <= ROLE_LEVEL[primary]) return false;
    return line === null || roleLine(r) === line;
  });
}

// 工作台向上升级（提交上级）的目标角色（M1-01-06 / M1-02-06）。
// 口径（用户 2026-12-12）：一线岗位落给主管、主管落给部门经理待处理；部门经理再往上回落 gm（gm→owner）。
// 同线内取「层级最接近的一档」（运营专员→运营主管，而非跳过主管直达经理）；本线已无更高角色时按
//   ESCALATION_FALLBACK 回落，避免升级链断头。system_admin / owner 为各链顶，不再向上派单。
// 注：「提交系统管理员」属系统运维通道（采集/出站/背调异常），不走本函数，固定 assigned_role=system_admin。
export const ESCALATION_ADMIN_ROLE: RoleCode = 'system_admin';
export const ESCALATION_FALLBACK: RoleCode[] = ['gm', 'owner'];

/**
 * 本人角色集合的上级承接角色（取主角色即最高一级推导，兼任不改变升级目标）。
 * 已在链顶（gm/owner/system_admin）或角色集为空 → null（无可提交对象，前端隐藏按键）。
 */
export function upperRole(roles: readonly string[]): RoleCode | null {
  const mine = [...new Set(roles.filter(isKnownRole))];
  if (mine.length === 0) return null;
  const level = Math.min(...mine.map((r) => ROLE_LEVEL[r]));
  if (level <= ROLE_LEVEL.gm) return null; // gm(1) 与链顶(0) 之上不再派单
  const line = mine.map(roleLine).find((x): x is 'marketing' | 'sales' => x !== null) ?? null;
  const above = ROLES.filter(
    (r) => ROLE_LEVEL[r] < level && !mine.includes(r) && (line === null || roleLine(r) === line),
  ).sort((a, b) => ROLE_LEVEL[b] - ROLE_LEVEL[a]); // 层级最接近的一档优先
  if (above.length > 0) return above[0] ?? null;
  return ESCALATION_FALLBACK.find((r) => !mine.includes(r)) ?? null;
}

export type RoleAssignmentResult =
  | { ok: true; roles: string[]; primary: string; concurrent: string[] }
  | { ok: false; message: string };

/**
 * 校验一组角色授予并规范化：去重 → 按层级排序 → 首元素定为主角色 → 其余逐个验为「下属角色」。
 * 返回中文错误文案，供应用层直接抛 BadRequestException 透出给操作人。
 */
export function normalizeRoleAssignment(input: unknown): RoleAssignmentResult {
  const raw = Array.isArray(input) ? input.map(String) : [];
  if (raw.length === 0) return { ok: false, message: '至少选择一个角色（主角色必填）' };
  const unknown = raw.filter((r) => !isKnownRole(r));
  if (unknown.length) return { ok: false, message: `非法角色：${unknown.join('、')}（系统仅 ${ROLES.length} 角色）` };
  const roles = sortRoles([...new Set(raw)]);
  const primary = roles[0] as RoleCode;
  const concurrent = roles.slice(1) as RoleCode[];
  if (concurrent.length > MAX_CONCURRENT_ROLES) {
    return { ok: false, message: `最多兼任 ${MAX_CONCURRENT_ROLES} 个角色，当前兼任 ${concurrent.length} 个（${concurrent.join('、')}）` };
  }
  const options = concurrentRoleOptions(primary);
  for (const r of concurrent) {
    if (!options.includes(r)) {
      const line = roleLine(primary);
      if (line !== null && roleLine(r) !== null && roleLine(r) !== line) {
        return { ok: false, message: `兼任角色「${r}」与主角色「${primary}」不同部门线（市场线/销售线互不兼任）` };
      }
      return { ok: false, message: `「${r}」不是「${primary}」的下属角色：兼任只能取层级更低、同部门线内的角色（可选：${options.join('、') || '无'}）` };
    }
  }
  return { ok: true, roles, primary, concurrent };
}

import { describe, expect, it } from 'vitest';
import {
  authorize,
  isStrictSuperior,
  scopeFromClass,
  type AuthorizeInput,
  type PermissionGrant,
  type Requester,
  type Scope,
} from './authorize.js';

const mkReq = (over: Partial<Requester> = {}): Requester => ({
  id: 'u1',
  teamId: 't1',
  deptId: 'd1',
  subordinateIds: new Set<string>(['u1', 'u2', 'u3']),
  ...over,
});
const g = (capability: string, effect: 'allow' | 'deny', scope: PermissionGrant['scope']): PermissionGrant => ({
  capability,
  effect,
  scope,
});

// 数据驱动矩阵：≥40 例，覆盖 deny 优先 / scope 取最宽 / 各范围命中与越界 / 通配 / 默认拒绝
const cases: { name: string; input: AuthorizeInput; allow: boolean; scope?: Scope }[] = [
  // --- 默认拒绝 / 无匹配 ---
  { name: '01 空授予默认拒绝', input: { requester: mkReq(), grants: [], capability: 'inquiry:view', row: { ownerId: 'u1' } }, allow: false },
  { name: '02 无该能力授予', input: { requester: mkReq(), grants: [g('customer:view', 'allow', 'self')], capability: 'inquiry:view', row: { ownerId: 'u1' } }, allow: false },
  // --- self ---
  { name: '03 self 本人放行', input: { requester: mkReq(), grants: [g('inquiry:view', 'allow', 'self')], capability: 'inquiry:view', row: { ownerId: 'u1' } }, allow: true, scope: 'self' },
  { name: '04 self 越界拒绝', input: { requester: mkReq(), grants: [g('inquiry:view', 'allow', 'self')], capability: 'inquiry:view', row: { ownerId: 'u9' } }, allow: false },
  { name: '05 self 行无主拒绝', input: { requester: mkReq(), grants: [g('inquiry:view', 'allow', 'self')], capability: 'inquiry:view', row: { ownerId: null } }, allow: false },
  // --- team（subordinateIds）---
  { name: '06 team 下属放行', input: { requester: mkReq(), grants: [g('quotation:approve', 'allow', 'team')], capability: 'quotation:approve', row: { ownerId: 'u2' } }, allow: true, scope: 'team' },
  { name: '07 team 非下属拒绝', input: { requester: mkReq(), grants: [g('quotation:approve', 'allow', 'team')], capability: 'quotation:approve', row: { ownerId: 'u9' } }, allow: false },
  { name: '08 team ownerTeamId 匹配放行', input: { requester: mkReq(), grants: [g('draft:approve', 'allow', 'team')], capability: 'draft:approve', row: { ownerId: 'u7', ownerTeamId: 't1' } }, allow: true, scope: 'team' },
  { name: '09 team ownerTeamId 不匹配拒绝', input: { requester: mkReq(), grants: [g('draft:approve', 'allow', 'team')], capability: 'draft:approve', row: { ownerId: 'u7', ownerTeamId: 't2' } }, allow: false },
  // --- department ---
  { name: '10 dept 同部门放行', input: { requester: mkReq(), grants: [g('dashboard:view', 'allow', 'department')], capability: 'dashboard:view', row: { ownerId: 'u9', ownerDeptId: 'd1' } }, allow: true, scope: 'department' },
  { name: '11 dept 跨部门拒绝', input: { requester: mkReq(), grants: [g('dashboard:view', 'allow', 'department')], capability: 'dashboard:view', row: { ownerId: 'u9', ownerDeptId: 'd2' } }, allow: false },
  { name: '12 dept 缺失部门拒绝', input: { requester: mkReq(), grants: [g('dashboard:view', 'allow', 'department')], capability: 'dashboard:view', row: { ownerId: 'u9' } }, allow: false },
  // --- company ---
  { name: '13 company 任意放行', input: { requester: mkReq(), grants: [g('inquiry:assign', 'allow', 'company')], capability: 'inquiry:assign', row: { ownerId: 'uX', ownerDeptId: 'dZ' } }, allow: true, scope: 'company' },
  { name: '14 company 无主也放行', input: { requester: mkReq(), grants: [g('channel:edit', 'allow', 'company')], capability: 'channel:edit', row: { ownerId: null } }, allow: true, scope: 'company' },
  // --- deny 优先 ---
  { name: '15 deny+allow 同能力拒绝', input: { requester: mkReq(), grants: [g('won:confirm', 'allow', 'company'), g('won:confirm', 'deny', 'self')], capability: 'won:confirm', row: { ownerId: 'u2' } }, allow: false },
  { name: '16 deny 高scope不被allow覆盖', input: { requester: mkReq(), grants: [g('customer:view', 'deny', 'company')], capability: 'customer:view', row: { ownerId: 'u1' } }, allow: false },
  { name: '17 通配 allow 但精确 deny 拒绝', input: { requester: mkReq(), grants: [g('*', 'allow', 'company'), g('audit:view', 'deny', 'company')], capability: 'audit:view', row: { ownerId: 'u1' } }, allow: false },
  { name: '18 sales_rep won:confirm deny 自确认拒绝', input: { requester: mkReq({ id: 'rep' }), grants: [g('won:confirm', 'deny', 'self')], capability: 'won:confirm', row: { ownerId: 'rep' } }, allow: false },
  // --- scope 取最宽 ---
  { name: '19 self+company 取最宽company', input: { requester: mkReq(), grants: [g('inquiry:view', 'allow', 'self'), g('inquiry:view', 'allow', 'company')], capability: 'inquiry:view', row: { ownerId: 'uZ' } }, allow: true, scope: 'company' },
  { name: '20 self+team 取最宽满足项', input: { requester: mkReq(), grants: [g('quotation:approve', 'allow', 'self'), g('quotation:approve', 'allow', 'team')], capability: 'quotation:approve', row: { ownerId: 'u2' } }, allow: true, scope: 'team' },
  { name: '21 多 allow 最宽越界回落次宽', input: { requester: mkReq(), grants: [g('x', 'allow', 'company'), g('x', 'allow', 'self')], capability: 'x', row: { ownerId: 'u1' } }, allow: true, scope: 'company' },
  { name: '22 多 allow 均越界拒绝', input: { requester: mkReq(), grants: [g('x', 'allow', 'self'), g('x', 'allow', 'team')], capability: 'x', row: { ownerId: 'u9' } }, allow: false },
  // --- 通配 ---
  { name: '23 通配 company 命中', input: { requester: mkReq(), grants: [g('*', 'allow', 'company')], capability: 'anything:do', row: { ownerId: 'u9' } }, allow: true, scope: 'company' },
  { name: '24 通配 self 越界', input: { requester: mkReq(), grants: [g('*', 'allow', 'self')], capability: 'anything:do', row: { ownerId: 'u9' } }, allow: false },
  // --- 能力维度更多 ---
  { name: '25 message:send self 放行', input: { requester: mkReq(), grants: [g('message:send', 'allow', 'self')], capability: 'message:send', row: { ownerId: 'u1' } }, allow: true, scope: 'self' },
  { name: '26 message:send self 他人拒绝', input: { requester: mkReq(), grants: [g('message:send', 'allow', 'self')], capability: 'message:send', row: { ownerId: 'u2' } }, allow: false },
  { name: '27 draft:create self 放行', input: { requester: mkReq(), grants: [g('draft:create', 'allow', 'self')], capability: 'draft:create', row: { ownerId: 'u1' } }, allow: true, scope: 'self' },
  { name: '28 knowledge:verify company', input: { requester: mkReq(), grants: [g('knowledge:verify', 'allow', 'company')], capability: 'knowledge:verify', row: { ownerId: 'u9' } }, allow: true, scope: 'company' },
  { name: '29 duty_tag:edit company(admin)', input: { requester: mkReq(), grants: [g('duty_tag:edit', 'allow', 'company')], capability: 'duty_tag:edit', row: { ownerId: 'u9' } }, allow: true, scope: 'company' },
  { name: '30 duty_tag:edit 无授予拒绝', input: { requester: mkReq({ id: 'sales' }), grants: [g('inquiry:view', 'allow', 'self')], capability: 'duty_tag:edit', row: { ownerId: 'u9' } }, allow: false },
  { name: '31 agent_policy:edit company', input: { requester: mkReq(), grants: [g('agent_policy:edit', 'allow', 'company')], capability: 'agent_policy:edit', row: { ownerId: null } }, allow: true, scope: 'company' },
  { name: '32 setting:edit company', input: { requester: mkReq(), grants: [g('setting:edit', 'allow', 'company')], capability: 'setting:edit', row: { ownerId: null } }, allow: true, scope: 'company' },
  { name: '33 review:approve company', input: { requester: mkReq(), grants: [g('review:approve', 'allow', 'company')], capability: 'review:approve', row: { ownerId: 'u5' } }, allow: true, scope: 'company' },
  { name: '34 data:import company', input: { requester: mkReq(), grants: [g('data:import', 'allow', 'company')], capability: 'data:import', row: { ownerId: 'u5' } }, allow: true, scope: 'company' },
  { name: '35 rule:edit company', input: { requester: mkReq(), grants: [g('rule:edit', 'allow', 'company')], capability: 'rule:edit', row: { ownerId: 'u5' } }, allow: true, scope: 'company' },
  { name: '36 background:view self 放行', input: { requester: mkReq(), grants: [g('background:view', 'allow', 'self')], capability: 'background:view', row: { ownerId: 'u1' } }, allow: true, scope: 'self' },
  { name: '37 background:view team 下属', input: { requester: mkReq(), grants: [g('background:view', 'allow', 'team')], capability: 'background:view', row: { ownerId: 'u3' } }, allow: true, scope: 'team' },
  { name: '38 同能力 allow self 但行属 team 越界拒绝', input: { requester: mkReq(), grants: [g('quotation:view', 'allow', 'self')], capability: 'quotation:view', row: { ownerId: 'u2' } }, allow: false },
  { name: '39 dept+team 取最宽 team(dept 不匹配)', input: { requester: mkReq(), grants: [g('y', 'allow', 'department'), g('y', 'allow', 'team')], capability: 'y', row: { ownerId: 'u2' } }, allow: true, scope: 'team' },
  { name: '40 deny 优先于 company allow', input: { requester: mkReq(), grants: [g('z', 'allow', 'company'), g('z', 'deny', 'company')], capability: 'z', row: { ownerId: 'u9' } }, allow: false },
  { name: '41 仅 deny 无 allow 拒绝', input: { requester: mkReq(), grants: [g('q', 'deny', 'self')], capability: 'q', row: { ownerId: 'u1' } }, allow: false },
  { name: '42 通配 allow self 本人行', input: { requester: mkReq(), grants: [g('*', 'allow', 'self')], capability: 'whatever', row: { ownerId: 'u1' } }, allow: true, scope: 'self' },
  { name: '43 company 空 owner 放行', input: { requester: mkReq(), grants: [g('k', 'allow', 'company')], capability: 'k', row: { ownerId: null } }, allow: true, scope: 'company' },
  { name: '44 self 精确 owner 空拒绝', input: { requester: mkReq(), grants: [g('k', 'allow', 'self')], capability: 'k', row: { ownerId: null } }, allow: false },
];

describe('权限判定式 authorize（≥40 例矩阵）', () => {
  for (const c of cases) {
    it(c.name, () => {
      const r = authorize(c.input);
      expect(r.allow).toBe(c.allow);
      if (c.allow && c.scope) expect(r.scope).toBe(c.scope);
    });
  }
});

describe('严格上级判定 isStrictSuperior', () => {
  it('上级对下级成立', () => {
    expect(isStrictSuperior(mkReq({ id: 'sup' }), 'u2')).toBe(true);
  });
  it('自确认被拒', () => {
    expect(isStrictSuperior(mkReq({ id: 'u2' }), 'u2')).toBe(false);
  });
  it('同级/非下属被拒', () => {
    expect(isStrictSuperior(mkReq({ id: 'u1' }), 'u9')).toBe(false);
  });
  it('本人不在闭包内也算越级拒绝', () => {
    const req = mkReq({ id: 'a', subordinateIds: new Set(['a']) });
    expect(isStrictSuperior(req, 'a')).toBe(false);
    expect(isStrictSuperior(req, 'b')).toBe(false);
  });
});

describe('scopeFromClass（person.class → 职级可及范围）', () => {
  it('映射：0/1→company，2→department，3→team，≥4→self', () => {
    expect(scopeFromClass(0)).toBe('company');
    expect(scopeFromClass(1)).toBe('company');
    expect(scopeFromClass(2)).toBe('department');
    expect(scopeFromClass(3)).toBe('team');
    expect(scopeFromClass(4)).toBe('self');
    expect(scopeFromClass(9)).toBe('self');
  });
  it('null/undefined → 不收紧', () => {
    expect(scopeFromClass(null)).toBeUndefined();
    expect(scopeFromClass(undefined)).toBeUndefined();
  });
});

describe('rankScope 收紧（class 决定范围，role 决定能否）', () => {
  it('职级 company 不限制 department 授予：同部门行放行', () => {
    const r = authorize({
      requester: mkReq({ rankScope: 'company' }),
      grants: [g('analytics:view', 'allow', 'department')],
      capability: 'analytics:view',
      row: { ownerId: 'u9', ownerDeptId: 'd1' },
    });
    expect(r.allow).toBe(true);
    expect(r.scope).toBe('department');
  });
  it('职级 self 收紧 company 授予：他部门行被拒', () => {
    const r = authorize({
      requester: mkReq({ rankScope: 'self' }),
      grants: [g('analytics:view', 'allow', 'company')],
      capability: 'analytics:view',
      row: { ownerId: 'u9' },
    });
    expect(r.allow).toBe(false);
  });
  it('职级 self 收紧 company 授予：本人行仍放行（降级为 self）', () => {
    const r = authorize({
      requester: mkReq({ id: 'u1', rankScope: 'self' }),
      grants: [g('analytics:view', 'allow', 'company')],
      capability: 'analytics:view',
      row: { ownerId: 'u1' },
    });
    expect(r.allow).toBe(true);
    expect(r.scope).toBe('self');
  });
  it('职级 team 收紧 company 授予：下属按 team 放行', () => {
    const r = authorize({
      requester: mkReq({ rankScope: 'team' }),
      grants: [g('inquiry:view', 'allow', 'company')],
      capability: 'inquiry:view',
      row: { ownerId: 'u2' },
    });
    expect(r.allow).toBe(true);
    expect(r.scope).toBe('team');
  });
  it('rankScope 缺省 → 不改变原判定（company 授予跨部门仍放行）', () => {
    const r = authorize({
      requester: mkReq(),
      grants: [g('inquiry:view', 'allow', 'company')],
      capability: 'inquiry:view',
      row: { ownerId: 'u9', ownerDeptId: 'dX' },
    });
    expect(r.allow).toBe(true);
    expect(r.scope).toBe('company');
  });
});

import { describe, expect, it } from 'vitest';
import {
  MAX_CONCURRENT_ROLES,
  ROLES,
  ROLE_LEVEL,
  concurrentRoleOptions,
  isKnownRole,
  isSignerOnly,
  normalizeRoleAssignment,
  primaryRole,
  roleLine,
  SIGNER_ONLY_API_PREFIXES,
  signerScopeAllowed,
  sortRoles,
  upperRole,
  type RoleCode,
} from './roles.js';

describe('角色层级与部门线', () => {
  it('严格 10 角色，全部有层级与线归属', () => {
    expect(ROLES).toHaveLength(10);
    for (const r of ROLES) {
      expect(isKnownRole(r)).toBe(true);
      expect(Number.isInteger(ROLE_LEVEL[r as RoleCode])).toBe(true);
    }
    expect(roleLine('marketing_manager')).toBe('marketing');
    expect(roleLine('ops_specialist')).toBe('marketing');
    expect(roleLine('sales_rep')).toBe('sales');
    expect(roleLine('gm')).toBeNull();
    expect(roleLine('system_admin')).toBeNull();
    // 会签人为独立职能岗：不属市场线也不属销售线
    expect(roleLine('signer')).toBeNull();
  });

  it('按层级由高到低排序，同级取声明序；主角色 = 首元素', () => {
    expect(sortRoles(['ops_specialist', 'marketing_manager', 'ops_supervisor'])).toEqual(['marketing_manager', 'ops_supervisor', 'ops_specialist']);
    expect(primaryRole(['sales_rep', 'sales_manager'])).toBe('sales_manager');
    expect(primaryRole([])).toBeNull();
    // 未知角色垫底，不让其冒充主角色
    expect(primaryRole(['ghost_role', 'gm'])).toBe('gm');
  });
});

describe('concurrentRoleOptions 兼任候选', () => {
  it('市场部经理可兼运营主管 + 运营专员（全部层级，不限直接下级）', () => {
    expect(concurrentRoleOptions('marketing_manager')).toEqual(['ops_supervisor', 'ops_specialist']);
  });

  it('销售部经理可兼销售主管 + 销售业务；销售主管只可兼销售业务', () => {
    expect(concurrentRoleOptions('sales_manager')).toEqual(['sales_supervisor', 'sales_rep']);
    expect(concurrentRoleOptions('sales_supervisor')).toEqual(['sales_rep']);
  });

  it('跨部门线不可兼任（市场部经理选不到销售系角色，反之亦然）', () => {
    expect(concurrentRoleOptions('marketing_manager')).not.toContain('sales_rep');
    expect(concurrentRoleOptions('sales_manager')).not.toContain('ops_supervisor');
  });

  it('一线岗无下属角色可兼', () => {
    expect(concurrentRoleOptions('ops_supervisor')).toEqual(['ops_specialist']);
    expect(concurrentRoleOptions('ops_specialist')).toEqual([]);
    expect(concurrentRoleOptions('sales_rep')).toEqual([]);
  });

  it('高层三角色不限线，但只向下：system_admin/owner 永不作为他人兼任候选', () => {
    expect(concurrentRoleOptions('gm')).toEqual(['marketing_manager', 'sales_manager', 'ops_supervisor', 'sales_supervisor', 'sales_rep', 'ops_specialist']);
    for (const r of ROLES) expect(concurrentRoleOptions(r)).not.toContain('system_admin');
    for (const r of ROLES) expect(concurrentRoleOptions(r)).not.toContain('owner');
    // 老板向下可兼到总经理（链顶只向下，不往同级/上级伸手）
    expect(concurrentRoleOptions('owner')).toContain('gm');
    expect(concurrentRoleOptions('system_admin')).toContain('marketing_manager');
    expect(concurrentRoleOptions('ghost')).toEqual([]);
  });

  it('会签人为独立职能岗：既不被人兼、也不兼别人', () => {
    for (const r of ROLES) expect(concurrentRoleOptions(r)).not.toContain('signer');
    expect(concurrentRoleOptions('signer')).toEqual([]);
    // 作为主角色单独授予合法（一人一角色）
    expect(normalizeRoleAssignment(['signer'])).toMatchObject({ ok: true, primary: 'signer', concurrent: [] });
    // 不可与业务线角色同持（兼任只能取部门线内下属角色）
    expect(normalizeRoleAssignment(['sales_rep', 'signer']).ok).toBe(false);
  });
});

describe('normalizeRoleAssignment 授予校验', () => {
  it('合法：主角色 + 2 个下属角色，规范化为层级序', () => {
    const r = normalizeRoleAssignment(['ops_specialist', 'marketing_manager', 'ops_supervisor']);
    expect(r).toMatchObject({ ok: true, primary: 'marketing_manager', concurrent: ['ops_supervisor', 'ops_specialist'] });
    if (r.ok) expect(r.roles).toEqual(['marketing_manager', 'ops_supervisor', 'ops_specialist']);
  });

  it('单角色即主角色，兼任为空', () => {
    const r = normalizeRoleAssignment(['sales_rep']);
    expect(r).toMatchObject({ ok: true, primary: 'sales_rep', concurrent: [] });
  });

  it('去重后不计入兼任上限', () => {
    const r = normalizeRoleAssignment(['gm', 'gm']);
    expect(r).toMatchObject({ ok: true, primary: 'gm', concurrent: [] });
  });

  it('兼任超过上限 → 拒绝', () => {
    const r = normalizeRoleAssignment(['gm', 'marketing_manager', 'sales_manager', 'ops_supervisor']);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(`最多兼任 ${MAX_CONCURRENT_ROLES} 个角色`);
  });

  it('同级/越级不可兼任（owner 与 system_admin 各为链顶，互不为下属）', () => {
    const same = normalizeRoleAssignment(['system_admin', 'owner']);
    expect(same.ok).toBe(false);
    if (!same.ok) expect(same.message).toContain('不是');
  });

  it('跨部门线 → 拒绝并说明互不兼任', () => {
    const cross = normalizeRoleAssignment(['marketing_manager', 'sales_rep']);
    expect(cross.ok).toBe(false);
    if (!cross.ok) expect(cross.message).toContain('不同部门线');
  });

  it('非法角色 / 空集 → 拒绝', () => {
    expect(normalizeRoleAssignment(['superadmin']).ok).toBe(false);
    expect(normalizeRoleAssignment([]).ok).toBe(false);
    expect(normalizeRoleAssignment(undefined).ok).toBe(false);
    expect(normalizeRoleAssignment('gm').ok).toBe(false);
  });
});

describe('upperRole 提交上级的承接角色', () => {
  it('市场线逐级：专员→主管→经理→gm', () => {
    expect(upperRole(['ops_specialist'])).toBe('ops_supervisor');
    expect(upperRole(['ops_supervisor'])).toBe('marketing_manager');
    expect(upperRole(['marketing_manager'])).toBe('gm');
    expect(upperRole(['ops_supervisor', 'ops_specialist'])).toBe('marketing_manager');
  });

  it('销售线逐级：业务→主管→经理→gm', () => {
    expect(upperRole(['sales_rep'])).toBe('sales_supervisor');
    expect(upperRole(['sales_supervisor'])).toBe('sales_manager');
    expect(upperRole(['sales_manager'])).toBe('gm');
  });

  it('不跳级：专员兼主管时仍先落主管（层级最接近的一档）', () => {
    expect(upperRole(['ops_specialist', 'ops_supervisor'])).toBe('marketing_manager');
    expect(upperRole(['ops_specialist'])).toBe('ops_supervisor');
  });

  it('不跨线：市场线永不落到销售侧角色，反之亦然', () => {
    for (const r of ['ops_specialist', 'ops_supervisor', 'marketing_manager'] as const) {
      expect(['sales_rep', 'sales_supervisor', 'sales_manager']).not.toContain(upperRole([r]));
    }
    for (const r of ['sales_rep', 'sales_supervisor', 'sales_manager'] as const) {
      expect(['ops_specialist', 'ops_supervisor', 'marketing_manager']).not.toContain(upperRole([r]));
    }
  });

  it('链顶不再派单（gm/owner/system_admin 无上级）', () => {
    expect(upperRole(['gm'])).toBeNull();
    expect(upperRole(['owner'])).toBeNull();
    expect(upperRole(['system_admin'])).toBeNull();
    expect(upperRole([])).toBeNull();
    expect(upperRole(['ghost_role'])).toBeNull();
  });

  it('多角色取最高一级推导（兼任不改变升级目标）', () => {
    expect(upperRole(['marketing_manager', 'ops_specialist'])).toBe('gm');
    expect(upperRole(['sales_manager', 'sales_rep'])).toBe('gm');
  });
});

describe('纯会签人最小访问面（M1-04）', () => {
  it('只有 signer 为纯会签人；叠加其他角色即不限', () => {
    expect(isSignerOnly(['signer'])).toBe(true);
    expect(isSignerOnly(['ops_specialist', 'signer'])).toBe(false);
    expect(isSignerOnly(['signer', 'sales_rep'])).toBe(false);
    expect(isSignerOnly(['sales_rep'])).toBe(false);
    expect(isSignerOnly([])).toBe(false); // 空角色集不属本口径（交由能力判定拒绝）
  });

  it('最小面只放行 countersign 前缀', () => {
    expect(SIGNER_ONLY_API_PREFIXES).toEqual(['countersign']);
    expect(signerScopeAllowed('/api/countersign/my?status=pending')).toBe(true);
    expect(signerScopeAllowed('/api/countersign/decide')).toBe(true);
    expect(signerScopeAllowed('/countersign/my')).toBe(true);
  });

  it('其他业务端点前缀一律不在面内', () => {
    for (const p of [
      '/api/quotation',
      '/api/won/pi-form/submit',
      '/api/knowledge/entries',
      '/api/toolbox/container',
      '/api/workbench/today',
      '/api/system/signers',
      '/api/approval',
      '/api/identity/users',
      '/api/analytics/funnel',
      '/',
      '',
    ]) {
      expect(signerScopeAllowed(p)).toBe(false);
    }
  });

  it('只比首段路径，不当子串匹配', () => {
    expect(signerScopeAllowed('/api/countersignx/my')).toBe(false);
    expect(signerScopeAllowed('/api/x/countersign')).toBe(false);
    expect(signerScopeAllowed('/api//countersign/decide')).toBe(true);
  });
});

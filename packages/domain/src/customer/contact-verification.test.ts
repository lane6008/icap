import { describe, expect, it } from 'vitest';
import {
  buildInitialVerifyState,
  evaluateChannelContactVerify,
  mergeVerifyEntry,
  normalizeContactFieldKey,
  normalizeVerifyEntry,
  normalizeVerifyState,
} from './contact-verification.js';

const T0 = '2026-12-25T00:00:00.000Z';
const T1 = '2026-12-25T01:00:00.000Z';

describe('联系方式验证状态四态与归一', () => {
  it('四态字段归一与旧字符串映射：granted 绝不折算成已验证', () => {
    expect(normalizeContactFieldKey('whatsapp')).toBe('wa');
    expect(normalizeContactFieldKey('email')).toBe('email');
    expect(normalizeContactFieldKey('bogus')).toBeNull();

    expect(normalizeVerifyEntry('granted').status).toBe('unverified');
    expect(normalizeVerifyEntry('pending').status).toBe('unverified');
    expect(normalizeVerifyEntry('unverified').status).toBe('unverified');
    const legacyOk = normalizeVerifyEntry('verified');
    expect(legacyOk.status).toBe('valid');
    expect(legacyOk.method).toBe('legacy_import');
    expect(legacyOk.verifiedAt).toBeNull();

    const oldObj = normalizeVerifyEntry({ status: 'unverified', source: 'email', time: T0 });
    expect(oldObj).toMatchObject({ status: 'unverified', method: 'intake', verifiedAt: null, source: 'email', time: T0 });
  });

  it('入库初始态只写未验证（有值的 email/phone 都写），不写任何已验证', () => {
    const s = buildInitialVerifyState({ email: 'a@b.com', phone: '+123' }, 'email', T0);
    expect(Object.keys(s).sort()).toEqual(['email', 'phone']);
    expect(s.email?.status).toBe('unverified');
    expect(s.phone?.status).toBe('unverified');
    expect(s.email?.verifiedAt).toBeNull();
  });

  it('单字段更新保留其他字段验证结论；unverified 清空 verifiedAt', () => {
    const init = buildInitialVerifyState({ email: 'a@b.com', phone: '+123' }, 'email', T0);
    const afterValid = mergeVerifyEntry(init, 'email', { status: 'valid', method: 'reply', source: 'email', note: '客户回复' }, T1);
    expect(afterValid.email).toMatchObject({ status: 'valid', method: 'reply', verifiedAt: T1 });
    expect(afterValid.phone?.status).toBe('unverified');

    const afterInvalid = mergeVerifyEntry(afterValid, 'phone', { status: 'invalid', method: 'bounce', source: 'whatsapp', note: '空号' }, T1);
    expect(afterInvalid.email?.status).toBe('valid');
    expect(afterInvalid.phone?.status).toBe('invalid');

    const backUnverified = mergeVerifyEntry(afterInvalid, 'phone', { status: 'unverified', method: 'manual' }, T1);
    expect(backUnverified.phone?.verifiedAt).toBeNull();
    expect(backUnverified.email?.status).toBe('valid');
  });

  it('旧 whatsapp 键并入 wa；整份归一幂等', () => {
    const raw = { whatsapp: 'verified', phone: 'granted' };
    const once = normalizeVerifyState(raw, T0);
    expect(once.wa?.status).toBe('valid');
    expect(once.phone?.status).toBe('unverified');
    expect(normalizeVerifyState(once, T1)).toEqual(once);
  });
});

describe('发送前联系方式验证门', () => {
  const baseContact = { email: 'a@b.com', phone: '+123', whatsapp: '+123w' };

  it('未验证不拦截首响/发送（只给提示）', () => {
    const init = buildInitialVerifyState({ email: 'a@b.com' }, 'email', T0);
    const r = evaluateChannelContactVerify('email', [{ ...baseContact, verify_state: init }]);
    expect(r.block).toBe(false);
    expect(r.status).toBe('unverified');
    expect(r.hint).toContain('未验证不拦截');
  });

  it('仅全部候选联系方式失效（invalid）才硬拦；部分失效但另有有效联系方式时不硬拦', () => {
    const vsBad = mergeVerifyEntry({}, 'email', { status: 'invalid', method: 'bounce' }, T1);
    expect(evaluateChannelContactVerify('email', [{ ...baseContact, verify_state: vsBad }]).block).toBe(true);

    const c1 = { ...baseContact, verify_state: vsBad };
    const c2 = {
      ...baseContact,
      email: 'other@b.com',
      verify_state: mergeVerifyEntry({}, 'email', { status: 'reachable', method: 'delivery' }, T1),
    };
    const r = evaluateChannelContactVerify('email', [c1, c2]);
    expect(r.block).toBe(false);
    expect(r.status).toBe('reachable');
    expect(r.hint).toBeNull();
  });

  it('平台站内信（非直邮/直聊通道）不触发联系方式验证提示或拦截', () => {
    const r = evaluateChannelContactVerify('alibaba', [{ ...baseContact, verify_state: {} }]);
    expect(r).toEqual({ fieldKey: null, status: null, statusLabel: null, block: false, hint: null });
  });
});

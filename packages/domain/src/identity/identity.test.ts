// WP-09 identity 主数据纯逻辑单测（受托确认、在线判定、导入查重）。
import { describe, expect, it } from 'vitest';
import { isDelegatedConfirmerValid } from './duty.js';
import { isOnline, presenceMap, isValidHeartbeatTtlMinutes, heartbeatTtlMinutesFromSeconds, heartbeatTtlSecondsFromMinutes, HEARTBEAT_TTL_MS } from './presence.js';
import { isValidSessionIdleMinutes, normalizeSessionIdleMinutes, sessionIdleMs, SESSION_IDLE_DEFAULT_MINUTES } from './session-timeout.js';
import { buildImportReport, classifyImportRow, normalizeCustomerRow } from './import.js';

describe('受托确认人', () => {
  it('owner 且非本人且已登记才有效', () => {
    expect(isDelegatedConfirmerValid({ role: 'owner', selfPersonId: 5, delegatedConfirmerId: 6 }).ok).toBe(true);
    expect(isDelegatedConfirmerValid({ role: 'owner', selfPersonId: 5, delegatedConfirmerId: null }).ok).toBe(false);
    expect(isDelegatedConfirmerValid({ role: 'owner', selfPersonId: 5, delegatedConfirmerId: 5 }).ok).toBe(false);
    expect(isDelegatedConfirmerValid({ role: 'sales_rep', selfPersonId: 5, delegatedConfirmerId: 6 }).ok).toBe(false);
  });
});

describe('在线状态（会话心跳，自然秒；缺省窗口 5 分钟）', () => {
  const now = new Date('2026-06-01T10:00:00Z');
  it('最近心跳 ≤TTL 在线；超时/撤销离线', () => {
    expect(HEARTBEAT_TTL_MS).toBe(300_000);
    expect(isOnline({ lastActiveAt: new Date(now.getTime() - 30_000), now })).toBe(true);
    expect(isOnline({ lastActiveAt: new Date(now.getTime() - 200_000), now })).toBe(true);
    expect(isOnline({ lastActiveAt: new Date(now.getTime() - 301_000), now })).toBe(false);
    expect(isOnline({ lastActiveAt: new Date(now.getTime() - 10_000), revokedAt: new Date(now.getTime() - 5_000), now })).toBe(false);
  });
  it('在线窗口分钟口径：1~60 整数分钟，缺省 5 分钟，秒值回显归一整分钟', () => {
    expect(isValidHeartbeatTtlMinutes(1)).toBe(true);
    expect(isValidHeartbeatTtlMinutes(60)).toBe(true);
    expect(isValidHeartbeatTtlMinutes(0)).toBe(false);
    expect(isValidHeartbeatTtlMinutes(61)).toBe(false);
    expect(isValidHeartbeatTtlMinutes(1.5)).toBe(false);
    expect(heartbeatTtlSecondsFromMinutes(5)).toBe(300);
    expect(heartbeatTtlMinutesFromSeconds(90)).toBe(2);
    expect(heartbeatTtlMinutesFromSeconds(300)).toBe(5);
    expect(heartbeatTtlMinutesFromSeconds(20)).toBe(5);
  });
  it('会话空闲超时（退回登录页）：10~60 整数分钟，默认 15 分钟', () => {
    expect(SESSION_IDLE_DEFAULT_MINUTES).toBe(15);
    expect(isValidSessionIdleMinutes(10)).toBe(true);
    expect(isValidSessionIdleMinutes(60)).toBe(true);
    expect(isValidSessionIdleMinutes(9)).toBe(false);
    expect(isValidSessionIdleMinutes(61)).toBe(false);
    expect(isValidSessionIdleMinutes(15.5)).toBe(false);
    expect(normalizeSessionIdleMinutes(undefined)).toBe(15);
    expect(normalizeSessionIdleMinutes(30)).toBe(30);
    expect(normalizeSessionIdleMinutes('abc')).toBe(15);
    expect(sessionIdleMs(15)).toBe(900_000);
  });
  it('presenceMap 取每人最近有效会话', () => {
    const m = presenceMap(
      [
        { userId: 1, lastActiveAt: new Date(now.getTime() - 10_000) },
        { userId: 1, lastActiveAt: new Date(now.getTime() - 900_000) },
        { userId: 2, lastActiveAt: new Date(now.getTime() - 900_000) },
      ],
      now,
    );
    expect(m.get(1)).toBe(true);
    expect(m.get(2)).toBe(false);
  });
});

describe('客户导入归一 + 查重 + 报告', () => {
  it('normalizeCustomerRow 生成 dedup_key（email 优先）', () => {
    const n = normalizeCustomerRow({ companyName: 'Acme Inc', email: ' Bob@Acme.com ' });
    expect(n.email).toBe('bob@acme.com');
    expect(n.dedupKey).toBe('email:bob@acme.com');
  });
  it('身份全缺 → invalid', () => {
    const r = classifyImportRow(0, { country: 'US' }, new Set(), new Set());
    expect(r.decision).toBe('invalid');
  });
  it('命中已有键 → duplicate；批内重复 → duplicate', () => {
    const seen = new Set<string>(['co:acme']);
    const r = classifyImportRow(0, { companyName: 'ACME' }, new Set(), seen);
    expect(r.decision).toBe('duplicate');
  });
  it('正常新增 + 报告入库率', () => {
    const rows = [
      classifyImportRow(0, { companyName: 'Alpha', email: 'a@alpha.com' }, new Set(), new Set()),
      classifyImportRow(1, { companyName: 'Beta', phone: '123' }, new Set(), new Set()),
      classifyImportRow(2, {}, new Set(), new Set()),
    ];
    const rep = buildImportReport(rows);
    expect(rep.created).toBe(2);
    expect(rep.invalid).toBe(1);
    expect(rep.ingestRate).toBeCloseTo(2 / 3, 3);
  });
});

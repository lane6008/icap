// 外贸工具箱纯函数单测（WP-18 / M1-04-01…05）。
// 关键门禁：倒计时与 libs/sla 一致（跨周末/节假日）；缺参数/快照 → pending_param/pending_pricing 而非数字；
//   赢单 Checklist = 权威 chk_won_gate（同函数恒一致）。
import { describe, expect, it } from 'vitest';
import {
  CONTAINER_TYPES,
  WON_GATE_ITEMS,
  diffQuotations,
  estimateContainer,
  estimateLeadTime,
  evaluateWonGate,
  firstResponseCountdown,
  type QuotationVersionView,
} from './toolbox.js';
import { addWorkHours, diffWorkHours, type Calendar } from '../sla/index.js';

const SH = 'Asia/Shanghai';
const fbSh: Calendar = { days: [], defaultTz: SH }; // 回落：周一至周五 09:00–18:00
const iso = (s: string): Date => new Date(s);

describe('M1-04-01 首响 SLA 倒计时', () => {
  it('缺锚点 → pending_param（不臆造 dueAt）', () => {
    const r = firstResponseCountdown({ level: 'A', anchor: null, now: iso('2026-01-05T10:00:00+08:00'), calendar: fbSh });
    expect(r.status).toBe('pending_param');
    if (r.status === 'pending_param') expect(r.missing).toContain('anchor');
  });

  it('A 级 4 工作小时，跨周末与 libs/sla 一致', () => {
    const anchor = iso('2026-01-09T17:00:00+08:00'); // 周五 17:00
    const now = iso('2026-01-09T17:00:00+08:00');
    const r = firstResponseCountdown({ level: 'A', anchor, now, calendar: fbSh });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.slaWorkHours).toBe(4);
    // dueAt 必须与直接 addWorkHours 一致（周五 17:00 +4 工作小时 → 下周一 12:00）
    const due = addWorkHours(fbSh, anchor, 4);
    expect(r.data.dueAt).toBe(due.toISOString());
    expect(r.data.remainingWorkHours).toBeCloseTo(4, 4);
    expect(r.data.alert).toBe('yellow'); // warning=4
  });

  it('已超时 → breached（now 晚于 due）', () => {
    const anchor = iso('2026-01-05T09:00:00+08:00'); // 周一 09:00，A 级 due 13:00
    const now = iso('2026-01-05T15:00:00+08:00'); // 已过 due
    const r = firstResponseCountdown({ level: 'A', anchor, now, calendar: fbSh });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.breached).toBe(true);
    expect(r.data.remainingWorkHours).toBeLessThanOrEqual(0);
    expect(r.data.alert).toBe('breached');
  });

  it('红线挂起区间扣除后顺延（remaining 与 diffWorkHours 同口径）', () => {
    const anchor = iso('2026-01-05T09:00:00+08:00');
    const now = iso('2026-01-05T11:00:00+08:00');
    const paused = [{ startMs: iso('2026-01-05T09:00:00+08:00').getTime(), endMs: iso('2026-01-05T10:00:00+08:00').getTime() }];
    const r = firstResponseCountdown({ level: 'B', anchor, now, calendar: fbSh, paused });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    const due = addWorkHours(fbSh, anchor, 24, paused);
    expect(diffWorkHours(fbSh, now, due, paused)).toBeCloseTo(r.data.remainingWorkHours, 4);
  });
});

describe('M1-04-02 赢单凭证 Checklist = 权威 chk_won_gate', () => {
  it('全凭证完成 → passed，items 与清单项数一致', () => {
    const ev = Object.fromEntries(WON_GATE_ITEMS.map((i) => [i.key, true]));
    const r = evaluateWonGate(ev);
    expect(r.passed).toBe(true);
    expect(r.missing).toHaveLength(0);
    expect(r.items).toHaveLength(WON_GATE_ITEMS.length);
  });

  it('缺任一项 → 不通过且列出缺失（Checklist 与判定同源恒一致）', () => {
    const r = evaluateWonGate({ contractArchived: true, depositReceived: true });
    expect(r.passed).toBe(false);
    expect(r.missing).toContain('paymentTermsConfirmed');
    expect(r.items.find((i) => i.key === 'contractArchived')?.done).toBe(true);
    expect(r.items.find((i) => i.key === 'depositReceived')?.done).toBe(true);
    expect(r.items.filter((i) => !i.done).map((i) => i.key).sort()).toEqual(r.missing.slice().sort());
  });
});

describe('M1-04-03 报价版本 Diff', () => {
  const base: QuotationVersionView = { version: 1, currency: 'USD', unitPrice: 10, quantity: 100, totalPrice: 1000, incoterm: 'FOB', paymentTerms: '30% T/T', validityDays: 30, pendingPricing: false };
  it('逐字段变更，价格方向 up', () => {
    const next: QuotationVersionView = { ...base, version: 2, totalPrice: 1200, incoterm: 'CIF' };
    const r = diffQuotations(base, next);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.priceDirection).toBe('up');
    expect(r.data.changes.map((c) => c.field)).toEqual(expect.arrayContaining(['总价', '贸易术语']));
  });

  it('待核价版本 → 不臆造价格方向（unknown + note）', () => {
    const next: QuotationVersionView = { ...base, version: 2, unitPrice: null, totalPrice: null, pendingPricing: true };
    const r = diffQuotations(base, next);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.priceDirection).toBe('unknown');
    expect(r.data.note).toContain('待核价');
  });
});

describe('M1-04-04 交期试算', () => {
  it('缺生产/运输周期 → pending_param（不出日期）', () => {
    const r = estimateLeadTime({ orderDate: iso('2026-01-05T00:00:00+08:00'), productionDays: null, transitDays: null });
    expect(r.status).toBe('pending_param');
    if (r.status === 'pending_param') expect(r.missing.sort()).toEqual(['productionDays', 'transitDays']);
  });

  it('参数齐备 → 发货/ETA 自然日累加一致', () => {
    const r = estimateLeadTime({ orderDate: iso('2026-01-05T00:00:00+08:00'), productionDays: 10, transitDays: 20 });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.totalCalendarDays).toBe(30);
    expect(new Date(r.data.etaDate).getTime() - new Date(r.data.orderDate).getTime()).toBe(30 * 86400000);
  });
});

describe('M1-04-05 CBM 与柜型估算', () => {
  it('缺体积/毛重 → pending_param（不出柜数）', () => {
    const r = estimateContainer({ lengthCm: 60, widthCm: 50, heightCm: null, quantity: 100, grossKg: null });
    expect(r.status).toBe('pending_param');
    if (r.status === 'pending_param') expect(r.missing.sort()).toEqual(['grossKg', 'heightCm']);
  });

  it('齐备 → 体积/载重双约束取最严，柜型推荐最少柜', () => {
    const r = estimateContainer({ lengthCm: 60, widthCm: 50, heightCm: 40, quantity: 500, grossKg: 25 });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    // 单箱 0.12 m³ ×500 = 60 m³；毛重 25×500=12500kg
    expect(r.data.totalCbm).toBeCloseTo(60, 4);
    expect(r.data.totalGrossKg).toBe(12500);
    for (const o of r.data.options) {
      const t = CONTAINER_TYPES.find((c) => c.code === o.code)!;
      expect(o.count).toBeGreaterThanOrEqual(Math.ceil(60 / t.cbm));
      expect(o.count).toBeGreaterThanOrEqual(Math.ceil(12500 / t.maxKg));
    }
    expect(['20GP', '40GP', '40HQ']).toContain(r.data.recommended.code);
  });
});

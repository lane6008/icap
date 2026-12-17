// 每周工作日规则（M6 工作日历）：未单独维护的日期按本规则判定工作日 / 休息日与工作时段。
// 优先级：逐日维护的具体日期（节假日 / 调休 / 单日时段）＞ 本规则 ＞ 内置回落（周一至周五 09:00–18:00）。
// 计时口径与 libs/sla 同源：工作日按 workStart–workEnd 计工时，其余时间不计入 SLA。

/** 星期序号：0=周日 … 6=周六（与 Date#getDay 一致）。 */
export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface WeekRule {
  /** 每周固定工作日（升序、去重）；其余为休息日。 */
  workdays: WeekdayIndex[];
  /** 工作开始 HH:mm。 */
  workStart: string;
  /** 工作结束 HH:mm（须晚于开始）。 */
  workEnd: string;
  /** 计时时区（IANA）。 */
  tz: string;
}

export const WEEKDAY_LABELS: Record<WeekdayIndex, string> = {
  0: '周日',
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
};

export const DEFAULT_WEEK_RULE: WeekRule = {
  workdays: [1, 2, 3, 4, 5],
  workStart: '09:00',
  workEnd: '18:00',
  tz: 'Asia/Shanghai',
};

const HHMM_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export function isWeekdayIndex(v: unknown): v is WeekdayIndex {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 6;
}

function toWeekdayIndex(v: unknown): WeekdayIndex | null {
  if (typeof v === 'number') return isWeekdayIndex(v) ? v : null;
  if (typeof v === 'string' && /^\d$/.test(v.trim())) {
    const n = Number(v.trim());
    return isWeekdayIndex(n) ? n : null;
  }
  return null;
}

/** 归一工作日集合：元素须为 0–6（数字或单字符数字串），去重并升序；非法整体返回 null。 */
function normalizeWorkdays(raw: unknown): WeekdayIndex[] | null {
  if (!Array.isArray(raw)) return null;
  const set = new Set<WeekdayIndex>();
  for (const x of raw) {
    const i = toWeekdayIndex(x);
    if (i === null) return null;
    set.add(i);
  }
  return [...set].sort((a, b) => a - b);
}

function minutesOf(hhmm: string): number {
  const m = HHMM_RE.exec(hhmm);
  if (!m) return -1;
  return Number(m[1]) * 60 + Number(m[2]);
}

function isValidTz(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.trim() === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export interface WeekRuleInput {
  workdays?: unknown;
  workStart?: unknown;
  workEnd?: unknown;
  tz?: unknown;
}

/** 校验并归一每周规则（写接口用）：任何一项非法都给出中文原因，不做静默回落。 */
export function validateWeekRule(input: WeekRuleInput): { ok: true; rule: WeekRule } | { ok: false; error: string } {
  const workdays = normalizeWorkdays(input.workdays);
  if (!workdays) return { ok: false, error: '工作日须为星期序号（0=周日 … 6=周六）' };
  if (workdays.length === 0) return { ok: false, error: '至少保留一个工作日，否则所有计时都会停摆' };
  const workStart = typeof input.workStart === 'string' ? input.workStart.trim() : '';
  const workEnd = typeof input.workEnd === 'string' ? input.workEnd.trim() : '';
  if (!HHMM_RE.test(workStart)) return { ok: false, error: '工作开始时间须为 HH:mm（如 09:00）' };
  if (!HHMM_RE.test(workEnd)) return { ok: false, error: '工作结束时间须为 HH:mm（如 18:00）' };
  if (minutesOf(workEnd) <= minutesOf(workStart)) return { ok: false, error: '工作结束时间须晚于开始时间' };
  const tzRaw = input.tz === undefined || input.tz === null || input.tz === '' ? DEFAULT_WEEK_RULE.tz : input.tz;
  if (!isValidTz(tzRaw)) return { ok: false, error: '时区须为合法 IANA 时区（如 Asia/Shanghai）' };
  return { ok: true, rule: { workdays, workStart, workEnd, tz: (tzRaw as string).trim() } };
}

/** 读时归一：缺项或非法一律回落默认规则（读路径不抛错，保证计时恒可用）。 */
export function normalizeWeekRule(raw: unknown): WeekRule {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return DEFAULT_WEEK_RULE;
  const parsed = validateWeekRule(raw as WeekRuleInput);
  return parsed.ok ? parsed.rule : DEFAULT_WEEK_RULE;
}

/** 每周规则的中文摘要（页面回显 / 留痕用）。 */
export function weekRuleText(rule: WeekRule): string {
  const days = rule.workdays.map((d) => WEEKDAY_LABELS[d]).join('、');
  return `每周工作日：${days}；工作时段 ${rule.workStart}–${rule.workEnd}（${rule.tz}）`;
}

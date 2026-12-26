// 工作日历服务（WP-03 / M6-06）：把 libs/sla 接到 work_calendar 数据侧。
// - load：读取维护日历条目 → CalendarDay[]（供 libs/sla 纯函数）。
// - calendar：load + 每周工作日规则（icap_setting），供全系统计时统一取用。
// - computeDeadline：SLA 截止 = addWorkHours(锚点, 工作小时)；跨越"未维护年份"→ 触发告警（该年份按每周工作日规则计时，不入库）。
// - 维护：upsert/remove（calendar:edit）；每周规则 saveWeekRule（保存即生效）。
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  addWorkHours,
  countWorkDays,
  diffWorkHours,
  isWorkTime,
  nextWorkInstant,
  normalizeWeekRule,
  validateWeekRule,
  weekRuleText,
  type Calendar,
  type CalendarDay,
  type Interval,
  type WeekRule,
  type WeekRuleInput,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const DEFAULT_TZ = process.env.ICAP_TZ ?? 'Asia/Shanghai';
/** 每周工作日规则设置键（未单独维护的日期按此计时）。 */
const WEEK_RULE_KEY = 'calendar.week_rule';
/** 日类型值域（与 work_calendar 的 chk_day_type 同源）：只有 work / makeup 计入 SLA 工时。 */
const DAY_TYPES = new Set(['work', 'rest', 'holiday', 'makeup']);
const RE_HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

@Injectable()
export class CalendarService {
  private readonly logger = new Logger('sla.calendar');

  /** 加载维护日历（可按团队范围；all 团队条目始终纳入）。 */
  async load(teamScope = 'all'): Promise<CalendarDay[]> {
    const { rows } = await appPool.query(
      `SELECT day::text AS date, day_type, tz, team_scope, work_start, work_end, note
         FROM work_calendar
        WHERE deleted_at IS NULL AND (team_scope = 'all' OR $1 = 'all' OR team_scope = $1)
        ORDER BY day`,
      [teamScope],
    );
    return rows.map((r) => ({
      date: r.date as string,
      dayType: r.day_type as CalendarDay['dayType'],
      tz: r.tz as string,
      teamScope: r.team_scope as string,
      workStart: (r.work_start as string | null) ?? undefined,
      workEnd: (r.work_end as string | null) ?? undefined,
      note: (r.note as string | null) ?? undefined,
    }));
  }

  /** 已维护年份集合。 */
  async maintainedYears(teamScope = 'all'): Promise<Set<number>> {
    const { rows } = await appPool.query(
      `SELECT DISTINCT EXTRACT(YEAR FROM day)::int AS y
         FROM work_calendar
        WHERE deleted_at IS NULL AND (team_scope = 'all' OR $1 = 'all' OR team_scope = $1)`,
      [teamScope],
    );
    return new Set(rows.map((r) => Number(r.y)));
  }

  /** 纯逻辑：跨越但未维护的年份（触发回落告警）。 */
  static detectUnmaintained(traversedYears: Set<number>, maintained: Set<number>): number[] {
    return [...traversedYears].filter((y) => !maintained.has(y)).sort();
  }

  /** 纯逻辑：IANA 时区名校验（与 Intl 同源，不引入 dayjs / moment-timezone）；非法名会使墙钟解析错位。 */
  static isValidTz(tz: string): boolean {
    if (!/^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/.test(tz)) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }

  /** 枚举 [from,to] 之间涉及的本地年份（按 tz）。 */
  private yearsBetween(from: Date, to: Date, tz: string): Set<number> {
    const set = new Set<number>();
    const y0 = this.localYear(from, tz);
    const y1 = this.localYear(to, tz);
    for (let y = y0; y <= y1; y++) set.add(y);
    return set;
  }
  private localYear(d: Date, tz: string): number {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric' }).formatToParts(d);
    return Number(p.find((x) => x.type === 'year')?.value);
  }

  /** 当前生效的每周工作日规则（读时归一回落默认，不缓存：改完下一次查询即生效）。 */
  async weekRule(): Promise<WeekRule> {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, WEEK_RULE_KEY]);
    return normalizeWeekRule(rows[0]?.value);
  }

  /** 页面回显：字段名与前端表单同名（workdays 以字符串数组下发，匹配下拉候选）。 */
  async weekRuleView(): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(`SELECT value, updated_at FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, WEEK_RULE_KEY]);
    const stored = rows[0]?.value as WeekRuleInput | undefined;
    const rule = normalizeWeekRule(stored);
    const configured = stored != null && validateWeekRule(stored).ok;
    return {
      workdays: rule.workdays.map(String),
      workStart: rule.workStart,
      workEnd: rule.workEnd,
      tz: rule.tz,
      rule_text: weekRuleText(rule),
      source_text: configured ? '已配置' : '系统默认',
      updated_at: rows[0]?.updated_at ? new Date(rows[0].updated_at as string).toISOString() : null,
    };
  }

  /** 保存每周工作日规则（保存即生效）：非法入参 400 且不落库。 */
  async saveWeekRule(body: WeekRuleInput | null | undefined, actor: { userId: number }): Promise<Record<string, unknown>> {
    const parsed = validateWeekRule(body ?? {});
    if (!parsed.ok) throw new BadRequestException({ code: 'WEEK_RULE_INVALID', message: parsed.error });
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, WEEK_RULE_KEY, JSON.stringify(parsed.rule), actor.userId],
    );
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'calendar_week_rule_update','calendar.week-rule','allow','week_rule',$4::jsonb)`,
      [ORG_ID, randomUUID(), actor.userId, JSON.stringify({ rule: parsed.rule })],
    );
    this.logger.log(JSON.stringify({ event: 'calendar_week_rule_update', rule: parsed.rule, actorUserId: actor.userId }));
    return this.weekRuleView();
  }

  /** 全系统计时统一入口：逐日维护 + 每周工作日规则（未维护日期按规则判定）。 */
  async calendar(teamScope = 'all'): Promise<Calendar> {
    return { days: await this.load(teamScope), defaultTz: DEFAULT_TZ, weekRule: await this.weekRule() };
  }

  /** SLA 截止：锚点 + 工作小时（可扣除挂起区间）；返回截止与命中的降级日期。 */
  async computeDeadline(
    anchor: Date,
    workHours: number,
    opts: { teamScope?: string; paused?: Interval[] } = {},
  ): Promise<{ deadline: Date; fallbackYears: number[] }> {
    const teamScope = opts.teamScope ?? 'all';
    const cal = await this.calendar(teamScope);
    const deadline = addWorkHours(cal, anchor, workHours, opts.paused ?? [], teamScope);
    const traversed = this.yearsBetween(anchor, deadline, DEFAULT_TZ);
    const maintained = await this.maintainedYears(teamScope);
    const fallbackYears = CalendarService.detectUnmaintained(traversed, maintained);
    if (fallbackYears.length > 0) {
      // 不可静默：明确告警，source=fallback 不入库
      this.logger.warn(
        JSON.stringify({
          event: 'sla_calendar_fallback',
          years: fallbackYears,
          note: '工作日历未维护该年份的具体日期，按每周工作日规则计时',
          teamScope,
        }),
      );
    }
    return { deadline, fallbackYears };
  }

  /** 已耗工作小时（对账/看板用）。 */
  async elapsedWorkHours(from: Date, to: Date, opts: { teamScope?: string; paused?: Interval[] } = {}): Promise<number> {
    const cal = await this.calendar(opts.teamScope ?? 'all');
    return diffWorkHours(cal, from, to, opts.paused ?? [], opts.teamScope ?? 'all');
  }

  /** 区间工作日数（成交周期口径，9.1：入库→won 置位，中位 + P90 不用均值）。 */
  async workDaysBetween(from: Date, to: Date, teamScope = 'all'): Promise<number> {
    const cal = await this.calendar(teamScope);
    return countWorkDays(cal, from, to, teamScope);
  }

  /** 当前是否处于工作时段（口径与计时同源：逐日维护 + 每周规则）。 */
  async isWorkTimeNow(at = new Date()): Promise<boolean> {
    return isWorkTime(await this.calendar(), at);
  }

  /** 下一个工作瞬时（口径同上）。 */
  async nextWork(at: Date): Promise<Date> {
    return nextWorkInstant(await this.calendar(), at);
  }

  // —— 维护 ——
  /**
   * 逐日标定（M6-06-01 节假日标定）与行内修改（M6-06-05）共用此入口：按 (org, day, team_scope) upsert。
   * 非法入参一律 400 且不落库（日期主键只读由前端锁定，此处再校格式与值域，避免脏值打到 DB CHECK 变 500）。
   */
  async upsert(entry: { day: string; dayType: CalendarDay['dayType']; tz?: string; teamScope?: string; workStart?: string; workEnd?: string; note?: string }): Promise<void> {
    const day = String(entry.day ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) {
      throw new BadRequestException({ code: 'CALENDAR_DAY_INVALID', message: `日期格式非法（应为 YYYY-MM-DD）：${day || '空'}` });
    }
    if (!DAY_TYPES.has(String(entry.dayType))) {
      throw new BadRequestException({ code: 'CALENDAR_DAY_TYPE_INVALID', message: `不支持的日类型：${entry.dayType ?? '空'}` });
    }
    for (const [k, v] of [
      ['工作开始', entry.workStart],
      ['工作结束', entry.workEnd],
    ] as const) {
      if (v != null && v !== '' && !RE_HHMM.test(String(v))) {
        throw new BadRequestException({ code: 'CALENDAR_TIME_INVALID', message: `${k}格式非法（应为 HH:mm）：${v}` });
      }
    }
    const tz = entry.tz ?? DEFAULT_TZ;
    if (!CalendarService.isValidTz(tz)) {
      throw new BadRequestException({ code: 'CALENDAR_TZ_INVALID', message: `时区名非法（应为 IANA 时区，如 Asia/Shanghai）：${tz}` });
    }
    await appPool.query(
      `INSERT INTO work_calendar (org_id, day, day_type, tz, team_scope, work_start, work_end, note, source, deleted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'manual',NULL)
       ON CONFLICT (org_id, day, team_scope)
       DO UPDATE SET day_type=$3, tz=$4, work_start=$6, work_end=$7, note=$8, deleted_at=NULL, source='manual'`,
      [ORG_ID, day, entry.dayType, tz, entry.teamScope ?? 'all', entry.workStart || null, entry.workEnd || null, entry.note || null],
    );
  }

  async remove(day: string, teamScope = 'all'): Promise<void> {
    await appPool.query(
      `UPDATE work_calendar SET deleted_at = now() WHERE org_id = $1 AND day = $2 AND team_scope = $3 AND deleted_at IS NULL`,
      [ORG_ID, day, teamScope],
    );
  }
}

// 工作日历服务（WP-03 / M6-08）：把 libs/sla 接到 work_calendar 数据侧。
// - load：读取维护日历条目 → CalendarDay[]（供 libs/sla 纯函数）。
// - computeDeadline：SLA 截止 = addWorkHours(锚点, 工作小时)；跨越"未维护年份"→ 触发回落告警（source=fallback，不入库）。
// - 维护：upsert/remove（system_admin，capability=calendar:edit）。
import { Injectable, Logger } from '@nestjs/common';
import { appPool } from '@icap/db';
import { addWorkHours, countWorkDays, diffWorkHours, isWorkTime, nextWorkInstant, type Calendar, type CalendarDay, type Interval } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const DEFAULT_TZ = process.env.ICAP_TZ ?? 'Asia/Shanghai';

@Injectable()
export class CalendarService {
  private readonly logger = new Logger('sla.calendar');

  /** 加载维护日历（可按团队范围；all 团队条目始终纳入）。 */
  async load(teamScope = 'all'): Promise<CalendarDay[]> {
    const { rows } = await appPool.query(
      `SELECT day::text AS date, day_type, tz, team_scope, work_start, work_end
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

  /** SLA 截止：锚点 + 工作小时（可扣除挂起区间）；返回截止与命中的降级日期。 */
  async computeDeadline(
    anchor: Date,
    workHours: number,
    opts: { teamScope?: string; paused?: Interval[] } = {},
  ): Promise<{ deadline: Date; fallbackYears: number[] }> {
    const teamScope = opts.teamScope ?? 'all';
    const days = await this.load(teamScope);
    const cal: Calendar = { days, defaultTz: DEFAULT_TZ };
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
          note: '工作日历未维护该年份，回落周一至周五 09:00–18:00 计时',
          teamScope,
        }),
      );
    }
    return { deadline, fallbackYears };
  }

  /** 已耗工作小时（对账/看板用）。 */
  async elapsedWorkHours(from: Date, to: Date, opts: { teamScope?: string; paused?: Interval[] } = {}): Promise<number> {
    const teamScope = opts.teamScope ?? 'all';
    const cal: Calendar = { days: await this.load(teamScope), defaultTz: DEFAULT_TZ };
    return diffWorkHours(cal, from, to, opts.paused ?? [], teamScope);
  }

  /** 区间工作日数（成交周期口径，9.1：入库→won 置位，中位 + P90 不用均值）。 */
  async workDaysBetween(from: Date, to: Date, teamScope = 'all'): Promise<number> {
    const cal: Calendar = { days: await this.load(teamScope), defaultTz: DEFAULT_TZ };
    return countWorkDays(cal, from, to, teamScope);
  }

  isWorkTimeNow(days: CalendarDay[], at = new Date()): boolean {
    return isWorkTime({ days, defaultTz: DEFAULT_TZ }, at);
  }

  nextWork(days: CalendarDay[], at: Date): Date {
    return nextWorkInstant({ days, defaultTz: DEFAULT_TZ }, at);
  }

  // —— 维护 ——
  async upsert(entry: { day: string; dayType: CalendarDay['dayType']; tz?: string; teamScope?: string; workStart?: string; workEnd?: string; note?: string }): Promise<void> {
    await appPool.query(
      `INSERT INTO work_calendar (org_id, day, day_type, tz, team_scope, work_start, work_end, note, source, deleted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'manual',NULL)
       ON CONFLICT (org_id, day, team_scope)
       DO UPDATE SET day_type=$3, tz=$4, work_start=$6, work_end=$7, note=$8, deleted_at=NULL, source='manual'`,
      [ORG_ID, entry.day, entry.dayType, entry.tz ?? DEFAULT_TZ, entry.teamScope ?? 'all', entry.workStart ?? null, entry.workEnd ?? null, entry.note ?? null],
    );
  }

  async remove(day: string, teamScope = 'all'): Promise<void> {
    await appPool.query(
      `UPDATE work_calendar SET deleted_at = now() WHERE org_id = $1 AND day = $2 AND team_scope = $3 AND deleted_at IS NULL`,
      [ORG_ID, day, teamScope],
    );
  }
}

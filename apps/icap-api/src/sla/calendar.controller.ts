// 工作日历维护 / 计算端点（WP-03）。
// 查看 calendar:view；维护 calendar:edit（仅 system_admin）。SLA 截止计算供联调与后续 WP 复用。
import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { CalendarService } from './calendar.service.js';
import type { CalendarDay } from '@icap/domain';

@Controller('calendar')
@UseGuards(PermissionGuard)
export class CalendarController {
  constructor(private readonly cal: CalendarService) {}

  @Get()
  @RequireCapability('calendar:view')
  async list(@Query('teamScope') teamScope?: string): Promise<CalendarDay[]> {
    return this.cal.load(teamScope ?? 'all');
  }

  @Post()
  @RequireCapability('calendar:edit')
  async upsert(
    @Body()
    body: { day: string; dayType: CalendarDay['dayType']; tz?: string; teamScope?: string; workStart?: string; workEnd?: string; note?: string },
  ): Promise<{ ok: boolean }> {
    await this.cal.upsert(body);
    return { ok: true };
  }

  @Delete(':day')
  @RequireCapability('calendar:edit')
  async remove(@Param('day') day: string, @Query('teamScope') teamScope?: string): Promise<{ ok: boolean }> {
    await this.cal.remove(day, teamScope ?? 'all');
    return { ok: true };
  }

  // SLA 截止计算（跨未维护年份返回 fallbackYears 供告警）
  @Post('deadline')
  async deadline(@Body() body: { anchor: string; workHours: number; teamScope?: string }): Promise<{ deadline: string; fallbackYears: number[] }> {
    const { deadline, fallbackYears } = await this.cal.computeDeadline(new Date(body.anchor), body.workHours, {
      teamScope: body.teamScope,
    });
    return { deadline: deadline.toISOString(), fallbackYears };
  }
}

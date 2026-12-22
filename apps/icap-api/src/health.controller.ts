import { Controller, Get } from '@nestjs/common';
import { appPool } from '@icap/db/client';

@Controller()
export class HealthController {
  // DB 自检：不可用明确报错，绝不静默回退无身份模式（M9-06 / WP-01 验收）
  @Get('health')
  async health() {
    let db = 'unknown';
    try {
      const r = await appPool.query('select current_org_id() as org, 1 as ok');
      db = r.rows[0]?.ok === 1 ? 'up' : 'degraded';
    } catch (e) {
      db = 'down';
      // eslint-disable-next-line no-console
      console.error('[health] DB 不可用：', (e as Error).message);
    }
    return { status: db === 'up' ? 'ok' : 'error', db, ts: new Date().toISOString() };
  }
}

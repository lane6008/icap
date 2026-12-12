// 数据库连接工厂：业务用 icap_app（RLS 生效）；投影/归属同步用专用角色连接池。
// 每次取连接先 SET app.org_id（事务内 SET LOCAL），否则 RLS 查询返回 0 行。
import pg from 'pg';

const ORG_ID = process.env.ICAP_ORG_ID ?? '1';

function poolFrom(envUrl?: string, fallbackUser = 'icap_app'): pg.Pool {
  const connectionString =
    envUrl ??
    `postgresql://${fallbackUser}:${process.env.ICAP_APP_PASSWORD ?? 'icap_app_pwd'}@${process.env.PGSQL_HOST ?? '127.0.0.1'}:5432/${
      process.env.PGSQL_DATABASE ?? 'ICAP_pg'
    }`;
  return new pg.Pool({ connectionString, max: 10 });
}

export const appPool = poolFrom(process.env.ICAP_DATABASE_URL, 'icap_app');
export const projectionPool = poolFrom(
  process.env.ICAP_PROJECTION_URL ??
    `postgresql://icap_projection:${process.env.ICAP_PROJECTION_PASSWORD ?? 'icap_projection_pwd'}@${
      process.env.PGSQL_HOST ?? '127.0.0.1'
    }:5432/${process.env.PGSQL_DATABASE ?? 'ICAP_pg'}`,
  'icap_projection',
);
export const ownershipPool = poolFrom(
  process.env.ICAP_OWNERSHIP_URL ??
    `postgresql://icap_ownership_sync:${process.env.ICAP_OWNERSHIP_PASSWORD ?? 'icap_ownership_sync_pwd'}@${
      process.env.PGSQL_HOST ?? '127.0.0.1'
    }:5432/${process.env.PGSQL_DATABASE ?? 'ICAP_pg'}`,
  'icap_ownership_sync',
);
// 属主连接池（迁移/测试清理等受信运维用；不用于业务请求路径）
export const ownerPool = poolFrom(
  process.env.DATABASE_URL_OWNER ??
    `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? ''}@${process.env.PGSQL_HOST ?? '127.0.0.1'}:5432/${
      process.env.PGSQL_DATABASE ?? 'ICAP_pg'
    }`,
  'postgres',
);

export type QueryFn = (sql: string, params?: unknown[]) => Promise<pg.QueryResult>;

/** 业务查询：绑定 org_id 会话变量 + org 上下文注入。 */
export async function withAppClient<T>(fn: (q: QueryFn) => Promise<T>): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query('SELECT set_config($1, $2, false)', ['app.org_id', ORG_ID]);
    return await fn((sql, params) => client.query(sql, params));
  } finally {
    client.release();
  }
}

/** 事务包装：业务写 + Outbox 同事务写入。actor 设置 icap.actor 会话标签（投影/归属同步双保险，主闸门为独立角色）。 */
export async function tx<T>(fn: (q: QueryFn) => Promise<T>, pool: pg.Pool = appPool, actor?: string): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.org_id', ORG_ID]);
    if (actor) await client.query('SELECT set_config($1, $2, true)', ['icap.actor', actor]);
    const result = await fn((sql, params) => client.query(sql, params));
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// DB 自检（WP-10 / M8-07）。启动 + 定时执行；不可用明确报错、绝不静默回退无身份模式。
// 自检项：连接 / ICAP 身份表完整性 / 人事只读 / super_id 层级环 / 权限矩阵 / 规则版本 / 迁移版本 / 投影对账 / 日历健康度。
import { Injectable, Logger } from '@nestjs/common';
import { appPool } from '@icap/db';
import { detectHierarchyIssues, overallStatus, type DbCheckResult, type HierarchyEdge, type OverallStatus } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

/** 层级问题码值 → 中文（自检明细文案用）。 */
const HIERARCHY_KIND_CN: Record<string, string> = { self: '自引用', dangling: '上级悬空', cycle: '成环' };

@Injectable()
export class DbcheckService {
  private readonly logger = new Logger('dbcheck');

  /** 全量自检：连接失败 → 单条 fail（degraded），其余项不再执行（不伪造通过）。 */
  async runAll(): Promise<{ overall: OverallStatus; checks: DbCheckResult[]; at: string }> {
    const checks: DbCheckResult[] = [];
    try {
      const c = await appPool.query(`SELECT current_org_id() AS org, 1 AS ok`);
      checks.push({ id: 'connection', status: c.rows[0]?.ok === 1 ? 'ok' : 'fail', detail: `org=${String(c.rows[0]?.org)}` });
    } catch (e) {
      checks.push({ id: 'connection', status: 'fail', detail: (e as Error).message });
      // DB 不可用：明确报错、绝不静默降级——直接返回 degraded（登录页据此提示）
      this.logger.error(JSON.stringify({ event: 'dbcheck_conn_fail', err: (e as Error).message }));
      return { overall: 'degraded', checks, at: new Date().toISOString() };
    }
    checks.push(await this.checkIdentityTables());
    checks.push(await this.checkPersonReadonly());
    checks.push(await this.checkHierarchyCycle());
    checks.push(await this.checkPermissionMatrix());
    checks.push(await this.checkRuleVersion());
    checks.push(await this.checkMigrationVersion());
    checks.push(await this.checkProjectionRecon());
    checks.push(await this.checkCalendarHealth());
    const overall = overallStatus(checks);
    this.logger.log(JSON.stringify({ event: 'dbcheck_run', overall, fails: checks.filter((c) => c.status === 'fail').length, warns: checks.filter((c) => c.status === 'warn').length }));
    return { overall, checks, at: new Date().toISOString() };
  }

  private async checkIdentityTables(): Promise<DbCheckResult> {
    const tables = ['icap_user', 'icap_role', 'icap_user_role', 'icap_role_permission', 'icap_session'];
    const { rows } = await appPool.query(
      `SELECT count(*) FILTER (WHERE table_name = ANY($1::text[]))::int AS present FROM information_schema.tables WHERE table_schema='public'`,
      [tables],
    );
    const present = Number(rows[0]?.present ?? 0);
    const { rows: roles } = await appPool.query(`SELECT count(*)::int AS n FROM icap_role WHERE org_id=$1`, [ORG_ID]);
    const roleCount = Number(roles[0]?.n ?? 0);
    const { rows: critical } = await appPool.query(
      `SELECT count(*)::int AS n FROM icap_role WHERE org_id=$1 AND code IN ('owner','gm','system_admin')`,
      [ORG_ID],
    );
    const critCount = Number(critical[0]?.n ?? 0);
    if (present < tables.length) return { id: 'identity_tables', status: 'fail', detail: `身份表缺失 ${present}/${tables.length}`, metric: present };
    if (roleCount < 9 || critCount < 3) return { id: 'identity_tables', status: 'fail', detail: `角色种子不足：共 ${roleCount} 个，其中负责人 / 总经理 / 系统管理员 ${critCount} 个`, metric: roleCount };
    return { id: 'identity_tables', status: 'ok', detail: `身份表 5 张就绪，角色 ${roleCount} 个（含负责人 / 总经理 / 系统管理员）`, metric: roleCount };
  }

  private async checkPersonReadonly(): Promise<DbCheckResult> {
    const { rows } = await appPool.query(
      `SELECT has_table_privilege('icap_app','person','SELECT') AS r, has_table_privilege('icap_app','person','INSERT') AS w`,
    );
    const canRead = rows[0]?.r === true;
    const canWrite = rows[0]?.w === true;
    if (!canRead) return { id: 'person_readonly', status: 'warn', detail: '应用账号对人事表不可读（人事只读引用不可用，仅影响展示，不影响登录）' };
    if (canWrite) return { id: 'person_readonly', status: 'fail', detail: '应用账号不应拥有人事表写权限（应只读引用）' };
    return { id: 'person_readonly', status: 'ok', detail: '人事表只读引用可用（无写权限）' };
  }

  private async checkHierarchyCycle(): Promise<DbCheckResult> {
    const { rows } = await appPool.query(`SELECT id, manager_user_id FROM icap_user WHERE org_id=$1 AND deleted_at IS NULL`, [ORG_ID]);
    const edges: HierarchyEdge[] = rows.map((r) => ({ id: Number(r.id), managerId: r.manager_user_id != null ? Number(r.manager_user_id) : null }));
    const issues = detectHierarchyIssues(edges);
    if (issues.length > 0) return { id: 'hierarchy_cycle', status: 'fail', detail: `汇报层级异常 ${issues.length} 处：${issues.map((i) => HIERARCHY_KIND_CN[i.kind] ?? i.kind).join(' / ')}`, metric: issues.length };
    return { id: 'hierarchy_cycle', status: 'ok', detail: `层级无环（${edges.length} 节点）`, metric: edges.length };
  }

  private async checkPermissionMatrix(): Promise<DbCheckResult> {
    const { rows } = await appPool.query(
      `SELECT count(*)::int AS perms,
              count(*) FILTER (WHERE capability IS NULL OR capability='')::int AS bad,
              count(*) FILTER (WHERE effect NOT IN ('allow','deny'))::int AS bad_effect
         FROM icap_role_permission WHERE org_id=$1`,
      [ORG_ID],
    );
    const perms = Number(rows[0]?.perms ?? 0);
    const bad = Number(rows[0]?.bad ?? 0) + Number(rows[0]?.bad_effect ?? 0);
    if (perms === 0) return { id: 'permission_matrix', status: 'fail', detail: '权限矩阵为空' };
    if (bad > 0) return { id: 'permission_matrix', status: 'fail', detail: `权限矩阵 ${bad} 条非法（能力编码或授权效果缺失 / 越界）`, metric: bad };
    return { id: 'permission_matrix', status: 'ok', detail: `权限矩阵 ${perms} 条完整`, metric: perms };
  }

  private async checkRuleVersion(): Promise<DbCheckResult> {
    const { rows } = await appPool.query(`SELECT to_regclass('public.rule_prompt') AS t`);
    if (rows[0]?.t == null) return { id: 'rule_version', status: 'warn', detail: '规则提示词表尚未落地（规则引擎随规则设置模块后续接入）' };
    const { rows: n } = await appPool.query(`SELECT count(*)::int AS c FROM rule_prompt`);
    return { id: 'rule_version', status: 'ok', detail: `规则版本 ${Number(n[0]?.c ?? 0)} 条`, metric: Number(n[0]?.c ?? 0) };
  }

  private async checkMigrationVersion(): Promise<DbCheckResult> {
    const { rows } = await appPool.query(`SELECT count(*)::int AS n, max(version) AS last FROM icap_schema_migrations`);
    const n = Number(rows[0]?.n ?? 0);
    if (n === 0) return { id: 'migration_version', status: 'fail', detail: '迁移记账表为空' };
    return { id: 'migration_version', status: 'ok', detail: `已应用 ${n} 个迁移，最新版本号 ${String(rows[0]?.last)}`, metric: n };
  }

  private async checkProjectionRecon(): Promise<DbCheckResult> {
    const { rows } = await appPool.query(
      `SELECT count(*)::int AS diffs FROM inquiry i
         CROSS JOIN LATERAL (
           SELECT to_stage FROM funnel_event WHERE org_id=i.org_id AND inquiry_id=i.id ORDER BY id DESC LIMIT 1
         ) e
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.funnel_stage IS DISTINCT FROM e.to_stage`,
      [ORG_ID],
    );
    const diffs = Number(rows[0]?.diffs ?? 0);
    if (diffs > 0) return { id: 'projection_recon', status: 'warn', detail: `投影差异 ${diffs} 条（对账任务会重放修复）`, metric: diffs };
    return { id: 'projection_recon', status: 'ok', detail: '投影与事件流一致', metric: 0 };
  }

  private async checkCalendarHealth(): Promise<DbCheckResult> {
    const year = new Date().getFullYear();
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM work_calendar WHERE org_id=$1 AND EXTRACT(YEAR FROM day)::int = $2`, [ORG_ID, year]);
    const n = Number(rows[0]?.n ?? 0);
    if (n === 0) return { id: 'calendar_health', status: 'warn', detail: `未维护 ${year} 年工作日历，SLA 回落周一至周五 09:00–18:00（来源：默认回落）` };
    return { id: 'calendar_health', status: 'ok', detail: `${year} 年日历 ${n} 条`, metric: n };
  }
}

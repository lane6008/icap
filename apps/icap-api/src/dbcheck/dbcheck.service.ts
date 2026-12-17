// DB 自检（WP-10 / M8-07）。启动 + 定时执行；不可用明确报错、绝不静默回退无身份模式。
// 自检项：连接 / ICAP 身份表完整性 / 人事只读 / super_id 层级环 / 权限矩阵 / 规则版本 / 迁移版本 / 投影对账 / 日历健康度。
import { Injectable, Logger } from '@nestjs/common';
import { appPool } from '@icap/db';
import { detectHierarchyIssues, overallStatus, type DbCheckResult, type HierarchyEdge, type OverallStatus } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

/** 层级问题码值 → 中文（自检明细文案用）。 */
const HIERARCHY_KIND_CN: Record<string, string> = { self: '自引用', dangling: '上级悬空', cycle: '成环' };

/** 自检项码 → 中文项目名（页面逐行展示用；不直出英文检查码）。 */
const CHECK_ITEM_CN: Record<string, string> = {
  connection: '数据库连接',
  identity_tables: '身份表与角色种子',
  person_readonly: '人事表只读引用',
  hierarchy_cycle: '汇报层级无环',
  permission_matrix: '权限矩阵完整性',
  rule_version: '规则提示词版本',
  migration_version: '数据库迁移版本',
  projection_recon: '漏斗投影对账',
  calendar_health: '工作日历健康度',
};

/** 结论码 → 中文（导出报告用；页面列另有列级映射）。 */
const CHECK_STATUS_CN: Record<string, string> = { ok: '通过', warn: '告警', fail: '失败' };

/**
 * 各检查项出问题时的处理入口（中文指引）：页面「处理入口」列与导出报告共用，
 * 避免「查出问题却不知道去哪修」。库级问题（连接 / 授权 / 迁移 / 种子）明确标注需运维执行，本页不提供一键修复。
 */
const CHECK_HANDLING_CN: Record<string, string> = {
  connection: '需运维排查数据库服务与连接配置，恢复后刷新本页',
  identity_tables: '需运维补执行数据库迁移与角色初始化种子（库级操作，本页不提供修复）',
  person_readonly: '需运维调整数据库授权：应用账号对人事表只保留只读权限',
  hierarchy_cycle: '系统设置 → 权限设置 → 人员列表 → 行内「修改」→ 改正直属上级',
  permission_matrix: '系统设置 → 权限设置 → 在对应角色行修正能力授权',
  rule_version: '规则提示词表随「规则设置」模块接入后自动恢复，无需处理',
  migration_version: '需运维补执行未应用的数据库迁移（库级操作）',
  projection_recon: '市场询盘 → 有效询盘列表 → 漏斗对账修复（按事件流重放，幂等）',
  calendar_health: '规则设置 → 工作日历 → 维护日历日（补齐当年节假日 / 调休）',
};

/** 未登记检查项的兜底指引。 */
const HANDLING_FALLBACK = '请联系系统管理员核实';

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** 本地时间 → `YYYY-MM-DD HH:mm:ss`（报告正文用）。 */
function formatLocal(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** 本地时间 → `YYYYMMDD_HHmmss`（报告文件名用）。 */
function formatCompact(d: Date): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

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

  /** 自检项逐行列表（页面用）：项目（中文）/ 结论 / 明细 / 指标 / 处理入口；onlyIssues=true 只留失败与告警项。 */
  async listChecks(onlyIssues = false): Promise<Array<Record<string, unknown>>> {
    const r = await this.runAll();
    const rows = r.checks.map((c) => ({
      id: c.id,
      item: CHECK_ITEM_CN[c.id] ?? c.id,
      status: c.status,
      detail: c.detail,
      metric: c.metric ?? null,
      // 处理入口只给问题项：通过项无需处理，留空避免整列噪音。
      handling: c.status === 'ok' ? null : (CHECK_HANDLING_CN[c.id] ?? HANDLING_FALLBACK),
    }));
    return onlyIssues ? rows.filter((x) => x.status !== 'ok') : rows;
  }

  /**
   * 导出用文本报告：生成时间 / 整体结论 / 逐项结论与明细，问题项附处理入口。
   * 只读（不写库、不留痕），前端据此下载为 .txt，便于存档或交给运维。
   */
  async report(): Promise<{ filename: string; text: string }> {
    const r = await this.runAll();
    const at = new Date(r.at);
    const n = (s: string): number => r.checks.filter((c) => c.status === s).length;
    const lines: string[] = [
      'ICAP 数据库自检报告',
      `生成时间：${formatLocal(at)}`,
      `整体结论：${r.overall === 'degraded' ? '降级（存在失败项）' : '健康'}（共 ${r.checks.length} 项：通过 ${n('ok')} / 告警 ${n('warn')} / 失败 ${n('fail')}）`,
      '口径：出现「失败」即整体判定为降级；「告警」不阻断，但需按处理入口跟进。',
      '',
      '【检查项明细】',
    ];
    r.checks.forEach((c, i) => {
      lines.push(`${i + 1}. ${CHECK_ITEM_CN[c.id] ?? c.id} —— ${CHECK_STATUS_CN[c.status] ?? c.status}`);
      lines.push(`   明细：${c.detail}`);
      if (c.metric != null) lines.push(`   指标值：${c.metric}`);
      if (c.status !== 'ok') lines.push(`   处理入口：${CHECK_HANDLING_CN[c.id] ?? HANDLING_FALLBACK}`);
    });
    return { filename: `数据库自检报告_${formatCompact(at)}.txt`, text: lines.join('\n') };
  }

  /** 自检统计（页面顶部方框）：检查项总数 / 通过 / 告警 / 失败。 */
  async stats(): Promise<{ total: number; ok: number; warn: number; fail: number }> {
    const r = await this.runAll();
    const n = (s: string): number => r.checks.filter((c) => c.status === s).length;
    return { total: r.checks.length, ok: n('ok'), warn: n('warn'), fail: n('fail') };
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

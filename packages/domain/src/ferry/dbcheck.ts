// DB 自检纯逻辑（WP-10 / M8-07）。定义自检项状态与汇总口径、层级环检测纯函数；
// 实际探测（连接/表完整性/迁移版本/投影对账/日历健康度）由 api dbcheck 服务执行后套用此处判定。
// 关键纪律：任一 fail 即整体 degraded；绝不因 DB 不可用而静默回退无身份模式。

export const CHECK_STATUS = ['ok', 'warn', 'fail'] as const;
export type CheckStatus = (typeof CHECK_STATUS)[number];

export interface DbCheckResult {
  id: string; // connection / identity_tables / person_readonly / hierarchy_cycle / permission_matrix / rule_version / migration_version / projection_recon / calendar_health
  status: CheckStatus;
  detail: string;
  metric?: number | null;
}

export type OverallStatus = 'healthy' | 'degraded';

/** 汇总：存在 fail → degraded；否则 healthy（warn 不阻断但可见）。 */
export function overallStatus(results: DbCheckResult[]): OverallStatus {
  return results.some((r) => r.status === 'fail') ? 'degraded' : 'healthy';
}

/** 按状态过滤（供 M1-03-03 红点直达）。 */
export function failingChecks(results: DbCheckResult[]): DbCheckResult[] {
  return results.filter((r) => r.status !== 'ok');
}

export interface HierarchyEdge {
  id: number;
  managerId: number | null; // super_id / manager_user_id（自引用外键）
}

export interface HierarchyIssue {
  kind: 'self' | 'cycle' | 'dangling';
  nodeIds: number[];
}

/**
 * 层级环/自引用/悬垂父检测（纯函数，供自检 super_id 环检测用）。
 *  - self：managerId === id；
 *  - dangling：managerId 非空但不在已知节点集合（外键缺失/软删父）；
 *  - cycle：沿父链可回到自身（含多节点环）。
 * 返回去重后的问题清单；空数组表示层级健康。
 */
export function detectHierarchyIssues(edges: HierarchyEdge[]): HierarchyIssue[] {
  const byId = new Map<number, number | null>();
  for (const e of edges) byId.set(e.id, e.managerId ?? null);

  const issues: HierarchyIssue[] = [];
  const seenCycleKeys = new Set<string>();

  for (const e of edges) {
    const mgr = e.managerId ?? null;
    if (mgr === e.id) {
      issues.push({ kind: 'self', nodeIds: [e.id] });
      continue;
    }
    if (mgr != null && !byId.has(mgr)) {
      issues.push({ kind: 'dangling', nodeIds: [e.id] });
      continue;
    }
    // 沿父链游走，检测环
    const visited = new Set<number>([e.id]);
    let cursor = mgr;
    const path = [e.id];
    while (cursor != null) {
      path.push(cursor);
      if (visited.has(cursor)) {
        const key = [...new Set(path.slice(path.indexOf(cursor)))].sort((a, b) => a - b).join('-');
        if (!seenCycleKeys.has(key)) {
          seenCycleKeys.add(key);
          issues.push({ kind: 'cycle', nodeIds: path.slice(path.indexOf(cursor)) });
        }
        break;
      }
      visited.add(cursor);
      cursor = byId.get(cursor) ?? null;
    }
  }
  return issues;
}

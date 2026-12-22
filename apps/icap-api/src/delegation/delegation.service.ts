// 事件委托服务（原事件委托页退役留档，只读）：event_delegation 存量已由迁移 0071 并入 approval_item（M6-10 台账），
// 登记 / 改期 / 撤销与两类生效联动（send_auth 读源、deal_confirm 派生快照列）全部收归 ApprovalService/ApprovalRegistryService。
// 本服务仅保留列表读取，供历史归档对账（GET /delegations，delegation:view）；旧表退役后只读，不再写入。
import { Injectable, Logger } from '@nestjs/common';
import { appPool } from '@icap/db';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

/** 列表行 → 前端可读形态：附带委托人/受托人/登记人展示名与范围对象名，状态按 until_at 派生。 */
function toView(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: Number(row.id),
    matter: row.matter,
    delegator_id: Number(row.delegator_id),
    delegator_name: row.delegator_name ?? null,
    delegatee_id: Number(row.delegatee_id),
    delegatee_name: row.delegatee_name ?? null,
    ref_type: row.ref_type ?? null,
    ref_id: row.ref_id == null ? null : Number(row.ref_id),
    ref_name: row.ref_name ?? null,
    scope_text: row.ref_id == null ? '不限范围（对该人全部单据）' : `${row.ref_name ?? '范围 #' + row.ref_id}`,
    reason: row.reason ?? null,
    starts_at: row.starts_at,
    until_at: row.until_at,
    until_date: row.until_date ?? null,
    until_text: row.until_text ?? '长期',
    created_by: row.created_by == null ? null : Number(row.created_by),
    created_by_name: row.created_by_name ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    // 展示态：revoked 已撤销 / expired 已过期 / active 有效（DB 只存 active|revoked，过期由 until_at 派生）
    status: row.ed_status,
  };
}

const SELECT_COLS = `e.id, e.matter, e.delegator_id, e.delegatee_id, e.ref_type, e.ref_id, e.reason,
  e.starts_at, e.until_at, e.status, e.created_by, e.created_at, e.updated_at,
  to_char(e.until_at, 'YYYY-MM-DD') AS until_date,
  COALESCE(to_char(e.until_at, 'YYYY-MM-DD'), '长期') AS until_text,
  COALESCE(du.display_name, du.username) AS delegatee_name,
  COALESCE(gu.display_name, gu.username) AS delegator_name,
  COALESCE(cu.display_name, cu.username) AS created_by_name,
  COALESCE(c.company_name, '客户 #' || e.ref_id) AS ref_name,
  CASE WHEN e.status <> 'active' THEN 'revoked'
       WHEN e.until_at IS NOT NULL AND e.until_at < now() THEN 'expired'
       ELSE 'active' END AS ed_status`;

const SELECT_FROM = `FROM event_delegation e
  LEFT JOIN icap_user du ON du.org_id = e.org_id AND du.id = e.delegatee_id
  LEFT JOIN icap_user gu ON gu.org_id = e.org_id AND gu.id = e.delegator_id
  LEFT JOIN icap_user cu ON cu.org_id = e.org_id AND cu.id = e.created_by
  LEFT JOIN customer c ON c.id = e.ref_id AND c.org_id = e.org_id AND c.deleted_at IS NULL`;

@Injectable()
export class DelegationService {
  private readonly logger = new Logger(DelegationService.name);

  /** 历史归档列表（只读）：默认含已撤销行（留痕可查），按最近变更倒序。 */
  async list(opts: { matter?: string; status?: string; q?: string; limit?: number } = {}): Promise<Record<string, unknown>[]> {
    const params: unknown[] = [ORG_ID];
    const where = [`e.org_id=$1`, `e.deleted_at IS NULL`];
    if (opts.matter) {
      params.push(opts.matter);
      where.push(`e.matter=$${params.length}`);
    }
    if (opts.status === 'active') where.push(`e.status = 'active' AND (e.until_at IS NULL OR e.until_at >= now())`);
    if (opts.status === 'expired') where.push(`e.status = 'active' AND e.until_at IS NOT NULL AND e.until_at < now()`);
    if (opts.status === 'revoked') where.push(`e.status <> 'active'`);
    if (opts.q) {
      params.push(`%${opts.q}%`);
      const p = `$${params.length}`;
      where.push(`(e.reason ILIKE ${p} OR COALESCE(c.company_name, '') ILIKE ${p} OR COALESCE(du.display_name, du.username, '') ILIKE ${p} OR COALESCE(gu.display_name, gu.username, '') ILIKE ${p})`);
    }
    params.push(Math.min(opts.limit ?? 200, 500));
    const { rows } = await appPool.query(
      `SELECT ${SELECT_COLS} ${SELECT_FROM} WHERE ${where.join(' AND ')} ORDER BY e.updated_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows.map(toView);
  }
}

// 我的会签工作台（M1-04）：登录会签人本人的待会签 / 已会签聚合视图。
// 口径（0080 后会签人已纳入系统内）：
//   - 待会签 = approval_node(node_kind='countersign', assignee_user_id=本人, status='pending')
//            ∪ pi_countersign_node(assignee_user_id=本人, status='pending')；
//   - 已会签 = 上两表 status ∈ ('approved','rejected')（含历史系统外节点仅当其被指到本人，一般无）。
//   - 决定入口统一 node_key 前缀路由：a-<id> 走报价 decideNode，p-<id> 走 PI decideNode，
//     复用各自既有硬校验（被指人 / M6-09 受托 / 治理层兜底）与审计，不新增能力点。
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { appPool } from '@icap/db';
import { QuotationService } from '../quotation/quotation.service.js';
import { PiFormService } from '../won/pi-form.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

const FN_LABEL: Record<string, string> = { finance: '财务', product: '产品', legal: '法务', gm: '总经理' };
const fnLabel = (fn: string | null | undefined): string => FN_LABEL[String(fn ?? '')] ?? String(fn ?? '—');

export interface CountersignActor {
  userId: number;
  roles: string[];
}

interface UnifiedRow {
  row_key: string;
  node_key: string;
  node_id: number;
  source: 'quotation' | 'pi';
  source_cn: string;
  ref_id: number;
  ref_no: string;
  inquiry_id: number | null;
  counterpart: string;
  amount: string | null;
  signer_function: string | null;
  function_cn: string;
  seq: number;
  status: string;
  status_cn: string;
  escalated: boolean;
  sla_deadline: string | null;
  decided_at: string | null;
  reason: string | null;
  can_decide: boolean;
  link: string;
  created_at: string | null;
}

const STATUS_CN: Record<string, string> = { pending: '待会签', approved: '已放行', rejected: '已否决' };

@Injectable()
export class CountersignMineService {
  constructor(private readonly quotation: QuotationService, private readonly piForm: PiFormService) {}

  /** 本人会签列表：status='pending'（待会签）或 'decided'（已会签）。 */
  async my(actorUserId: number, status: 'pending' | 'decided'): Promise<UnifiedRow[]> {
    const rows: UnifiedRow[] = [];
    if (status === 'pending') {
      rows.push(...(await this.#approvalNodes(actorUserId, ['pending'])));
      rows.push(...(await this.#piNodes(actorUserId, ['pending'])));
      rows.sort((a, b) => String(a.sla_deadline ?? '9999').localeCompare(String(b.sla_deadline ?? '9999')) || a.node_id - b.node_id);
    } else {
      rows.push(...(await this.#approvalNodes(actorUserId, ['approved', 'rejected'])));
      rows.push(...(await this.#piNodes(actorUserId, ['approved', 'rejected'])));
      rows.sort((a, b) => String(b.decided_at ?? '').localeCompare(String(a.decided_at ?? '')) || b.node_id - a.node_id);
    }
    return rows;
  }

  async #approvalNodes(actorUserId: number, statuses: string[]): Promise<UnifiedRow[]> {
    const { rows } = await appPool.query(
      `SELECT n.id, n.quotation_id, n.seq, n.signer_function, n.status, n.escalated,
              to_char(n.sla_deadline, 'YYYY-MM-DD HH24:MI') AS sla_deadline,
              to_char(n.decided_at, 'YYYY-MM-DD HH24:MI') AS decided_at,
              to_char(n.created_at, 'YYYY-MM-DD HH24:MI') AS created_at,
              n.reason, q.quote_no, q.inquiry_id, q.amount_usd, q.currency,
              COALESCE(cu.company_name, i.external_ref, '#'||COALESCE(q.inquiry_id::text,'-')) AS counterpart
         FROM approval_node n
         JOIN quotation q ON q.org_id = n.org_id AND q.id = n.quotation_id
         LEFT JOIN inquiry i ON i.org_id = q.org_id AND i.id = q.inquiry_id
         LEFT JOIN customer cu ON cu.org_id = q.org_id AND cu.id = q.customer_id
        WHERE n.org_id = $1 AND n.node_kind = 'countersign' AND n.assignee_user_id = $2 AND n.status = ANY($3::text[])
        ORDER BY n.id`,
      [ORG_ID, actorUserId, statuses],
    );
    return rows.map((r) => ({
      row_key: `a-${r.id}`,
      node_key: `a-${r.id}`,
      node_id: Number(r.id),
      source: 'quotation' as const,
      source_cn: '报价会签',
      ref_id: Number(r.quotation_id),
      ref_no: (r.quote_no as string) || `报价 #${r.quotation_id}`,
      inquiry_id: r.inquiry_id == null ? null : Number(r.inquiry_id),
      counterpart: (r.counterpart as string) || '—',
      amount: r.amount_usd == null ? null : `${r.currency ?? 'USD'} ${r.amount_usd}`,
      signer_function: r.signer_function ?? null,
      function_cn: fnLabel(r.signer_function),
      seq: Number(r.seq),
      status: r.status as string,
      status_cn: STATUS_CN[r.status as string] ?? (r.status as string),
      escalated: r.escalated === true,
      sla_deadline: r.sla_deadline ?? null,
      decided_at: r.decided_at ?? null,
      reason: r.reason ?? null,
      can_decide: r.status === 'pending',
      link: '/app/M3/quotation',
      created_at: r.created_at ?? null,
    }));
  }

  async #piNodes(actorUserId: number, statuses: string[]): Promise<UnifiedRow[]> {
    const { rows } = await appPool.query(
      `SELECT n.id, n.pi_id, n.seq, n.signer_function, n.status, n.escalated,
              to_char(n.sla_deadline, 'YYYY-MM-DD HH24:MI') AS sla_deadline,
              to_char(n.decided_at, 'YYYY-MM-DD HH24:MI') AS decided_at,
              to_char(n.created_at, 'YYYY-MM-DD HH24:MI') AS created_at,
              n.reason, p.pi_no, p.inquiry_id, p.buyer_name, p.total_amount, p.currency
         FROM pi_countersign_node n
         JOIN pi_record p ON p.org_id = n.org_id AND p.id = n.pi_id AND p.deleted_at IS NULL
        WHERE n.org_id = $1 AND n.assignee_user_id = $2 AND n.status = ANY($3::text[])
        ORDER BY n.id`,
      [ORG_ID, actorUserId, statuses],
    );
    return rows.map((r) => ({
      row_key: `p-${r.id}`,
      node_key: `p-${r.id}`,
      node_id: Number(r.id),
      source: 'pi' as const,
      source_cn: 'PI 会签',
      ref_id: Number(r.pi_id),
      ref_no: (r.pi_no as string) || `PI #${r.pi_id}`,
      inquiry_id: r.inquiry_id == null ? null : Number(r.inquiry_id),
      counterpart: (r.buyer_name as string) || '—',
      amount: r.total_amount == null ? null : `${r.currency ?? 'USD'} ${r.total_amount}`,
      signer_function: r.signer_function ?? null,
      function_cn: fnLabel(r.signer_function),
      seq: Number(r.seq),
      status: r.status as string,
      status_cn: STATUS_CN[r.status as string] ?? (r.status as string),
      escalated: r.escalated === true,
      sla_deadline: r.sla_deadline ?? null,
      decided_at: r.decided_at ?? null,
      reason: r.reason ?? null,
      can_decide: r.status === 'pending',
      link: '/app/M3/won',
      created_at: r.created_at ?? null,
    }));
  }

  /** 会签决定：按 node_key 前缀路由到报价 / PI 既有 decideNode（各自硬校验被指人/受托/兜底并写审计）。 */
  async decide(
    nodeKey: string,
    to: 'approved' | 'rejected',
    reason: string | undefined,
    actor: CountersignActor,
  ): Promise<Record<string, unknown>> {
    if (to !== 'approved' && to !== 'rejected') throw new BadRequestException('决定结果须为放行（approved）或否决（rejected）');
    const m = /^([ap])-(\d+)$/.exec(String(nodeKey ?? '').trim());
    if (!m) throw new NotFoundException(`会签节点标识 ${String(nodeKey)} 非法（应为 a-<id> 或 p-<id>）`);
    const nodeId = Number(m[2]);
    if (m[1] === 'a') {
      return (await this.quotation.decideNode(nodeId, to, reason, { userId: actor.userId, roles: actor.roles })) as Record<string, unknown>;
    }
    return this.piForm.decideNode(nodeId, to, reason, { userId: actor.userId, roles: actor.roles });
  }
}

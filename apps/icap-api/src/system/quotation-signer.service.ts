// 会签人登记服务（M9-11）：面向财务主管 / 法务 / 产品经理等岗位，人员统一从 person 表选择，
// 按「部门 + 姓名 + 飞书账号 + 系统中会签事项」登记，UI 不再区分系统内外。
// 双向联动：
//   - 本页已启用登记的人员自动进入 M6-10「添加会签」候选池（GET /system/signers/candidates）；
//   - M6-10 会签事项上授权的人员（signer_person_ids）与生效中的会签委托受托人同步显示在本页列表（只读）。
// 兼容既有报价 / PI 派单链：内部仍写 signer_kind / user_id（person 有关联启用账号则记 user+user_id，否则 external+飞书账号），
// 并写入 function（finance/product/legal），派单 SQL 无需改动。
// 写操作复用 setting:edit（仅 system_admin），只读接口登录态即可读。
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { appPool } from '@icap/db';
import { FeishuService } from '../feishu/feishu.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
export const SIGNER_FUNCTIONS = ['finance', 'product', 'legal'] as const;
export type SignerFunctionRow = (typeof SIGNER_FUNCTIONS)[number];

export const SIGNER_FUNCTION_LABELS: Record<SignerFunctionRow, string> = {
  finance: '财务主管',
  product: '产品经理',
  legal: '法务',
};

export interface SignerInput {
  personId?: number | string;
  itemId?: number | string;
  itemIds?: Array<number | string>;
  feishuAccount?: string;
  enabled?: boolean;
  note?: string;
}

interface ResolvedPerson {
  personId: number;
  name: string;
  deptId: number | null;
  department: string;
  userId: number | null;
  feishuOpenId: string | null;
}

interface ResolvedItem {
  itemId: number;
  name: string;
  fn: SignerFunctionRow;
}

/** 按会签事项名称 / 执行点推导岗位（报价财务/产品仅取对应事项，法务与通用会签归 legal，避免被报价链误取）。 */
function deriveFunction(item: { name: string; enforcer_key?: string | null }): SignerFunctionRow {
  if (item.enforcer_key === 'quotation.countersign.finance' || item.name.includes('财务')) return 'finance';
  if (item.enforcer_key === 'quotation.countersign.product' || item.name.includes('产品')) return 'product';
  return 'legal';
}

function toRegistryView(row: Record<string, unknown>): Record<string, unknown> {
  const fn = (row.function as SignerFunctionRow) in SIGNER_FUNCTION_LABELS ? (row.function as SignerFunctionRow) : 'legal';
  const positionLabel = SIGNER_FUNCTION_LABELS[fn];
  return {
    row_key: `reg-${row.id}`,
    id: Number(row.id),
    source: 'registry',
    source_cn: '本页登记',
    function: fn,
    position_label: positionLabel,
    person_id: row.person_id == null ? null : Number(row.person_id),
    item_id: row.approval_item_id == null ? null : Number(row.approval_item_id),
    item_name: (row.item_name as string) ?? `${positionLabel}会签`,
    department: (row.dept_name as string) || (row.department as string) || '—',
    signer_name: (row.real_name as string) || (row.signer_name as string) || '—',
    feishu_account: (row.feishu_account as string) || '—',
    enabled: row.enabled === true,
    note: row.note ?? null,
    updated_at: row.updated_at,
  };
}

const REGISTRY_SELECT = `s.id, s.person_id, s.approval_item_id, s."function", s.department, s.signer_name, s.feishu_account, s.enabled, s.note, s.updated_at,
  p.real_name, d.name AS dept_name, ai.name AS item_name`;

const REGISTRY_FROM = `FROM quotation_signer s
  LEFT JOIN person p ON p.id = s.person_id
  LEFT JOIN department d ON d.id = p.dept_id
  LEFT JOIN approval_item ai ON ai.org_id = s.org_id AND ai.id = s.approval_item_id AND ai.deleted_at IS NULL`;

function normalizeAccount(v: unknown): string {
  const s = v == null ? '' : String(v).trim();
  if (!s) throw new BadRequestException('请填写或选择飞书账号');
  if (s.length > 120) throw new BadRequestException('飞书账号过长（≤120 字）');
  return s;
}

@Injectable()
export class QuotationSignerService {
  constructor(@Optional() private readonly feishu?: FeishuService) {}

  /** 维护页列表：本页登记 + M6-10 会签事项授权 + M6-10 生效中的会签委托授权，统一中文视图。 */
  async listAll(): Promise<Record<string, unknown>[]> {
    const [reg, auth, deleg] = await Promise.all([
      appPool.query(
        `SELECT ${REGISTRY_SELECT} ${REGISTRY_FROM}
          WHERE s.org_id=$1 AND s.deleted_at IS NULL
          ORDER BY s.id`,
        [ORG_ID],
      ),
      appPool.query(
        `SELECT a.id AS item_id, a.name AS item_name, a.enabled AS item_enabled,
                p.id AS person_id, p.real_name, d.name AS dept_name,
                (SELECT u.feishu_open_id FROM icap_user u
                  WHERE u.org_id=$1 AND u.person_id=p.id AND u.deleted_at IS NULL
                  ORDER BY (u.status='active') DESC, u.id LIMIT 1) AS feishu_open_id
           FROM approval_item a
           CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(a.signer_person_ids, '[]'::jsonb)) AS t(pid)
           JOIN person p ON p.id = t.pid::int
           LEFT JOIN department d ON d.id = p.dept_id
          WHERE a.org_id=$1 AND a.kind='countersign' AND a.deleted_at IS NULL
          ORDER BY a.id, p.id`,
        [ORG_ID],
      ),
      appPool.query(
        `SELECT d.id AS deleg_id, t.id AS item_id, t.name AS item_name,
                p.id AS person_id, p.real_name, dp.name AS dept_name,
                u.feishu_open_id, to_char(d.until_at, 'YYYY-MM-DD') AS until_text,
                COALESCE(gu.display_name, gu.username) AS delegator_name
           FROM approval_item d
           JOIN approval_item t ON t.org_id=d.org_id AND t.id=d.target_item_id AND t.deleted_at IS NULL AND t.kind='countersign'
           JOIN icap_user u ON u.org_id=d.org_id AND u.id=d.delegatee_id AND u.deleted_at IS NULL
           LEFT JOIN person p ON p.id=u.person_id
           LEFT JOIN department dp ON dp.id=p.dept_id
           LEFT JOIN icap_user gu ON gu.org_id=d.org_id AND gu.id=d.delegator_id AND gu.deleted_at IS NULL
          WHERE d.org_id=$1 AND d.kind='delegation' AND d.enabled AND d.deleted_at IS NULL
            AND (d.until_at IS NULL OR d.until_at >= now()) AND u.person_id IS NOT NULL
          ORDER BY t.id, d.id`,
        [ORG_ID],
      ),
    ]);

    const authRows = auth.rows.map((r) => {
      const fn = deriveFunction({ name: String(r.item_name), enforcer_key: null });
      return {
        row_key: `auth-${r.item_id}-${r.person_id}`,
        id: null,
        source: 'm6_auth',
        source_cn: 'M6-10 会签授权',
        function: fn,
        position_label: SIGNER_FUNCTION_LABELS[fn],
        person_id: Number(r.person_id),
        item_id: Number(r.item_id),
        item_name: r.item_name,
        department: r.dept_name || '—',
        signer_name: r.real_name || '—',
        feishu_account: r.feishu_open_id || '—',
        enabled: r.item_enabled === true,
        note: 'M6-10 会签事项授权人员，请在「审批与委托规则」中维护',
        updated_at: null,
      };
    });

    const delegRows = deleg.rows.map((r) => {
      const fn = deriveFunction({ name: String(r.item_name), enforcer_key: null });
      const until = r.until_text ? `至 ${r.until_text}` : '长期有效';
      return {
        row_key: `deleg-${r.deleg_id}`,
        id: null,
        source: 'm6_deleg',
        source_cn: 'M6-10 委托授权',
        function: fn,
        position_label: SIGNER_FUNCTION_LABELS[fn],
        person_id: r.person_id == null ? null : Number(r.person_id),
        item_id: Number(r.item_id),
        item_name: r.item_name,
        department: r.dept_name || '—',
        signer_name: r.real_name || '—',
        feishu_account: r.feishu_open_id || '—',
        enabled: true,
        note: `由 ${r.delegator_name ?? '—'} 委托代行（${until}），请在「审批与委托规则」中维护`,
        updated_at: null,
      };
    });

    return [...reg.rows.map(toRegistryView), ...authRows, ...delegRows];
  }

  /** person 候选（含部门与关联账号飞书 open_id）：供 M9-11 表单「部门 → 姓名 → 飞书账号」联动。 */
  async personOptions(): Promise<Record<string, unknown>[]> {
    const { rows } = await appPool.query(
      `SELECT p.id, p.real_name, p.username, p.dept_id, d.name AS dept_name,
              u.id AS user_id, u.feishu_open_id
         FROM person p
         LEFT JOIN department d ON d.id = p.dept_id AND d.org_id = $1
         LEFT JOIN LATERAL (
           SELECT u2.id, u2.feishu_open_id
             FROM icap_user u2
            WHERE u2.org_id = $1 AND u2.person_id = p.id AND u2.deleted_at IS NULL
            ORDER BY (u2.status = 'active') DESC, u2.id LIMIT 1
         ) u ON true
        WHERE p.dept_id IS NULL OR d.id IS NOT NULL
        ORDER BY d.name NULLS LAST, p.id`,
      [ORG_ID],
    );
    return rows.map((r) => {
      const dept = (r.dept_name as string) || '';
      const name = (r.real_name as string) || (r.username as string) || String(r.id);
      return {
        value: String(r.id),
        label: dept ? `${name}（${dept}）` : name,
        personId: Number(r.id),
        deptId: r.dept_id == null ? null : Number(r.dept_id),
        department: dept,
        name,
        feishuAccount: (r.feishu_open_id as string) || '',
        userId: r.user_id == null ? null : Number(r.user_id),
      };
    });
  }

  /** 系统中会签事项候选：approval_item 中全部未删除的会签事项（停用项标注「已停用」，供编辑回填）。 */
  async itemOptions(): Promise<{ value: string; label: string }[]> {
    const { rows } = await appPool.query(
      `SELECT id, name, enabled FROM approval_item
        WHERE org_id=$1 AND kind='countersign' AND deleted_at IS NULL
        ORDER BY enabled DESC, id`,
      [ORG_ID],
    );
    return rows.map((r) => ({ value: String(r.id), label: r.enabled === true ? String(r.name) : `${r.name}（已停用）` }));
  }

  /** M6-10 会签人候选池：M9-11 本页已启用登记人员去重（label「部门 · 姓名」，不分系统内外）。 */
  async candidates(): Promise<Record<string, unknown>[]> {
    const { rows } = await appPool.query(
      `SELECT DISTINCT p.id AS person_id, p.real_name, d.name AS dept_name,
              (SELECT u.feishu_open_id FROM icap_user u
                WHERE u.org_id=$1 AND u.person_id=p.id AND u.deleted_at IS NULL
                ORDER BY (u.status='active') DESC, u.id LIMIT 1) AS feishu_open_id
         FROM quotation_signer s
         JOIN person p ON p.id = s.person_id
         LEFT JOIN department d ON d.id = p.dept_id
        WHERE s.org_id=$1 AND s.deleted_at IS NULL AND s.enabled = true AND s.person_id IS NOT NULL
        ORDER BY p.real_name, p.id`,
      [ORG_ID],
    );
    return rows.map((r) => {
      const dept = (r.dept_name as string) || '未分配部门';
      const name = (r.real_name as string) || String(r.person_id);
      return {
        value: String(r.person_id),
        label: `${dept} · ${name}`,
        personId: Number(r.person_id),
        department: dept,
        name,
        feishuAccount: (r.feishu_open_id as string) || '',
      };
    });
  }

  /** 系统内会签账号下拉候选：保留给 M6-10 委托表单等既有调用（编号 · 部门 · 人名）。 */
  async userOptions(): Promise<{ value: string; label: string; department: string; name: string; username: string }[]> {
    const { rows } = await appPool.query(
      `SELECT u.id, u.username, u.display_name, COALESCE(d.name, '') AS dept
         FROM icap_user u
         LEFT JOIN person p ON p.id = u.person_id
         LEFT JOIN department d ON d.id = p.dept_id AND d.org_id = u.org_id
        WHERE u.org_id=$1 AND u.deleted_at IS NULL AND u.status='active'
        ORDER BY u.id`,
      [ORG_ID],
    );
    return rows.map((r) => {
      const dept = (r.dept as string) || '未分配部门';
      const name = (r.display_name as string) || (r.username as string);
      return { value: String(r.id), label: `${r.id} · ${dept} · ${name}`, department: (r.dept as string) || '', name, username: r.username as string };
    });
  }

  async #resolvePerson(raw: unknown): Promise<ResolvedPerson> {
    const pid = Number(raw);
    if (!Number.isInteger(pid) || pid <= 0) throw new BadRequestException('请从人员列表选择姓名');
    const { rows } = await appPool.query(
      `SELECT p.id, p.real_name, p.username, p.dept_id, d.name AS dept_name,
              u.id AS user_id, u.feishu_open_id
         FROM person p
         LEFT JOIN department d ON d.id = p.dept_id AND d.org_id = $1
         LEFT JOIN LATERAL (
           SELECT u2.id, u2.feishu_open_id
             FROM icap_user u2
            WHERE u2.org_id = $1 AND u2.person_id = p.id AND u2.deleted_at IS NULL AND u2.status = 'active'
            ORDER BY u2.id LIMIT 1
         ) u ON true
        WHERE p.id = $2`,
      [ORG_ID, pid],
    );
    if (rows.length === 0) throw new BadRequestException('所选人员在人员档案中不存在，请重新选择');
    const r = rows[0];
    return {
      personId: Number(r.id),
      name: (r.real_name as string) || (r.username as string) || String(pid),
      deptId: r.dept_id == null ? null : Number(r.dept_id),
      department: (r.dept_name as string) || '',
      userId: r.user_id == null ? null : Number(r.user_id),
      feishuOpenId: (r.feishu_open_id as string) || null,
    };
  }

  async #resolveItem(raw: unknown): Promise<ResolvedItem> {
    const iid = Number(raw);
    if (!Number.isInteger(iid) || iid <= 0) throw new BadRequestException('请选择系统中的会签事项');
    const { rows } = await appPool.query(
      `SELECT id, name, enforcer_key FROM approval_item
        WHERE org_id=$1 AND id=$2 AND kind='countersign' AND deleted_at IS NULL`,
      [ORG_ID, iid],
    );
    if (rows.length === 0) throw new BadRequestException(`所选会签事项 ${String(raw)} 不存在或不是会签类事项`);
    const r = rows[0];
    return { itemId: Number(r.id), name: String(r.name), fn: deriveFunction({ name: String(r.name), enforcer_key: r.enforcer_key as string | null }) };
  }

  /** 新增会签人登记：支持一次为同一人员选择多个会签事项（每事项一行，同事项同人防重）。 */
  async create(input: SignerInput): Promise<{ items: Record<string, unknown>[] }> {
    const person = await this.#resolvePerson(input.personId);
    const rawIds = input.itemIds !== undefined ? input.itemIds : input.itemId !== undefined ? [input.itemId] : [];
    const uniqueIds = [...new Set((rawIds ?? []).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
    if (uniqueIds.length === 0) throw new BadRequestException('请选择至少一个系统中的会签事项');
    const feishu = normalizeAccount(input.feishuAccount);
    const enabled = input.enabled !== false;
    const note = input.note != null ? String(input.note).trim() || null : null;

    const out: Record<string, unknown>[] = [];
    for (const rawItemId of uniqueIds) {
      const item = await this.#resolveItem(rawItemId);
      try {
        const { rows } = await appPool.query(
          `INSERT INTO quotation_signer (org_id, "function", signer_kind, user_id, person_id, approval_item_id, department, signer_name, feishu_account, enabled, note)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [
            ORG_ID,
            item.fn,
            person.userId != null ? 'user' : 'external',
            person.userId,
            person.personId,
            item.itemId,
            person.department || null,
            person.name,
            feishu,
            enabled,
            note,
          ],
        );
        out.push(await this.#loadView(Number(rows[0].id)));
        if (this.feishu && enabled) {
          await this.feishu.notifyApprovalReminder(
            { userId: person.userId, personId: person.personId, feishuAccount: feishu },
            {
              title: `会签人登记提醒：您已登记为「${item.name}」会签人`,
              body: `${person.name} 您好，您已被登记为系统中「${item.name}」事项的会签人，后续相关事项进入会签环节时将优先通过本飞书账号提醒您。`,
              link: '/app/M9/signers',
            },
          );
        }
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw new ConflictException({ code: 'SIGNER_EXISTS', message: `「${person.name}」在会签事项「${item.name}」下已登记，请勿重复添加` });
        throw e;
      }
    }
    return { items: out };
  }

  /** 修改本页登记行：人员 / 会签事项 / 飞书账号 / 启停 / 说明均可改。 */
  async update(id: number, input: SignerInput): Promise<Record<string, unknown>> {
    const { rows: exist } = await appPool.query(`SELECT * FROM quotation_signer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (exist.length === 0) throw new NotFoundException(`会签人登记 ${id} 不存在`);
    const cur = exist[0];

    const person = await this.#resolvePerson(input.personId !== undefined ? input.personId : cur.person_id);
    const item = await this.#resolveItem(input.itemId !== undefined ? input.itemId : cur.approval_item_id);
    const feishu = normalizeAccount(input.feishuAccount !== undefined ? input.feishuAccount : cur.feishu_account);
    const enabled = input.enabled !== undefined ? input.enabled === true : cur.enabled === true;
    const note = input.note !== undefined ? String(input.note ?? '').trim() || null : (cur.note as string | null);

    try {
      await appPool.query(
        `UPDATE quotation_signer
            SET "function"=$3, signer_kind=$4, user_id=$5, person_id=$6, approval_item_id=$7,
                department=$8, signer_name=$9, feishu_account=$10, enabled=$11, note=$12
          WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
        [
          ORG_ID,
          id,
          item.fn,
          person.userId != null ? 'user' : 'external',
          person.userId,
          person.personId,
          item.itemId,
          person.department || null,
          person.name,
          feishu,
          enabled,
          note,
        ],
      );
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new ConflictException({ code: 'SIGNER_EXISTS', message: `「${person.name}」在会签事项「${item.name}」下已登记` });
      throw e;
    }
    if (this.feishu && enabled) {
      await this.feishu.notifyApprovalReminder(
        { userId: person.userId, personId: person.personId, feishuAccount: feishu },
        {
          title: `会签人登记提醒：您的「${item.name}」会签登记已更新生效`,
          body: `${person.name} 您好，您在「${item.name}」事项的会签人登记已更新并处于启用状态。`,
          link: '/app/M9/signers',
        },
      );
    }
    return await this.#loadView(id);
  }

  /** 软删本页登记行（仅影响本表登记，不影响 M6-10 授权同步行）。 */
  async remove(id: number): Promise<{ ok: boolean }> {
    const { rowCount } = await appPool.query(
      `UPDATE quotation_signer SET deleted_at=now() WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ORG_ID, id],
    );
    if (!rowCount) throw new NotFoundException(`会签人登记 ${id} 不存在`);
    return { ok: true };
  }

  async #loadView(id: number): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(`SELECT ${REGISTRY_SELECT} ${REGISTRY_FROM} WHERE s.org_id=$1 AND s.id=$2 AND s.deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`会签人登记 ${id} 不存在`);
    return toRegistryView(rows[0]);
  }
}

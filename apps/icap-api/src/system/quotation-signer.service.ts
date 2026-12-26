// 其他管理人员（M5-04，原「会签人管理」池化改造）：纯管理层人员池，人员统一从 person 表选择，
// 添加人员统一「先选部门 → 再选该部门下 person 有效人员」（飞书账号选填），不再按职能/会签事项区分；登记即自动开通/关联系统账号并赋 signer 角色。
// 定位：作为 M6-09「人员指定」（审批人 approver_person_ids / 会签人 signer_person_ids）的唯一候选池
//   （GET /system/signers/candidates 返回本池全部启用人员去重）；本页列表只展示人员池登记行，不再混入 M6-09 同步行。
// 兼容：底层复用 quotation_signer 表（纯池行 approval_item_id=NULL、function='legal' 仅占位满足 chk_qsig_function），
//   既有绑事项的 PI/报价会签登记行原样保留，PI/报价执行读取链本轮不改。写操作复用 setting:edit（仅 system_admin）。
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { appPool } from '@icap/db';
import { FeishuService } from '../feishu/feishu.service.js';
import { generateTempPassword, hashPassword } from '../auth/password.js';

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
    item_name: (row.item_name as string) || (row.approval_item_id == null ? '其他管理人员（人员池）' : `${positionLabel}会签`),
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

function normalizeOptionalAccount(v: unknown): string | null {
  const s = v == null ? '' : String(v).trim();
  if (!s) return null;
  if (s.length > 120) throw new BadRequestException('飞书账号过长（≤120 字）');
  return s;
}

@Injectable()
export class QuotationSignerService {
  constructor(@Optional() private readonly feishu?: FeishuService) {}

  /** 维护页列表（纯人员池）：本页 quotation_signer 登记行（含纯池行与历史绑事项行），不再混入 M6-09 授权/委托同步行。 */
  async listAll(): Promise<Record<string, unknown>[]> {
    const { rows } = await appPool.query(
      `SELECT ${REGISTRY_SELECT} ${REGISTRY_FROM}
        WHERE s.org_id=$1 AND s.deleted_at IS NULL
        ORDER BY s.id`,
      [ORG_ID],
    );
    return rows.map(toRegistryView);
  }

  /** person 候选（有效人员 status=1，含部门、关联账号飞书 open_id 与在池标记）：供 M5-04 添加表单先选部门再选人员。
   *  in_pool 与 listAll / candidates 同口径：凡本 org 未删除的 quotation_signer 登记行（含历史绑事项行）均算已在池，避免列表已有人再次进候选。 */
  async personOptions(): Promise<Record<string, unknown>[]> {
    const { rows } = await appPool.query(
      `SELECT p.id, p.real_name, p.username, p.dept_id, d.name AS dept_name,
              u.id AS user_id, u.feishu_open_id,
              EXISTS (
                SELECT 1 FROM quotation_signer s
                 WHERE s.org_id = $1 AND s.person_id = p.id AND s.deleted_at IS NULL
              ) AS in_pool
         FROM person p
         LEFT JOIN department d ON d.id = p.dept_id AND d.org_id = $1
         LEFT JOIN LATERAL (
           SELECT u2.id, u2.feishu_open_id
             FROM icap_user u2
            WHERE u2.org_id = $1 AND u2.person_id = p.id AND u2.deleted_at IS NULL
            ORDER BY (u2.status = 'active') DESC, u2.id LIMIT 1
         ) u ON true
        WHERE p.status = 1 AND (p.dept_id IS NULL OR d.id IS NOT NULL)
        ORDER BY d.name NULLS LAST, p.id`,
      [ORG_ID],
    );
    return rows.map((r) => {
      const dept = (r.dept_name as string) || '';
      const name = String(r.real_name ?? '').trim() || (r.username as string) || String(r.id);
      return {
        value: String(r.id),
        label: dept ? `${name}（${dept}）` : name,
        personId: Number(r.id),
        deptId: r.dept_id == null ? null : Number(r.dept_id),
        department: dept,
        name,
        feishuAccount: (r.feishu_open_id as string) || '',
        userId: r.user_id == null ? null : Number(r.user_id),
        inPool: r.in_pool === true,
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

  /** M6-09 会签人候选池：M5-04 本页已启用登记人员去重（label「部门 · 姓名」，含 deptId 供前端先选部门再选人员，不分系统内外）。 */
  async candidates(): Promise<Record<string, unknown>[]> {
    const { rows } = await appPool.query(
      `SELECT DISTINCT p.id AS person_id, p.real_name, p.dept_id, d.name AS dept_name,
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
        deptId: r.dept_id == null ? 0 : Number(r.dept_id),
        department: dept,
        name,
        feishuAccount: (r.feishu_open_id as string) || '',
      };
    });
  }

  /** 系统内启用账号下拉候选：供 M6-09 委托表单、直属上级、飞书选人 等统一「先选部门再选人员」（登录态可读）。 */
  async userOptions(): Promise<{ value: string; label: string; deptId: number; department: string; name: string; username: string }[]> {
    const { rows } = await appPool.query(
      `SELECT u.id, u.username, u.display_name, COALESCE(d.id, 0)::int AS dept_id, COALESCE(d.name, '') AS dept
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
      return { value: String(r.id), label: `${name}（${dept}）`, deptId: Number(r.dept_id ?? 0), department: dept, name, username: r.username as string };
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

  /**
   * 保障会签人的系统账号（0080 纳入系统内）：
   *   ① person 已关联启用账号 → 直接复用；② 否则新建 icap_user（临时口令、首登强制改密）；
   *   无论哪种，均补授 signer 角色（ON CONFLICT 幂等），使其持有 countersign:decide 可在 M1-04 处理待会签。
   */
  async #ensureSignerAccount(person: ResolvedPerson): Promise<{ userId: number; username: string | null; tempPassword: string | null }> {
    const grantSigner = async (userId: number): Promise<void> => {
      await appPool.query(
        `INSERT INTO icap_user_role (org_id, user_id, role_code) VALUES ($1,$2,'signer')
         ON CONFLICT (org_id, user_id, role_code) DO NOTHING`,
        [ORG_ID, userId],
      );
    };
    if (person.userId != null) {
      await grantSigner(person.userId);
      return { userId: person.userId, username: null, tempPassword: null };
    }
    // 无启用账号：若已有未删除的历史账号（disabled）则复用，避免重复开号
    const { rows: exist } = await appPool.query(
      `SELECT id, username FROM icap_user WHERE org_id=$1 AND person_id=$2 AND deleted_at IS NULL ORDER BY id LIMIT 1`,
      [ORG_ID, person.personId],
    );
    if (exist.length > 0) {
      const userId = Number(exist[0].id);
      await appPool.query(`UPDATE icap_user SET status='active', must_change_password=true, updated_at=now() WHERE org_id=$1 AND id=$2`, [ORG_ID, userId]);
      await grantSigner(userId);
      return { userId, username: String(exist[0].username), tempPassword: null };
    }
    // 全新开号：用户名 signer_<personId>（冲突则加时间短后缀），随机临时口令仅回显一次
    let username = `signer_${person.personId}`;
    const { rows: clash } = await appPool.query(`SELECT 1 FROM icap_user WHERE org_id=$1 AND username=$2 LIMIT 1`, [ORG_ID, username]);
    if (clash.length > 0) username = `signer_${person.personId}_${Date.now().toString(36).slice(-4)}`;
    const tempPassword = generateTempPassword(8);
    const { hash, algo } = await hashPassword(tempPassword);
    const { rows: ins } = await appPool.query(
      `INSERT INTO icap_user (org_id, person_id, username, display_name, feishu_open_id, password_hash, hash_algo, must_change_password, status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,true,'active') RETURNING id`,
      [ORG_ID, person.personId, username, person.name, person.feishuOpenId, hash, algo],
    );
    const userId = Number(ins[0].id);
    await grantSigner(userId);
    return { userId, username, tempPassword };
  }

  /** 新增管理层人员登记（0082 纯人员池）：不绑会签事项时写 1 行通用池行；传了 itemIds 则按事项多行（历史兼容）。 */
  async create(input: SignerInput): Promise<{ items: Record<string, unknown>[] }> {
    const person = await this.#resolvePerson(input.personId);
    const rawIds = input.itemIds !== undefined ? input.itemIds : input.itemId !== undefined ? [input.itemId] : [];
    const uniqueIds = [...new Set((rawIds ?? []).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
    const isPoolOnly = uniqueIds.length === 0;
    // 纯人员池行：飞书账号选填（提醒回落账号绑定飞书 / person.email）；历史绑事项行仍要求飞书账号
    const feishu = isPoolOnly ? normalizeOptionalAccount(input.feishuAccount) : normalizeAccount(input.feishuAccount);
    const enabled = input.enabled !== false;
    const note = input.note != null ? String(input.note).trim() || null : null;
    if (isPoolOnly) {
      // 开号前先查重，避免重复添加被拒时已先开出新系统账号；口径同列表：该人员已有任意未删登记行即视为已在池
      const dup = await appPool.query(
        `SELECT 1 FROM quotation_signer WHERE org_id=$1 AND person_id=$2 AND deleted_at IS NULL LIMIT 1`,
        [ORG_ID, person.personId],
      );
      if (dup.rows.length > 0) throw new ConflictException({ code: 'SIGNER_EXISTS', message: `「${person.name}」已在管理人员池中，请勿重复添加` });
    }
    // 纳入系统内：保障/开通系统账号并赋 signer 角色（首行开号后后续行复用 person 关联账号）
    const account = await this.#ensureSignerAccount(person);
    const signerUserId = account.userId;

    const out: Record<string, unknown>[] = [];
    if (uniqueIds.length === 0) {
      // 纯人员池行：不绑事项（function 仅占位满足 chk_qsig_function，页面与候选池均不按职能使用）
      try {
        const { rows } = await appPool.query(
          `INSERT INTO quotation_signer (org_id, "function", signer_kind, user_id, person_id, approval_item_id, department, signer_name, feishu_account, enabled, note)
            VALUES ($1,'legal','user',$2,$3,NULL,$4,$5,$6,$7,$8) RETURNING id`,
          [ORG_ID, signerUserId, person.personId, person.department || null, person.name, feishu, enabled, note],
        );
        out.push(await this.#loadView(Number(rows[0].id)));
        if (this.feishu && enabled) {
          await this.feishu.notifyApprovalReminder(
            { userId: signerUserId, personId: person.personId, feishuAccount: feishu },
            {
              title: '管理人员登记提醒：您已加入其他管理人员池',
              body: `${person.name} 您好，您已登记为「其他管理人员」（M5-04）人员池成员，相关审批/会签提醒将通过飞书发送。`,
              link: '/app/M1/signer-workbench',
            },
          );
        }
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw new ConflictException({ code: 'SIGNER_EXISTS', message: `「${person.name}」已在管理人员池中，请勿重复添加` });
        throw e;
      }
    }
    for (const rawItemId of uniqueIds) {
      const item = await this.#resolveItem(rawItemId);
      try {
        const { rows } = await appPool.query(
          `INSERT INTO quotation_signer (org_id, "function", signer_kind, user_id, person_id, approval_item_id, department, signer_name, feishu_account, enabled, note)
            VALUES ($1,$2,'user',$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [
            ORG_ID,
            item.fn,
            signerUserId,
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
            { userId: signerUserId, personId: person.personId, feishuAccount: feishu },
            {
              title: `会签人登记提醒：您已登记为「${item.name}」会签人`,
              body: `${person.name} 您好，您已被登记为系统中「${item.name}」事项的会签人，后续相关会签请登录系统「会签工作台」处理。`,
              link: '/app/M1/signer-workbench',
            },
          );
        }
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw new ConflictException({ code: 'SIGNER_EXISTS', message: `「${person.name}」在会签事项「${item.name}」下已登记，请勿重复添加` });
        throw e;
      }
    }
    return {
      items: account.tempPassword
        ? out.map((o) => ({ ...o, signer_username: account.username, temp_password: account.tempPassword }))
        : account.username
          ? out.map((o) => ({ ...o, signer_username: account.username }))
          : out,
    };
  }

  /** 修改本页登记行：人员 / 会签事项 / 飞书账号 / 启停 / 说明均可改。 */
  async update(id: number, input: SignerInput): Promise<Record<string, unknown>> {
    const { rows: exist } = await appPool.query(`SELECT * FROM quotation_signer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (exist.length === 0) throw new NotFoundException(`会签人登记 ${id} 不存在`);
    const cur = exist[0];

    const person = await this.#resolvePerson(input.personId !== undefined ? input.personId : cur.person_id);
    const itemIdRaw = input.itemId !== undefined ? input.itemId : cur.approval_item_id;
    // 纯池行（approval_item_id 为 NULL）或未传 itemId 的池行编辑：保持不绑事项；有事项行沿用原事项校验
    let itemFn: SignerFunctionRow = (cur.function as SignerFunctionRow) in SIGNER_FUNCTION_LABELS ? (cur.function as SignerFunctionRow) : 'legal';
    let itemId: number | null = null;
    let itemLabel = '其他管理人员';
    if (itemIdRaw != null && Number(itemIdRaw) > 0) {
      const item = await this.#resolveItem(itemIdRaw);
      itemFn = item.fn;
      itemId = item.itemId;
      itemLabel = item.name;
    }
    // 本页修改同样不允许把别人改成池内已存在的人（排除本行自身）
    const dup = await appPool.query(
      `SELECT 1 FROM quotation_signer WHERE org_id=$1 AND person_id=$2 AND id <> $3 AND deleted_at IS NULL LIMIT 1`,
      [ORG_ID, person.personId, id],
    );
    if (dup.rows.length > 0) throw new ConflictException({ code: 'SIGNER_EXISTS', message: `「${person.name}」已在管理人员池中，请勿重复指定` });
    const rawFeishu = input.feishuAccount !== undefined ? input.feishuAccount : cur.feishu_account;
    const feishu = normalizeOptionalAccount(rawFeishu); // M5-04 修改弹窗飞书账号统一选填
    const enabled = input.enabled !== undefined ? input.enabled === true : cur.enabled === true;
    const note = input.note !== undefined ? String(input.note ?? '').trim() || null : (cur.note as string | null);
    // 纳入系统内：保障/开通账号并赋 signer 角色
    const account = await this.#ensureSignerAccount(person);

    try {
      await appPool.query(
        `UPDATE quotation_signer
            SET "function"=$3, signer_kind='user', user_id=$4, person_id=$5, approval_item_id=$6,
                department=$7, signer_name=$8, feishu_account=$9, enabled=$10, note=$11
          WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
        [
          ORG_ID,
          id,
          itemFn,
          account.userId,
          person.personId,
          itemId,
          person.department || null,
          person.name,
          feishu,
          enabled,
          note,
        ],
      );
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new ConflictException({ code: 'SIGNER_EXISTS', message: `「${person.name}」${itemId ? `在事项「${itemLabel}」下` : '在管理人员池中'}已登记` });
      throw e;
    }
    if (this.feishu && enabled) {
      await this.feishu.notifyApprovalReminder(
        { userId: account.userId, personId: person.personId, feishuAccount: feishu },
        {
          title: itemId ? `会签人登记提醒：您的「${itemLabel}」会签登记已更新生效` : '管理人员登记提醒：您的管理人员登记已更新',
          body: `${person.name} 您好，您在「${itemLabel}」的登记已更新并处于启用状态，可登录系统「会签工作台」处理待会签。`,
          link: '/app/M1/signer-workbench',
        },
      );
    }
    return await this.#loadView(id);
  }

  /** 软删本页登记行（仅影响本表登记，不影响 M6-09 授权同步行）。 */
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

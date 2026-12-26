// 审批与委托规则服务（M6-09）：approval_item 台账的读、添加事项、登记委托与修改。
// 纯判定逻辑（类型值域、四要素校验、委托状态与「委托状态」列推导）在 @icap/domain/approval，本层只管取数、落库与存在性核对。
// 权限口径（用户 2026-12-21 定）：全部人员可读（控制器 GET 不挂能力点，登录态即可）；
//   写操作挂既有 rule:edit（部门经理及以上 + 治理层/系统管理员），不新增能力点；每次写留 agent_audit_event。
// 纪律：入参账号 id 一律 icap_user(id)；参数不合法→400，重名/重复委托→409；委托行名称由锚定事项自动命名。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { FeishuService } from '../feishu/feishu.service.js';
import { appPool } from '@icap/db';
import { approvalDelegText, delegationState, ENFORCER_KEYS, ENFORCER_SPECS, enforcerSpecOf, GATE_ACTION_LABELS_CN, isEnforcerKey, isStopAllowed, normalizeEnforcerDefinition, parseUntilDate, readEnforcerDefinition, toRulesJson, validateApprovalItem, type ApprovalItemInput } from '@icap/domain';
import { randomUUID } from 'node:crypto';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

const KIND_CN: Record<string, string> = { approval: '审批', countersign: '会签', delegation: '委托' };
const DELEG_STATE_CN: Record<string, string> = { active: '生效中', expired: '已过期', revoked: '已撤销' };
// 执行点关联键中文（M6-09 列表「执行点关联」列展示；值域同 @icap/domain ENFORCER_KEYS 23 项）。
const ENFORCER_CN: Record<string, string> = {
  'quotation.tier': '报价档位判定',
  'risk_gate.change': '风控阈值变更',
  'sg_rule.change': '境外规则变更',
  'draft.review': '草稿审定',
  'inquiry.adjudicate': '有效询盘改判',
  'diligence.review': '背调复核',
  'escalation.chain': '提交上级',
  'sea.recycle_confirm': '公海回收确认',
  'won.confirm': '成交确认',
  'send.override': '越归属发件例外',
  'quotation.countersign.finance': '报价财务会签',
  'quotation.countersign.product': '报价产品会签',
  'compliance.block_manual': '合规拦截转人工',
  'pia.joint_sign': 'PIA 会签',
  'sg_rule.countersign': '境外规则会签',
  'pi.countersign': 'PI会签',
  'restricted.release.approval': '受限对象放行',
  'price.term.countersign': '汇率与贸易条款会签',
  'quote.extend.approval': '报价延期与折让特批',
  'sample.cost.approval': '样品费用审批',
  'sample.fail.review': '样品失败回退确认',
  'contract.countersign': '销售合同会签',
  'credit.grant.approval': '客户授信审批',
};
function enforcerText(key: unknown): string {
  return key ? (ENFORCER_CN[String(key)] ?? String(key)) : '—';
}

/** rulesJson 入参解析：字符串→JSON.parse（空串视为 null＝用词表缺省）；已是对象/null 原样。 */
function parseRulesInput(v: unknown): { ok: true; value: unknown } | { ok: false; message: string } {
  if (v == null) return { ok: true, value: null };
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return { ok: true, value: null };
    try {
      return { ok: true, value: JSON.parse(s) };
    } catch {
      return { ok: false, message: '执行定义不是合法 JSON，请检查格式（留空＝用词表缺省）' };
    }
  }
  return { ok: true, value: v };
}

/**
 * 行→结构化执行定义词表视图（0072，供前端「修改」弹窗按执行点动态渲染类型化触发+动作枚举）。
 * 无执行点返回 null；当前值从库中 rules 读出（非法/缺省回词表默认）。
 */
function enforcerSpecView(row: Record<string, unknown>): Record<string, unknown> | null {
  const key = (row.enforcer_key as string | null) ?? null;
  const spec = enforcerSpecOf(key);
  if (!spec) return null;
  const def = readEnforcerDefinition(key, row.rules);
  const whenVals = (def?.when ?? {}) as Record<string, unknown>;
  const thenVal = def?.then ?? spec.thenDefault;
  return {
    key: spec.key,
    label: spec.label,
    kind: spec.kind,
    mandatory: spec.mandatory,
    locked_then: spec.lockedThen,
    note: spec.note,
    when: spec.when.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      options: f.options ?? null,
      labels: f.labels ?? null,
      min: f.min ?? null,
      max: f.max ?? null,
      fixed: f.fixed === true,
      value: whenVals[f.key] ?? null,
    })),
    then_options: spec.thenOptions.map((a) => ({ value: a, label: GATE_ACTION_LABELS_CN[a] ?? a })),
    then: thenVal,
    then_label: GATE_ACTION_LABELS_CN[thenVal] ?? thenVal,
  };
}

/** 列表行 → 前端可读形态：委托状态列（未设委托「—」）、状态中文、来源标记全部服务端拼好。 */
function toView(row: Record<string, unknown>): Record<string, unknown> {
  const kind = String(row.kind);
  if (kind === 'delegation') {
    const st = delegationState({ enabled: row.enabled === true, untilAt: (row.until_at as Date | null) ?? null });
    return {
      id: Number(row.id),
      kind,
      kind_cn: KIND_CN[kind] ?? kind,
      name: `${row.target_name ?? `事项 #${row.target_item_id}`}（委托）`,
      target_item_id: Number(row.target_item_id),
      target_name: row.target_name ?? null,
      trigger_desc: row.reason ?? null,
      chain_desc: `${row.delegator_name ?? '?'} → ${row.delegatee_name ?? '?'} 代行`,
      exec_note: null,
      signer_person_ids: [],
      signer_names: '—',
      stage: null,
      approver_person_ids: [],
      approver_names: '—',
      deleg_text: st === 'active' ? `${DELEG_STATE_CN.active}（至 ${row.until_text ?? '长期'}）` : DELEG_STATE_CN[st],
      state: st,
      state_text: st === 'revoked' ? '已撤销' : row.enabled === true ? '启用' : '停用',
      source: 'manual',
      source_cn: '手工登记',
      delegator_id: row.delegator_id == null ? null : Number(row.delegator_id),
      delegatee_id: row.delegatee_id == null ? null : Number(row.delegatee_id),
      delegator_name: row.delegator_name ?? null,
      delegatee_name: row.delegatee_name ?? null,
      reason: row.reason ?? null,
      until_text: row.until_text ?? '长期',
      until_date: row.until_at ? String(row.until_text ?? '') : '',
      note: row.note ?? null,
      enabled: row.enabled === true,
      builtin: false,
      // 0071 并表/新口径：委托生效范围（send.override 按客户）与锚定事项的执行点关联键
      ref_type: (row.ref_type as string | null) ?? null,
      ref_id: row.ref_id == null ? null : Number(row.ref_id),
      target_enforcer_key: row.target_enforcer_key ?? null,
      enforcer_text: enforcerText(row.target_enforcer_key),
      scope_text: row.ref_type ? `客户 #${row.ref_id}` : '全局',
      created_by_name: row.created_by_name ?? null,
      updated_at: row.updated_at,
    };
  }
  const names = String(row.delegated_names ?? '').split('、').filter((s) => s !== '');
  const eSpec = enforcerSpecView(row);
  return {
    id: Number(row.id),
    kind,
    kind_cn: KIND_CN[kind] ?? kind,
    name: row.name,
    target_item_id: null,
    trigger_desc: row.trigger_desc ?? null,
    chain_desc: row.chain_desc ?? null,
    exec_note: row.exec_note ?? null,
    stage: (row.stage as string | null) ?? null,
    signer_person_ids: Array.isArray(row.signer_person_ids) ? (row.signer_person_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0) : [],
    signer_names: (row.signer_names as string | null) || '—',
    approver_person_ids: Array.isArray(row.approver_person_ids) ? (row.approver_person_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0) : [],
    approver_names: (row.approver_names as string | null) || '—',
    // 用户口径：所有事项均可委托；未设置委托的行委托状态显示「—」；列表「委托」列只展示受托人姓名
    deleg_text: approvalDelegText(names),
    deleg_names: names.length > 0 ? [...new Set(names)].join('、') : '—',
    delegation_ids: Array.isArray(row.active_delegation_ids) ? (row.active_delegation_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0) : [],
    state: row.enabled === true ? 'active' : 'inactive',
    state_text: row.enabled === true ? '启用' : '停用',
    source: row.builtin === true ? 'builtin' : 'manual',
    source_cn: row.builtin === true ? '系统内置' : '手工登记',
    note: row.note ?? null,
    enabled: row.enabled === true,
    builtin: row.builtin === true,
    // 唯一定义入口（0071）：执行点关联键只读展示；mandatory 行前端锁死停用开关；rules 序列化供 textarea 编辑
    enforcer_key: row.enforcer_key ?? null,
    enforcer_text: enforcerText(row.enforcer_key),
    mandatory: row.mandatory === true,
    rules: row.rules ?? null,
    rules_text: row.rules ? JSON.stringify(row.rules, null, 2) : '',
    // 0072：把该执行点的受治理词表（类型化触发字段 + 动作枚举 + 铁律锁定）随行下发，前端据此动态渲染结构化表单
    enforcer_spec: eSpec,
    // 列表「执行动作」列（中文）：从结构化定义 then 派生；无执行点行显「—」
    action_text: (eSpec?.then_label as string | undefined) ?? '—',
    created_by_name: row.created_by_name ?? null,
    updated_at: row.updated_at,
  };
}

const SELECT_COLS = `a.id, a.kind, a.name, a.stage, a.trigger_desc, a.chain_desc, a.exec_note,
  a.target_item_id, a.delegator_id, a.delegatee_id, a.reason, a.until_at, a.enabled, a.builtin, a.note,
  a.enforcer_key, a.mandatory, a.rules, a.ref_type, a.ref_id, a.signer_person_ids, a.approver_person_ids,
  a.created_by, a.created_at, a.updated_at,
  (SELECT string_agg(p.real_name, '、' ORDER BY p.id)
     FROM jsonb_array_elements_text(COALESCE(a.signer_person_ids, '[]'::jsonb)) AS sp(pid)
     JOIN person p ON p.id = sp.pid::int) AS signer_names,
  (SELECT string_agg(p.real_name, '、' ORDER BY p.id)
     FROM jsonb_array_elements_text(COALESCE(a.approver_person_ids, '[]'::jsonb)) AS ap(pid)
     JOIN person p ON p.id = ap.pid::int) AS approver_names,
  COALESCE(to_char(a.until_at, 'YYYY-MM-DD'), '长期') AS until_text,
  COALESCE(gu.display_name, gu.username) AS delegator_name,
  COALESCE(du.display_name, du.username) AS delegatee_name,
  COALESCE(cu.display_name, cu.username) AS created_by_name,
  t.name AS target_name,
  t.enforcer_key AS target_enforcer_key,
  CASE WHEN a.kind <> 'delegation' THEN (
    SELECT string_agg(DISTINCT COALESCE(d2u.display_name, d2u.username), '、')
      FROM approval_item d2
      LEFT JOIN icap_user d2u ON d2u.org_id = d2.org_id AND d2u.id = d2.delegatee_id AND d2u.deleted_at IS NULL
     WHERE d2.org_id = a.org_id AND d2.kind = 'delegation' AND d2.enabled AND d2.deleted_at IS NULL
       AND d2.target_item_id = a.id AND (d2.until_at IS NULL OR d2.until_at >= now())
  ) END AS delegated_names,
  CASE WHEN a.kind <> 'delegation' THEN (
    SELECT array_agg(d3.id ORDER BY d3.id)
      FROM approval_item d3
     WHERE d3.org_id = a.org_id AND d3.kind = 'delegation' AND d3.enabled AND d3.deleted_at IS NULL
       AND d3.target_item_id = a.id AND (d3.until_at IS NULL OR d3.until_at >= now())
  ) END AS active_delegation_ids`;

const SELECT_FROM = `FROM approval_item a
  LEFT JOIN icap_user du ON du.org_id = a.org_id AND du.id = a.delegatee_id AND du.deleted_at IS NULL
  LEFT JOIN icap_user gu ON gu.org_id = a.org_id AND gu.id = a.delegator_id AND gu.deleted_at IS NULL
  LEFT JOIN icap_user cu ON cu.org_id = a.org_id AND cu.id = a.created_by AND cu.deleted_at IS NULL
  LEFT JOIN approval_item t ON t.org_id = a.org_id AND t.id = a.target_item_id AND t.deleted_at IS NULL`;

const KIND_ORDER = `CASE a.kind WHEN 'approval' THEN 0 WHEN 'countersign' THEN 1 ELSE 2 END`;

@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);

  constructor(@Optional() private readonly feishu?: FeishuService) {}

  /** 台账列表：审批 → 会签 → 委托三段，段内置顶内置行，按最近变更倒序；含已停用/已撤销行（留痕可查）。 */
  async list(opts: { kind?: string; q?: string; limit?: number } = {}): Promise<Record<string, unknown>[]> {
    const params: unknown[] = [ORG_ID];
    const where = ['a.org_id=$1', 'a.deleted_at IS NULL'];
    if (opts.kind) {
      params.push(opts.kind);
      where.push(`a.kind=$${params.length}`);
    }
    if (opts.q) {
      params.push(`%${opts.q}%`);
      const p = `$${params.length}`;
      where.push(`(a.name ILIKE ${p} OR COALESCE(a.trigger_desc,'') ILIKE ${p} OR COALESCE(a.chain_desc,'') ILIKE ${p} OR COALESCE(a.reason,'') ILIKE ${p}
        OR COALESCE(du.display_name, du.username, '') ILIKE ${p} OR COALESCE(gu.display_name, gu.username, '') ILIKE ${p})`);
    }
    params.push(Math.min(opts.limit ?? 300, 500));
    const { rows } = await appPool.query(
      `SELECT ${SELECT_COLS} ${SELECT_FROM} WHERE ${where.join(' AND ')}
        ORDER BY ${KIND_ORDER}, a.builtin DESC, a.updated_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows.map(toView);
  }

  /** 委托表单的锚定事项候选：全部启用中的审批/会签事项（登录态可读，不挂能力点）。 */
  async options(): Promise<{ value: number; label: string }[]> {
    const { rows } = await appPool.query(
      `SELECT a.id, a.kind, a.name FROM approval_item a
        WHERE a.org_id=$1 AND a.deleted_at IS NULL AND a.kind <> 'delegation' AND a.enabled
        ORDER BY ${KIND_ORDER}, a.name`,
      [ORG_ID],
    );
    return rows.map((r: { id: number; kind: string; name: string }) => ({ value: Number(r.id), label: `${KIND_CN[r.kind] ?? r.kind}·${r.name}` }));
  }

  /** 可绑定的执行点候选（0072：新建审批/会签行必须绑执行点）：列出全部已接线执行点（带中文名 + kind）；前端按事项类型联动过滤，审批/会签不同时展示。对已被内置行占用的标注「已内置」，选中后后端仍拒 409 并提示改用行内「修改」。 */
  async enforcerCandidates(): Promise<{ value: string; label: string; kind: string }[]> {
    const { rows } = await appPool.query(
      `SELECT enforcer_key FROM approval_item WHERE org_id=$1 AND deleted_at IS NULL AND enforcer_key IS NOT NULL`,
      [ORG_ID],
    );
    const used = new Set(rows.map((r: { enforcer_key: string }) => String(r.enforcer_key)));
    return ENFORCER_KEYS.map((k) => ({ value: k, kind: ENFORCER_SPECS[k].kind, label: `${ENFORCER_SPECS[k].label}${used.has(k) ? '（已内置，请行内修改）' : ''}` }));
  }

  async #loadRaw(id: number): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(`SELECT ${SELECT_COLS} ${SELECT_FROM} WHERE a.org_id=$1 AND a.id=$2 AND a.deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`审批与委托事项 ${id} 不存在或已删除`);
    return rows[0] as Record<string, unknown>;
  }

  /** 详情：本行完整字段 + （审批/会签行）挂在它上面的委托清单。 */
  async detail(id: number): Promise<Record<string, unknown>> {
    const raw = await this.#loadRaw(id);
    const view = toView(raw);
    if (String(raw.kind) !== 'delegation') {
      const { rows } = await appPool.query(
        `SELECT ${SELECT_COLS} ${SELECT_FROM} WHERE a.org_id=$1 AND a.kind='delegation' AND a.target_item_id=$2 AND a.deleted_at IS NULL ORDER BY a.updated_at DESC`,
        [ORG_ID, id],
      );
      view.delegations = rows.map(toView);
    }
    return view;
  }

  /** 会签人 person.id 数组校验与去重：元素须为 person 表中存在的人员编号。 */
  async #validateSignerPersonIds(raw: unknown): Promise<number[]> {
    if (!Array.isArray(raw)) throw new BadRequestException('会签人须为人员编号数组');
    const ids = [...new Set(raw.map((x) => Number(x)))];
    if (ids.some((n) => !Number.isInteger(n) || n <= 0)) throw new BadRequestException('会签人人员编号不合法');
    if (ids.length === 0) return [];
    const { rows } = await appPool.query(`SELECT id FROM person WHERE id = ANY($1::int[])`, [ids]);
    if (rows.length !== ids.length) throw new BadRequestException('所选会签人中有人员不在人员档案中，请重新从下拉选择');
    return ids;
  }

  /** 审批人 person.id 数组校验与去重（0082：仅台账，不回写执行链鉴权）。 */
  async #validateApproverPersonIds(raw: unknown): Promise<number[]> {
    if (!Array.isArray(raw)) throw new BadRequestException('审批人须为人员编号数组');
    const ids = [...new Set(raw.map((x) => Number(x)))];
    if (ids.some((n) => !Number.isInteger(n) || n <= 0)) throw new BadRequestException('审批人人员编号不合法');
    if (ids.length === 0) return [];
    const { rows } = await appPool.query(`SELECT id FROM person WHERE id = ANY($1::int[])`, [ids]);
    if (rows.length !== ids.length) throw new BadRequestException('所选审批人中有人员不在人员档案中，请重新从下拉选择');
    return ids;
  }

  /** 账号合法性：存在、未删、启用（口径与委托登记（现 M6-09 台账）一致）；personId 供成交确认受托代行校验。 */
  async #resolveUser(userId: number): Promise<{ id: number; name: string; personId: number | null; active: boolean } | null> {
    const { rows } = await appPool.query(`SELECT id, username, display_name, person_id, status FROM icap_user WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, userId]);
    if (rows.length === 0) return null;
    const r = rows[0] as { id: number; username: string; display_name: string | null; person_id: number | null; status: string };
    return { id: Number(r.id), name: r.display_name ?? r.username, personId: r.person_id == null ? null : Number(r.person_id), active: r.status === 'active' };
  }

  /** 添加事项 / 登记委托：domain 校验 + 锚定事项与账号存在性核对，保存即生效并留审计。 */
  async create(raw: Omit<ApprovalItemInput, 'kind'> & { kind?: string | null }, actorUserId: number): Promise<Record<string, unknown>> {
    // 委托表单不显式传 kind：锚定了事项而缺省类型时按委托行推断（事项不写死，用户 2026-12-21 定）；
    // 两者皆缺 → validateApprovalItem 会以「未知事项类型」拒绝，不静默兜底成审批。
    const kind = String(raw.kind ?? '').trim() || (raw.targetItemId != null && raw.targetItemId !== '' ? 'delegation' : '');
    // 0082 用户定：审批/会签事项全部系统内置，不再开放新增入口（后端硬拦兜底），只在列表行内修改；仅委托行可登记。
    if (kind !== 'delegation') throw new BadRequestException('审批/会签事项全部系统内置，不支持新增；请在列表中对现有事项行内修改');
    const check = validateApprovalItem({ ...raw, kind });
    if (!check.ok) throw new BadRequestException(check.message);
    const v = check.value;

    let name = v.name;
    let refType: string | null = null;
    let refId: number | null = null;
    let targetEnforcer: string | null = null;
    let newEnforcerKey: string | null = null;
    let newRules: Record<string, unknown> | null = null;
    if (v.kind === 'delegation') {
      const { rows } = await appPool.query(`SELECT id, kind, name, enabled, enforcer_key FROM approval_item WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, v.targetItemId]);
      if (rows.length === 0) throw new BadRequestException(`被委托的事项 ${v.targetItemId} 不存在，请先添加该审批/会签事项`);
      const target = rows[0] as { kind: string; name: string; enabled: boolean; enforcer_key: string | null };
      if (target.kind === 'delegation') throw new BadRequestException('委托不能再挂委托（只能锚定审批 / 会签事项）');
      if (!target.enabled) throw new BadRequestException(`事项「${target.name}」已停用，停用事项不接受新增委托`);
      name = target.name;
      targetEnforcer = target.enforcer_key;

      // 委托生效范围（0071 承接原事件委托页 send_auth 口径）：越归属发件必须锚定具体客户，其余事项全局生效
      const refTypeRaw = String((raw as { refType?: unknown }).refType ?? '').trim();
      const refIdRaw = (raw as { refId?: unknown }).refId;
      if (targetEnforcer === 'send.override') {
        const cid = Number(refIdRaw);
        if (refTypeRaw !== 'customer' || !Number.isInteger(cid) || cid <= 0) throw new BadRequestException('越归属发件委托必须指定客户编号（授权仅对该客户生效，避免变相开放越权发件）');
        const { rows: cust } = await appPool.query(`SELECT id FROM customer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, cid]);
        if (cust.length === 0) throw new BadRequestException(`客户 ${cid} 不存在，无法登记发件授权`);
        refType = 'customer';
        refId = cid;
      } else if (refTypeRaw || (refIdRaw != null && refIdRaw !== '')) {
        throw new BadRequestException('该事项的委托不支持指定客户范围，留空即全局生效');
      }

      const delegator = await this.#resolveUser(v.delegatorId!);
      if (!delegator) throw new BadRequestException(`委托人账号 ${v.delegatorId} 不存在`);
      if (!delegator.active) throw new BadRequestException(`委托人 ${delegator.name} 已停用，无法作为委托方`);
      const delegatee = await this.#resolveUser(v.delegateeId!);
      if (!delegatee) throw new BadRequestException(`受托人账号 ${v.delegateeId} 不存在`);
      if (!delegatee.active) throw new BadRequestException(`受托人 ${delegatee.name} 已停用，无法代行`);
      if (targetEnforcer === 'won.confirm') {
        // 成交确认兜底最终按 person 层级判定，未关联人员的账号无法代行（与委托登记同口径）
        if (!delegatee.personId) throw new BadRequestException(`受托人 ${delegatee.name} 未关联业务人员，无法受托成交确认`);
        const { rows: dup } = await appPool.query(
          `SELECT d.id FROM approval_item d JOIN approval_item t2 ON t2.org_id=d.org_id AND t2.id=d.target_item_id AND t2.deleted_at IS NULL
            WHERE d.org_id=$1 AND d.kind='delegation' AND d.enabled AND d.deleted_at IS NULL AND d.delegator_id=$2 AND t2.enforcer_key='won.confirm'
              AND (d.until_at IS NULL OR d.until_at >= now()) LIMIT 1`,
          [ORG_ID, v.delegatorId],
        );
        if (dup.length > 0) throw new ConflictException(`委托人 ${delegator.name} 已有生效中的成交确认受托，请先撤销原委托`);
      }
    } else {
      // 唯一定义入口（0072 定）：新建审批/会签行必须绑定已接线执行点（不再有纯说明行）。
      //   内置 16 行已由迁移回填，页面直接改其触发条件/执行动作；此处仅承接未来新增（代码已接线但未预置）的执行点。
      const ekRaw = String((raw as { enforcerKey?: unknown }).enforcerKey ?? '').trim();
      if (!ekRaw) throw new BadRequestException('新建审批/会签事项必须绑定执行点（触发条件与执行动作以该执行点的结构化定义为准）；纯说明行已退役');
      if (!isEnforcerKey(ekRaw)) throw new BadRequestException(`未知执行点「${ekRaw}」：执行规则只能落在系统已接线的执行点上（新增执行点需先扩展对接代码）`);
      const ekSpec = enforcerSpecOf(ekRaw);
      if (ekSpec && v.kind && ekSpec.kind !== v.kind)
        throw new BadRequestException(`执行点「${ekSpec.label}」属于${ekSpec.kind === 'countersign' ? '会签' : '审批'}类，与所选事项类型不一致（审批与会签需分开选择）`);
      const { rows: occ } = await appPool.query(`SELECT id FROM approval_item WHERE org_id=$1 AND enforcer_key=$2 AND deleted_at IS NULL LIMIT 1`, [ORG_ID, ekRaw]);
      if (occ.length > 0) throw new ConflictException(`执行点「${enforcerSpecOf(ekRaw)?.label ?? ekRaw}」已有定义行，请直接修改其触发条件与执行动作，不支持重复新建`);
      newEnforcerKey = ekRaw;
      const pr = parseRulesInput((raw as { rulesJson?: unknown }).rulesJson);
      if (!pr.ok) throw new BadRequestException(pr.message);
      const norm = normalizeEnforcerDefinition(ekRaw, pr.value);
      if (!norm.ok) throw new BadRequestException(norm.message);
      newRules = toRulesJson(norm.value);
    }

    const signerPersonIds =
      v.kind === 'countersign' && (raw as { signerPersonIds?: unknown }).signerPersonIds !== undefined
        ? await this.#validateSignerPersonIds((raw as { signerPersonIds?: unknown }).signerPersonIds)
        : [];

    let id: number;
    try {
      const { rows } = await appPool.query(
        `INSERT INTO approval_item (org_id, kind, name, trigger_desc, chain_desc, exec_note, note, enabled,
            target_item_id, delegator_id, delegatee_id, reason, until_at, builtin, created_by, ref_type, ref_id, enforcer_key, rules, signer_person_ids)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,FALSE,$14,$15,$16,$17,$18::jsonb,$19::jsonb) RETURNING id`,
        [ORG_ID, v.kind, name, v.triggerDesc, v.chainDesc, v.execNote, v.note, v.enabled, v.targetItemId, v.delegatorId, v.delegateeId, v.reason, v.until, actorUserId, refType, refId, newEnforcerKey, newRules == null ? null : JSON.stringify(newRules), JSON.stringify(signerPersonIds)],
      );
      id = Number(rows[0].id);
    } catch (e) {
      const err = e as { code?: string };
      if (err.code === '23505') {
        throw new ConflictException(
          v.kind === 'delegation'
            ? '同一事项上已有相同的生效中委托（同一 委托人+受托人 只能一条），请改期或先撤销原委托'
            : `「${name}」在同类型事项里已存在（同类名称唯一），请直接修改现有行`,
        );
      }
      throw e;
    }
    // 成交确认受托联动写回派生快照列（写源由原事件委托页迁入，won 执行链零改动，唯一定义入口＝数据源头唯一）
    if (v.kind === 'delegation' && targetEnforcer === 'won.confirm' && v.enabled && (v.until == null || v.until.getTime() > Date.now())) {
      await this.#syncConfirmerColumn(v.delegatorId!, v.delegateeId!);
    }
    await this.#audit(actorUserId, v.kind === 'delegation' ? 'approval_delegation_create' : 'approval_item_create', id, {
      kind: v.kind,
      name,
      targetItemId: v.targetItemId,
      delegatorId: v.delegatorId,
      delegateeId: v.delegateeId,
      refType,
      refId,
    });
    if (this.feishu) {
      if (v.kind === 'delegation' && v.enabled && v.delegateeId != null) {
        const { rows: t } = await appPool.query(`SELECT name FROM approval_item WHERE id=$1 LIMIT 1`, [v.targetItemId]);
        await this.feishu.notifyApprovalReminder({ userId: Number(v.delegateeId) }, {
          title: '审批委托授权提醒：您已被设为受托代行人',
          body: `您已被授权代行「${t[0]?.name ?? v.targetItemId}」事项的审批/处理权限${v.reason ? `（委托原因：${v.reason}）` : ''}，后续相关待办将同步提醒您。`,
          link: '/app/M6/approval-delegation',
        });
      } else if (v.kind === 'countersign' && signerPersonIds.length > 0) {
        await this.feishu.notifyApprovalBatch(signerPersonIds.map((personId) => ({ personId })), {
          title: `会签授权提醒：您已被添加为「${name}」会签人`,
          body: `您已被设为会签事项「${name}」的授权会签人，后续该事项产生会签待办时将通过飞书提醒您处理。`,
          link: '/app/M6/approval-delegation',
        });
      }
    }
    return this.#view(id);
  }

  /**
   * 行内修改：审批/会签行改 名称/触发场景/口径/执行入口/备注/启用开关；
   * 委托行改 委托人/受托人/原因/有效期/备注/启用开关（取消委托＝停用，行仍保留可对账）；行类型与被委托事项不可改。
   */
  async update(id: number, opts: Record<string, unknown>, actorUserId: number): Promise<Record<string, unknown>> {
    const cur = await this.#loadRaw(id);
    const kind = String(cur.kind);
    const enabled = opts.enabled === undefined ? cur.enabled === true : opts.enabled === true;

    if (kind === 'delegation') {
      let until: Date | null = cur.until_at as Date | null;
      if (opts.until !== undefined) {
        const parsed = parseUntilDate(opts.until, new Date(), true);
        if (!parsed.ok) throw new BadRequestException(parsed.message);
        until = parsed.value;
      }
      let reason = (cur.reason as string | null) ?? null;
      if (opts.reason !== undefined) {
        const r = String(opts.reason ?? '').trim();
        if (!r) throw new BadRequestException('委托原因不能清空');
        reason = r;
      }
      const oldDelegatorId = Number(cur.delegator_id);
      const oldDelegateeId = Number(cur.delegatee_id);
      const delegatorId = opts.delegatorId !== undefined ? Number(opts.delegatorId) : oldDelegatorId;
      const delegateeId = opts.delegateeId !== undefined ? Number(opts.delegateeId) : oldDelegateeId;
      if (!Number.isInteger(delegatorId) || delegatorId <= 0 || !Number.isInteger(delegateeId) || delegateeId <= 0) {
        throw new BadRequestException('委托人 / 受托人账号编号不合法');
      }
      if (delegatorId === delegateeId) throw new BadRequestException('受托人不得为委托人本人');
      if (delegatorId !== oldDelegatorId) {
        const delegator = await this.#resolveUser(delegatorId);
        if (!delegator) throw new BadRequestException(`委托人账号 ${delegatorId} 不存在`);
        if (!delegator.active) throw new BadRequestException(`委托人 ${delegator.name} 已停用，无法作为委托方`);
      }
      const nextDelegatee = await this.#resolveUser(delegateeId);
      if (!nextDelegatee) throw new BadRequestException(`受托人账号 ${delegateeId} 不存在`);
      if (!nextDelegatee.active) throw new BadRequestException(`受托人 ${nextDelegatee.name} 已停用，无法代行`);
      if (cur.target_enforcer_key === 'won.confirm' && !nextDelegatee.personId) {
        throw new BadRequestException(`受托人 ${nextDelegatee.name} 未关联业务人员，无法受托成交确认`);
      }
      if (cur.target_enforcer_key === 'won.confirm' && enabled) {
        // 重新启用或换委托人也要守住「同一委托人只有一条生效中成交确认受托」（镜像旧 uq_ed_deal）
        const { rows: dup } = await appPool.query(
          `SELECT d.id FROM approval_item d JOIN approval_item t2 ON t2.org_id=d.org_id AND t2.id=d.target_item_id AND t2.deleted_at IS NULL
            WHERE d.org_id=$1 AND d.kind='delegation' AND d.enabled AND d.deleted_at IS NULL AND d.id <> $2 AND d.delegator_id=$3 AND t2.enforcer_key='won.confirm'
              AND (d.until_at IS NULL OR d.until_at >= now()) LIMIT 1`,
          [ORG_ID, id, delegatorId],
        );
        if (dup.length > 0) throw new ConflictException('该委托人已有生效中的成交确认受托，请先撤销原委托');
      }
      const note = opts.note === undefined ? ((cur.note as string | null) ?? null) : String(opts.note).trim() || null;
      try {
        const { rows } = await appPool.query(
          `UPDATE approval_item SET reason=$3, until_at=$4, enabled=$5, note=$6, delegator_id=$7, delegatee_id=$8
            WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id`,
          [ORG_ID, id, reason, until, enabled, note, delegatorId, delegateeId],
        );
        if (rows.length === 0) throw new NotFoundException(`审批与委托事项 ${id} 不存在或已删除`);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw new ConflictException('同一事项上已有相同的生效中委托（同一 委托人+受托人 只能一条），请改期或先撤销原委托');
        }
        throw e;
      }
      if (cur.target_enforcer_key === 'won.confirm') {
        // 快照列联动：先按旧关系清（换人时清掉原受托人），启用且未过期再按新关系写回
        await appPool.query(`UPDATE icap_user SET delegated_confirmer_id=NULL WHERE org_id=$1 AND id=$2 AND delegated_confirmer_id=$3`, [ORG_ID, oldDelegatorId, oldDelegateeId]);
        if (enabled && (until == null || until.getTime() > Date.now())) {
          await this.#syncConfirmerColumn(delegatorId, delegateeId);
        }
      }
      await this.#audit(actorUserId, 'approval_delegation_update', id, { enabled, until: until ? until.toISOString() : null });
      if (this.feishu && enabled && (cur.enabled !== true || until == null || until.getTime() > Date.now())) {
        const { rows: t } = await appPool.query(`SELECT t2.name FROM approval_item a JOIN approval_item t2 ON t2.id=a.target_item_id WHERE a.id=$1 LIMIT 1`, [id]);
        await this.feishu.notifyApprovalReminder({ userId: delegateeId }, {
          title: '审批委托生效提醒：受托代行授权已启用',
          body: `您在「${t[0]?.name ?? cur.target_name ?? '审批事项'}」事项上的受托代行授权已启用/更新，相关待办将同步通过飞书提醒您。`,
          link: '/app/M6/approval-delegation',
        });
      }
      return this.#view(id);
    }

    const text = (key: string, curVal: unknown): string | null => (opts[key] === undefined ? ((curVal as string | null) ?? null) : String(opts[key] ?? '').trim() || null);
    const name = opts.name === undefined ? String(cur.name) : String(opts.name ?? '').trim();
    if (!name) throw new BadRequestException('事项名称不能清空');
    if (name.length > 128) throw new BadRequestException('事项名称过长（≤128 字）');
    // 停用许可（唯一定义入口口径）：强制行锁死不可停；非强制内置行停用＝执行点跳过+告警留痕
    if (!enabled) {
      const stop = isStopAllowed({ mandatory: cur.mandatory === true, enforcerKey: (cur.enforcer_key as string | null) ?? null });
      if (!stop.ok) throw new BadRequestException(stop.message);
    }
    // 执行定义编辑（0072）：结构化 {when, then}，触发参数字段/动作枚举/铁律锁定均由 domain enforcer-spec 校验
    let rules: Record<string, unknown> | null = (cur.rules as Record<string, unknown> | null) ?? null;
    if (opts.rulesJson !== undefined) {
      const pr = parseRulesInput(opts.rulesJson);
      if (!pr.ok) throw new BadRequestException(pr.message);
      const norm = normalizeEnforcerDefinition((cur.enforcer_key as string | null) ?? null, pr.value);
      if (!norm.ok) throw new BadRequestException(norm.message);
      rules = toRulesJson(norm.value);
    }
    const prevSignerIds: number[] = Array.isArray(cur.signer_person_ids) ? (cur.signer_person_ids as unknown[]).map(Number) : [];
    let nextSignerIds: number[] = [...prevSignerIds];
    if (opts.signerPersonIds !== undefined) {
      const ids = await this.#validateSignerPersonIds(opts.signerPersonIds);
      if (kind !== 'countersign' && ids.length > 0) throw new BadRequestException('只有会签事项可配置会签人');
      nextSignerIds = kind === 'countersign' ? ids : [];
    }
    const prevApproverIds: number[] = Array.isArray(cur.approver_person_ids) ? (cur.approver_person_ids as unknown[]).map(Number) : [];
    let nextApproverIds: number[] = [...prevApproverIds];
    if (opts.approverPersonIds !== undefined) {
      const ids = await this.#validateApproverPersonIds(opts.approverPersonIds);
      if (kind !== 'approval' && ids.length > 0) throw new BadRequestException('只有审批事项可配置审批人（会签事项请配置会签人）');
      nextApproverIds = kind === 'approval' ? ids : [];
    }
    let id2: number;
    try {
      const { rows } = await appPool.query(
        `UPDATE approval_item SET name=$3, trigger_desc=$4, chain_desc=$5, exec_note=$6, note=$7, enabled=$8, rules=$9::jsonb, signer_person_ids=$10::jsonb, approver_person_ids=$11::jsonb
          WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id`,
        [ORG_ID, id, name, text('triggerDesc', cur.trigger_desc) ?? text('trigger_desc', cur.trigger_desc), text('chainDesc', cur.chain_desc) ?? text('chain_desc', cur.chain_desc), text('execNote', cur.exec_note) ?? text('exec_note', cur.exec_note), text('note', cur.note), enabled, rules == null ? null : JSON.stringify(rules), JSON.stringify(nextSignerIds), JSON.stringify(nextApproverIds)],
      );
      if (rows.length === 0) throw new NotFoundException(`审批与委托事项 ${id} 不存在或已删除`);
      id2 = Number(rows[0].id);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === '23505') throw new ConflictException(`「${name}」在同类型事项里已存在（同类名称唯一）`);
      if (err.code === '23514' && /chk_ai_mandatory/.test(err.message ?? '')) throw new BadRequestException('该行为合规强制项（不可停用）');
      throw e;
    }
    await this.#audit(actorUserId, 'approval_item_update', id2, { name, enabled, rulesChanged: opts.rulesJson !== undefined, rules });
    if (this.feishu && kind === 'countersign' && enabled) {
      const added = nextSignerIds.filter((pid) => !prevSignerIds.includes(pid));
      if (added.length > 0) {
        await this.feishu.notifyApprovalBatch(added.map((personId) => ({ personId })), {
          title: `会签授权提醒：您已被添加为「${name}」会签人`,
          body: `您已被设为会签事项「${name}」的授权会签人，后续该事项产生会签待办时将通过飞书提醒您处理。`,
          link: '/app/M6/approval-delegation',
        });
      }
    }
    return this.#view(id2);
  }

  /** 写回派生快照列（自原事件委托页迁入）：同一委托人只有一条生效中的成交确认受托（服务层已拦），故直接覆盖。 */
  async #syncConfirmerColumn(delegatorId: number, delegateeId: number): Promise<void> {
    const { rows } = await appPool.query(`UPDATE icap_user SET delegated_confirmer_id=$3, updated_at=now() WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id`, [
      ORG_ID,
      delegatorId,
      delegateeId,
    ]);
    if (rows.length === 0) this.logger.warn(JSON.stringify({ event: 'confirmer_sync_noop', delegatorId }));
  }

  async #view(id: number): Promise<Record<string, unknown>> {
    return toView(await this.#loadRaw(id));
  }

  /** 写审计（失败只告警不阻断业务），与原事件委托页同一纪律。 */
  async #audit(actorUserId: number, intent: string, id: number, payload: Record<string, unknown>): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
         VALUES ($1,$2,'user',$3,$4,'approval.manage','allow',$5::text,$6::jsonb)`,
        [ORG_ID, randomUUID(), actorUserId, intent, String(id), JSON.stringify(payload)],
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', error: (e as Error).message })));
  }
}

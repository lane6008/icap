// 分派与公私海规则（M6-05 合并维护）：认领上限 / 三档保护期 / 首触释放窗口 / 回收提醒提前量，
// 整份存 icap_setting（key='assign.rule'）：经理（rule:edit）保存即生效并写审计（与查重归一/超时规则同模式）；
// 读时逐项回落领域默认（不缓存，改完下一次分派/回收扫描即生效）。
// 判定纪律（分派顺序、撞单禁夺单、成交长期保护）在 @icap/domain assign/*，界面不提供开关。
// 定向规则（M6-05-03，assign_rule 表）：本页第 03 节可在线维护，但写权限只开放给销售部经理及其上级
// （角色守卫见 DIRECTED_RULE_ROLES）；执行链路仍由 M3-02「分派」按 priority 升序消费启用行。
import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  DEFAULT_ASSIGN_RULE,
  validateAssignRule,
  validateDirectedRules,
  type AssignRule,
  type DirectedRuleDraft,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const SETTING_KEY = 'assign.rule';

/**
 * 定向规则可写角色（M6-05-03）：销售部经理 + 其上级（总经理/老板）与系统管理员。
 * 能力位沿用 rule:edit（市场部经理仍可改 01/02 节阈值），但定向规则属销售口口径，本小节对其只读。
 */
const DIRECTED_RULE_ROLES = ['sales_manager', 'gm', 'owner', 'system_admin'];

/** 定向规则行（min_seniority 为资深组别门槛；rule_type/match_key 中文由前端字典翻译）。 */
export interface DirectedRuleRow {
  id: number;
  rule_type: string;
  match_key: string;
  target_person_id: number | null;
  target_name: string | null;
  group_tag: string | null;
  min_seniority: number | null;
  priority: number;
  enabled: boolean;
}

/** 页面回显：生效规则 + 是否仍为默认 + 最近保存时间 + 上次保存告警 + 定向规则列表。 */
export interface AssignRuleView {
  rule: AssignRule;
  is_default: boolean;
  updated_at: string | null;
  warnings: string[];
  defaults: AssignRule;
  directedRules: DirectedRuleRow[];
}

@Injectable()
export class AssignRuleService {
  private readonly logger = new Logger('rules.assign');

  /** 当前生效规则（分派/认领/回收扫描用；读时逐项回落领域默认）。 */
  async rules(): Promise<AssignRule> {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, SETTING_KEY]);
    return validateAssignRule(rows[0]?.value).rule;
  }

  /** 页面回显（GET /rules/assign）。 */
  async view(): Promise<AssignRuleView> {
    const [{ rows }, dr] = await Promise.all([
      appPool.query(`SELECT value, updated_at FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, SETTING_KEY]),
      this.directedRules(),
    ]);
    const raw = rows[0]?.value as Record<string, unknown> | undefined;
    const { rule, warnings } = validateAssignRule(raw);
    const configured = raw != null && Object.keys(raw).length > 0;
    return {
      rule,
      is_default: !configured || JSON.stringify(raw) === JSON.stringify(rule),
      updated_at: rows[0]?.updated_at ? new Date(rows[0].updated_at as string).toISOString() : null,
      // 未落库（全回落领域默认）时不报「越界/非法」：那些项用户根本没填过，只在已自定义时回传真需修正的告警
      warnings: configured ? warnings : [],
      defaults: DEFAULT_ASSIGN_RULE,
      directedRules: dr,
    };
  }

  /** 定向规则列表（含停用行：本页既展示口径也供维护，停用行不得从编辑表里消失）。 */
  async directedRules(): Promise<DirectedRuleRow[]> {
    const { rows } = await appPool.query(
      `SELECT r.id, r.rule_type, r.match_key, r.target_person_id, p.real_name AS target_name, r.group_tag, r.min_seniority, r.priority, r.enabled
         FROM assign_rule r
         LEFT JOIN person p ON p.id = r.target_person_id AND p.status = 1
        WHERE r.org_id=$1 AND r.deleted_at IS NULL
        ORDER BY r.priority, r.id`,
      [ORG_ID],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      rule_type: String(r.rule_type),
      match_key: String(r.match_key),
      target_person_id: r.target_person_id == null ? null : Number(r.target_person_id),
      target_name: r.target_name == null ? null : String(r.target_name),
      group_tag: r.group_tag == null ? null : String(r.group_tag),
      min_seniority: r.min_seniority == null ? null : Number(r.min_seniority),
      priority: Number(r.priority),
      enabled: Boolean(r.enabled),
    }));
  }

  /**
   * 整份保存定向规则（PATCH /rules/assign/directed，M6-05-03）：
   * 本次列表即最终事实——缺 id 的新增、带 id 的更新、不在列表中的既有行软删；单一事务 + 审计留痕。
   * 校验全部不通过（剔除后为空但提交非空）时直接 400，不会误清空生产规则。
   */
  async saveDirected(body: unknown, actor: { userId: number; roles: string[] }): Promise<{ directedRules: DirectedRuleRow[]; warnings: string[] }> {
    if (!actor.roles.some((r) => DIRECTED_RULE_ROLES.includes(r))) {
      await this.auditDirected(actor.userId, 'deny', 'role_forbidden');
      throw new ForbiddenException('定向规则仅销售部经理及其上级（总经理 / 老板 / 系统管理员）可维护');
    }
    if (!Array.isArray(body)) throw new BadRequestException('定向规则提交格式非法（应为规则数组）');
    const { rows, warnings } = validateDirectedRules(body);
    if (body.length > 0 && rows.length === 0) {
      await this.auditDirected(actor.userId, 'deny', `all_rejected;${warnings.length}`);
      throw new BadRequestException(`定向规则未通过校验，本次未保存：${warnings.join('；')}`);
    }
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      const { rows: live } = await client.query(`SELECT id FROM assign_rule WHERE org_id=$1 AND deleted_at IS NULL`, [ORG_ID]);
      const keep = new Set(rows.map((r) => r.id).filter((id): id is number => typeof id === 'number'));
      for (const e of live) {
        if (!keep.has(Number(e.id))) {
          await client.query(`UPDATE assign_rule SET deleted_at = now() WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, Number(e.id)]);
        }
      }
      for (const r of rows) await this.upsertDirected(client, r);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    await this.auditDirected(actor.userId, 'allow', `rows=${rows.length};warnings=${warnings.length}`);
    this.logger.log(JSON.stringify({ event: 'assign_directed_rule_update', actorUserId: actor.userId, rows: rows.length, warnings }));
    return { directedRules: await this.directedRules(), warnings };
  }

  /** 单行 upsert：带 id 更新（含门槛/启停），无 id 插入。列名与 assign_rule 一致（target_person_id 存 person.id，0030 立口径）。 */
  private async upsertDirected(client: { query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }> }, r: DirectedRuleDraft): Promise<void> {
    const params = [r.rule_type, r.match_key, r.target_person_id ?? null, r.group_tag ?? null, r.min_seniority ?? null, r.priority ?? 100, r.enabled ?? true];
    if (r.id != null) {
      await client.query(
        `UPDATE assign_rule
            SET rule_type=$2, match_key=$3, target_person_id=$4, group_tag=$5, min_seniority=$6, priority=$7, enabled=$8, deleted_at=NULL
          WHERE org_id=$1 AND id=$9`,
        [ORG_ID, ...params, r.id],
      );
      return;
    }
    await client.query(
      `INSERT INTO assign_rule (org_id, rule_type, match_key, target_person_id, group_tag, min_seniority, priority, enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ORG_ID, ...params],
    );
  }

  /** 定向规则变更审计（与规则保存同一张 agent_audit_event，intent 区分；deny 也留痕）。 */
  private async auditDirected(actorUserId: number, authz: 'allow' | 'deny', ref: string): Promise<void> {
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'assign_directed_rule_update','rules.assign',$4,$5,$6::jsonb)`,
      [ORG_ID, randomUUID(), actorUserId, authz, ref, JSON.stringify({ ref })],
    );
  }

  /** 保存整份规则（PATCH /rules/assign）：逐项回落 + 告警原样回传；审计留痕（intent=assign_rule_update）。 */
  async save(body: unknown, actor: { userId: number }): Promise<AssignRuleView> {
    const { rule, warnings } = validateAssignRule(body);
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, SETTING_KEY, JSON.stringify(rule), actor.userId],
    );
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'assign_rule_update','rules.assign','allow','assign.rule',$4::jsonb)`,
      [ORG_ID, randomUUID(), actor.userId, JSON.stringify({ rule, warnings })],
    );
    this.logger.log(JSON.stringify({ event: 'assign_rule_update', actorUserId: actor.userId, rule, warnings }));
    const v = await this.view();
    return { ...v, warnings };
  }
}

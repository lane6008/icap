// 分派与公私海规则（M6-04 + M6-05 合并维护）：认领上限 / 三档保护期 / 首触释放窗口 / 回收提醒提前量，
// 整份存 icap_setting（key='assign.rule'）：经理（rule:edit）保存即生效并写审计（与查重归一/超时规则同模式）；
// 读时逐项回落领域默认（不缓存，改完下一次分派/回收扫描即生效）。
// 判定纪律（分派顺序、撞单禁夺单、成交长期保护）在 @icap/domain assign/*，界面不提供开关。
// view 附带定向规则（assign_rule 表）只读列表：定向数据由 M3-06「分派与公海」执行链路消费，本页仅展示口径。
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import { DEFAULT_ASSIGN_RULE, validateAssignRule, type AssignRule } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const SETTING_KEY = 'assign.rule';

/** 定向规则行（只读展示；rule_type/match_key 中文由前端字典翻译）。 */
export interface DirectedRuleRow {
  id: number;
  rule_type: string;
  match_key: string;
  target_person_id: number | null;
  target_name: string | null;
  group_tag: string | null;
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

  /** 定向规则只读列表（启用行，含目标人姓名）。 */
  async directedRules(): Promise<DirectedRuleRow[]> {
    const { rows } = await appPool.query(
      `SELECT r.id, r.rule_type, r.match_key, r.target_person_id, p.real_name AS target_name, r.group_tag, r.priority, r.enabled
         FROM assign_rule r
         LEFT JOIN person p ON p.id = r.target_person_id AND p.status = 1
        WHERE r.org_id=$1 AND r.deleted_at IS NULL AND r.enabled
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
      priority: Number(r.priority),
      enabled: Boolean(r.enabled),
    }));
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

// 查重归一规则（M6-02）：比对时间窗 / 实体归一阈值 / 强键权重 / 自动合并开关 / 同单判定，整份存
// icap_setting（key='dedup.rule'）：经理（rule:edit）保存即生效并写审计（与超时规则/工作日历同模式）；
// 读时逐项回落领域默认（不缓存，改完下一次判定即生效）。
// 判定纪律（免费邮箱域不计分、内容相似不参与实体归一）在 @icap/domain dedup-rule.ts，界面不提供开关。
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import { DEFAULT_DEDUP_RULE, validateDedupRule, type DedupRule } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const SETTING_KEY = 'dedup.rule';

/** 页面回显：生效规则 + 是否仍为默认 + 最近保存时间 + 上次保存告警。 */
export interface DedupRuleView {
  rule: DedupRule;
  is_default: boolean;
  updated_at: string | null;
  warnings: string[];
  defaults: DedupRule;
}

@Injectable()
export class DedupRuleService {
  private readonly logger = new Logger('rules.dedup');

  /** 当前生效规则（三道关判定用；读时逐项回落领域默认）。 */
  async rules(): Promise<DedupRule> {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, SETTING_KEY]);
    return validateDedupRule(rows[0]?.value).rule;
  }

  /** 页面回显（GET /rules/dedup）。 */
  async view(): Promise<DedupRuleView> {
    const { rows } = await appPool.query(`SELECT value, updated_at FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, SETTING_KEY]);
    const raw = rows[0]?.value as Record<string, unknown> | undefined;
    const { rule, warnings } = validateDedupRule(raw);
    const configured = raw != null && Object.keys(raw).length > 0;
    return {
      rule,
      is_default: !configured || JSON.stringify(raw) === JSON.stringify(rule),
      updated_at: rows[0]?.updated_at ? new Date(rows[0].updated_at as string).toISOString() : null,
      warnings,
      defaults: DEFAULT_DEDUP_RULE,
    };
  }

  /** 保存整份规则（PATCH /rules/dedup）：逐项回落 + 告警原样回传；审计留痕（intent=dedup_rule_update）。 */
  async save(body: unknown, actor: { userId: number }): Promise<DedupRuleView> {
    const { rule, warnings } = validateDedupRule(body);
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, SETTING_KEY, JSON.stringify(rule), actor.userId],
    );
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'dedup_rule_update','rules.dedup','allow','dedup.rule',$4::jsonb)`,
      [ORG_ID, randomUUID(), actor.userId, JSON.stringify({ rule, warnings })],
    );
    this.logger.log(JSON.stringify({ event: 'dedup_rule_update', actorUserId: actor.userId, rule, warnings }));
    const v = await this.view();
    return { ...v, warnings };
  }
}

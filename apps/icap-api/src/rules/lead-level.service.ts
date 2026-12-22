// 线索等级规则（M6-03）：五维打分权重 + 分值 → ABCD 等级阈值标准，整份存
// icap_setting（key='lead.level.rule'）：经理（rule:edit）保存即生效并写审计（与查重归一/超时规则同模式）；
// 读时逐项回落领域默认（不缓存，改完下一条询盘三道关②识别分级即生效）。
// 判定口径（加权总分、按分落级）在 @icap/domain inquiry/scoring.ts，界面只调权重与分级线，不改单条询盘分数。
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import { DEFAULT_LEAD_LEVEL_RULE, validateLeadLevelRule, type LeadLevelRule } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const SETTING_KEY = 'lead.level.rule';

/** 页面回显：生效规则 + 是否仍为默认 + 最近保存时间 + 上次保存告警。 */
export interface LeadLevelRuleView {
  rule: LeadLevelRule;
  is_default: boolean;
  updated_at: string | null;
  warnings: string[];
  defaults: LeadLevelRule;
}

@Injectable()
export class LeadLevelRuleService {
  private readonly logger = new Logger('rules.lead-level');

  /** 当前生效规则（三道关②识别分级用；读时逐项回落领域默认）。 */
  async rules(): Promise<LeadLevelRule> {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, SETTING_KEY]);
    return validateLeadLevelRule(rows[0]?.value).rule;
  }

  /** 页面回显（GET /rules/lead-level）。 */
  async view(): Promise<LeadLevelRuleView> {
    const { rows } = await appPool.query(`SELECT value, updated_at FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, SETTING_KEY]);
    const raw = rows[0]?.value as Record<string, unknown> | undefined;
    const { rule, warnings } = validateLeadLevelRule(raw);
    const configured = raw != null && Object.keys(raw).length > 0;
    return {
      rule,
      is_default: !configured || JSON.stringify(raw) === JSON.stringify(rule),
      updated_at: rows[0]?.updated_at ? new Date(rows[0].updated_at as string).toISOString() : null,
      warnings,
      defaults: DEFAULT_LEAD_LEVEL_RULE,
    };
  }

  /** 保存整份规则（PATCH /rules/lead-level）：逐项回落 + 告警原样回传；审计留痕（intent=lead_level_rule_update）。 */
  async save(body: unknown, actor: { userId: number }): Promise<LeadLevelRuleView> {
    const { rule, warnings } = validateLeadLevelRule(body);
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, SETTING_KEY, JSON.stringify(rule), actor.userId],
    );
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'lead_level_rule_update','rules.lead-level','allow','lead.level.rule',$4::jsonb)`,
      [ORG_ID, randomUUID(), actor.userId, JSON.stringify({ rule, warnings })],
    );
    this.logger.log(JSON.stringify({ event: 'lead_level_rule_update', actorUserId: actor.userId, rule, warnings }));
    const v = await this.view();
    return { ...v, warnings };
  }
}

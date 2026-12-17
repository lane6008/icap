// 阶段超时规则（M6 超时规则）：8 级漏斗各阶段与 S5 商机跟进三档子阶段的「完成时间 / 预警时间」配置。
// 存 icap_setting（key='funnel.stage_timeout'，value={ rules: { S2: {complete,warn}, 'S5-1': {...}, ... } }）：
//   经理保存即生效（rule:edit）并留痕；读时逐阶段回落领域默认（不缓存，改完下一次查询即生效）。
// 计时口径：自上一环节完成（inquiry.stage_entered_at，即进入当前阶段 / 环节的时刻）起，
//   按工作日历折算工作小时（1 工作日 = 9 工作小时）；阈值取「下一步待执行环节」自己的规则。
// 规则键共 9 档：S2 询盘审核 / S3 线索分派 / S4 背调 / S5-1 首响 / S5-2 二次跟进 /
//   S5-3 三次跟进 / S6 报价 / S7 寄样 / S8 赢单（S5 主阶段本身不单独计时，由三档子阶段承接；
//   S1 询盘采集不设档——S1 只有「已采集」，下一步恒为 S2）。
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  DEFAULT_STAGE_TIMEOUT_RULES,
  TIMEOUT_STAGE_KEYS,
  TIMEOUT_STAGE_LABELS,
  TIMEOUT_STAGE_NAMES,
  classifyStageTimeout,
  formatStageDuration,
  isTimeoutStageKey,
  normalizeStageTimeoutRules,
  resolvePendingStageKey,
  stageRemainingWorkHours,
  stageTimeoutText,
  validateStageTimeoutRule,
  type FunnelStatusInput,
  type StageTimeoutLevel,
  type StageTimeoutRules,
  type TimeoutStageKey,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
/** 设置键：整份规则存一行，逐阶段合并写入。 */
const SETTING_KEY = 'funnel.stage_timeout';

/** 单行超时口径（列表列 / 预警区共用）：等级、剩余工作小时（不设时限为 null）、中文文案（正常为 null）。 */
export interface StageTimeoutAssessment {
  level: StageTimeoutLevel;
  remainingWorkHours: number | null;
  text: string | null;
  /** 命中的超时规则键 = 下一步待执行环节（S5 商机跟进按环节取 S5-1 / S5-2 / S5-3）；不预警时为 null。 */
  stageKey: TimeoutStageKey | null;
}

@Injectable()
export class StageTimeoutService {
  private readonly logger = new Logger('rules.stage-timeout');

  /** 当前生效规则（读时逐阶段回落领域默认）。 */
  async rules(): Promise<StageTimeoutRules> {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, SETTING_KEY]);
    const v = rows[0]?.value as { rules?: unknown } | undefined;
    return normalizeStageTimeoutRules(v?.rules);
  }

  /** 已落库原文（未归一），用于判断某阶段是否仍为默认。 */
  private async storedRules(): Promise<{ rules: Record<string, unknown>; updatedAt: string | null }> {
    const { rows } = await appPool.query(`SELECT value, updated_at FROM icap_setting WHERE org_id=$1 AND key=$2 LIMIT 1`, [ORG_ID, SETTING_KEY]);
    const v = rows[0]?.value as { rules?: unknown } | undefined;
    const rules = typeof v?.rules === 'object' && v.rules !== null && !Array.isArray(v.rules) ? (v.rules as Record<string, unknown>) : {};
    return { rules, updatedAt: rows[0]?.updated_at ? new Date(rows[0].updated_at as string).toISOString() : null };
  }

  /**
   * 按已耗工作小时给出「下一步待执行环节」的超时口径（纯计算，规则由调用方一次读入后复用）。
   * 口径（2026-12 用户定）：超时预警写的是还没执行的阶段/环节——当前状态 S5已二次跟进 → 预警写「三次跟进」。
   * 计时起点 = 进入当前阶段 / 环节的时刻（上一环节完成时刻），阈值取下一步环节自己的规则。
   * 终态（S8 已成交 / lost）、结论已出但未通过（S2审核未通过 / S4背调未通过）不预警。
   * 文案：阶段中文名 + 将超时 / 已超时多长时间（已超时单位跟随该环节完成时间的设置单位）。
   */
  static assess(rules: StageTimeoutRules, input: FunnelStatusInput, elapsedWorkHours: number): StageTimeoutAssessment {
    const key = resolvePendingStageKey(input);
    if (key === null) return { level: 'ok', remainingWorkHours: null, text: null, stageKey: null };
    const rule = rules[key];
    const remaining = stageRemainingWorkHours(elapsedWorkHours, rule);
    const level = classifyStageTimeout(remaining, rule);
    return { level, remainingWorkHours: remaining, text: stageTimeoutText(key, level, remaining, rule), stageKey: key };
  }

  /** 页面列表：9 行（7 个主阶段 S2–S8 + S5 三档子阶段），每行给出两个阈值的数值 / 单位 / 中文口径与是否仍为系统默认。 */
  async list(): Promise<Array<Record<string, unknown>>> {
    const { rules: stored, updatedAt } = await this.storedRules();
    const rules = normalizeStageTimeoutRules(stored);
    return TIMEOUT_STAGE_KEYS.map((stage) => {
      const rule = rules[stage];
      const configured = Object.prototype.hasOwnProperty.call(stored, stage) && validateStageTimeoutRule(stored[stage]).ok;
      return {
        stage,
        stage_label: TIMEOUT_STAGE_LABELS[stage],
        complete_value: rule.complete?.value ?? null,
        complete_unit: rule.complete?.unit ?? null,
        warn_value: rule.warn?.value ?? null,
        warn_unit: rule.warn?.unit ?? null,
        complete_text: formatStageDuration(rule.complete),
        warn_text: rule.warn ? formatStageDuration(rule.warn) : '不预警',
        is_default: !configured,
        source_text: configured ? '已配置' : '系统默认',
        updated_at: updatedAt,
      };
    });
  }

  /**
   * 保存某一阶段的规则（保存即生效）：数值留空＝不设时限；预警时间必须短于完成时间。
   * 入参为页面表单的平铺字段：completeValue / completeUnit / warnValue / warnUnit。
   */
  async save(
    stageRaw: string,
    body: { completeValue?: unknown; completeUnit?: unknown; warnValue?: unknown; warnUnit?: unknown } | null | undefined,
    actor: { userId: number },
  ): Promise<Array<Record<string, unknown>>> {
    if (!isTimeoutStageKey(stageRaw)) {
      throw new BadRequestException({ code: 'STAGE_INVALID', message: '阶段须为 S2–S8 或 S5-1 / S5-2 / S5-3' });
    }
    const stage = stageRaw as TimeoutStageKey;
    const input = {
      complete: isBlank(body?.completeValue) ? null : { value: body?.completeValue, unit: body?.completeUnit },
      warn: isBlank(body?.warnValue) ? null : { value: body?.warnValue, unit: body?.warnUnit },
    };
    const parsed = validateStageTimeoutRule(input);
    if (!parsed.ok) throw new BadRequestException({ code: 'STAGE_TIMEOUT_INVALID', message: parsed.error });

    const { rules: stored } = await this.storedRules();
    const next = { ...stored, [stage]: parsed.rule };
    await appPool.query(
      `INSERT INTO icap_setting (org_id, key, value, updated_by)
       VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ORG_ID, SETTING_KEY, JSON.stringify({ rules: next }), actor.userId],
    );
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'stage_timeout_update','rules.stage-timeout','allow',$4,$5::jsonb)`,
      [ORG_ID, randomUUID(), actor.userId, stage, JSON.stringify({ stage, rule: parsed.rule })],
    );
    this.logger.log(JSON.stringify({ event: 'stage_timeout_update', stage, rule: parsed.rule, actorUserId: actor.userId }));
    return this.list();
  }

  /** 各阶段阈值的中文摘要（工作台规则提示用；用中文阶段名，不直出阶段代码）。 */
  static summarize(rules: StageTimeoutRules): { complete: string; warn: string } {
    const withLimit = TIMEOUT_STAGE_KEYS.filter((s) => rules[s].complete !== null);
    return {
      complete: withLimit.map((s) => `${TIMEOUT_STAGE_NAMES[s]} ${formatStageDuration(rules[s].complete)}`).join('；') || '全部阶段不设时限',
      warn: withLimit
        .filter((s) => rules[s].warn !== null)
        .map((s) => `${TIMEOUT_STAGE_NAMES[s]} ${formatStageDuration(rules[s].warn)}`)
        .join('；') || '全部阶段不预警',
    };
  }
}

/** 默认规则摘要（服务未注入时的兜底，保证工作台恒可用）。 */
export const DEFAULT_STAGE_TIMEOUT_SUMMARY = StageTimeoutService.summarize(DEFAULT_STAGE_TIMEOUT_RULES);

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || v === '';
}

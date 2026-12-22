// 飞书集成 + 出站 + 临时密码直发 + 二次因子（WP-16 / M11-01/02/03、M9-09）。
// 飞书是渠道/端点，不是事实源：所有动作映射回 ICAP 身份（open_id↔用户一一对应），写动作经服务端 RBAC。
// 出站仅摘要+回链；PII 全文出域=0（digest 经 domain maskDlp 脱敏）；临时密码经机器人私聊直发本人、
//   管理员不见明文（未绑定走一次性展示兜底）；发送失败自动降级邮件/站内。投递/下发事件入审计（不含明文）。
// 凭据托管：LARK_APP_ID/SECRET；本阶段 ICAP_FEISHU_ENABLED!=true 或缺凭据 → mock（不发网络、结论一致可测）。
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  buildDigest,
  canConsumeChallenge,
  isVerifyCodeFormat,
  maskDlp,
  normalizeVerifyCode,
  resolveDeliveryMode,
  VERIFY_CODE_LENGTH,
  VERIFY_CODE_TTL_MINUTES,
} from '@icap/domain';
import { AuthService } from '../auth/auth.service.js';
import { hashPassword, verifyPassword, type HashAlgo } from '../auth/password.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const FEISHU_BASE = process.env.ICAP_FEISHU_BASE ?? 'https://open.feishu.cn/open-apis';

type FeishuStatus = 'sent' | 'failed' | 'degraded';
interface SendResult {
  ok: boolean;
  messageId?: string;
  error?: string;
  mock: boolean;
}

export interface NotifyInput {
  title: string;
  body: string;
  link?: string;
  kind?: 'notify';
  traceId?: string;
}
export interface NotifyResult {
  mode: 'p2p' | 'one_time_display' | 'group_webhook';
  status: FeishuStatus;
  degraded: boolean;
  messageId?: string;
}
/** 审批/会签/升级提醒的当事人：系统内账号 userId、人员主数据 personId 或直接飞书账号（M9-11 / 外部会签人）。 */
export interface ApprovalRecipient {
  userId?: number | null;
  personId?: number | null;
  feishuAccount?: string | null;
}
type ReceiveIdType = 'open_id' | 'email' | 'user_id';
interface ResolvedTarget {
  id: string;
  type: ReceiveIdType;
}

/** 按飞书账号形态推断 receive_id_type：ou_ 前缀按 open_id、含 @ 按邮箱、其余按 user_id（M9-11 手填飞书号/ID 兼容）。 */
function accountReceiveType(account: string): ReceiveIdType {
  if (account.startsWith('ou_')) return 'open_id';
  if (account.includes('@')) return 'email';
  return 'user_id';
}

/** 业务幂等字符串 → 确定性 UUID（feishu_event.trace_id 与 agent_audit_event.trace_id 均为 uuid 类型）。 */
function uuidFromKey(key: string): string {
  const h = createHash('sha256').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
export interface DeliverResult {
  delivered: boolean;
  viaFeishu: boolean;
  /** 仅未绑定兜底时一次性返回明文（管理员线下转交）；绑定直发时为 undefined（管理员不见明文）。 */
  tempPassword?: string;
}

@Injectable()
export class FeishuService {
  private readonly logger = new Logger('feishu');

  constructor(private readonly auth: AuthService) {}

  get enabled(): boolean {
    return process.env.ICAP_FEISHU_ENABLED === 'true' && !!process.env.LARK_APP_ID && !!process.env.LARK_APP_SECRET;
  }

  /** open_id↔用户绑定维护（M11-01，仅 system_admin；feishu:bind）。 */
  async bindOpenId(userId: number, openId: string | null): Promise<{ userId: number; openId: string | null }> {
    const { rowCount } = await appPool.query(`UPDATE icap_user SET feishu_open_id=$2, updated_at=now() WHERE org_id=$1 AND id=$3 AND deleted_at IS NULL`, [
      ORG_ID,
      openId,
      userId,
    ]);
    if (!rowCount) throw new NotFoundException(`user ${userId} 不存在`);
    await this.#audit({ intent: 'feishu_bind', actorId: userId, authz: 'allow', outputRef: openId ?? '(unbind)' });
    return { userId, openId };
  }

  /** 解析用户飞书绑定（一一对应）；未绑定返回 null。 */
  async resolveBinding(userId: number): Promise<{ openId: string | null; displayName: string }> {
    const { rows } = await appPool.query(`SELECT feishu_open_id, display_name FROM icap_user WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, userId]);
    if (rows.length === 0) throw new NotFoundException(`user ${userId} 不存在`);
    return { openId: (rows[0].feishu_open_id as string | null) ?? null, displayName: rows[0].display_name as string };
  }

  /** 出站通知 → 责任人机器人私聊（摘要+回链，PII 脱敏）。未绑定降级站内/邮件。 */
  async notifyUser(userId: number, input: NotifyInput): Promise<NotifyResult> {
    const { openId } = await this.resolveBinding(userId);
    return this.#dispatchP2p(userId, openId, input.title, this.#scrub(input.body), input.link, 'notify', input.traceId);
  }

  /**
   * 出站通知 → 系统外人员飞书私信（M9-11 外部会签人）：无 icap_user 身份，直接按飞书账号（open_id）投递。
   * 尽力投递：mock / 失败一律降级、绝不抛错，留痕 user_id 置空（仅 open_id）。
   */
  async notifyExternalAccount(openId: string, input: NotifyInput): Promise<NotifyResult> {
    return this.#dispatchP2p(null, openId, input.title, this.#scrub(input.body), input.link, 'notify', input.traceId);
  }

  /**
   * 审批 / 会签 / 升级审核统一飞书提醒（当事人维度，尽力投递，绝不抛错阻断主业务）：
   * 收件标识优先级：icap_user.feishu_open_id → 该人员 M9-11 登记的 feishu_account / 显式 feishuAccount
   * → person.email（receive_id_type=email 直发）。均无标识时落 degraded(no_feishu_account) 留痕。
   * 摘要经 maskDlp 脱敏，出站事件入 feishu_event（traceId 传业务幂等键时同键只记一次）。
   */
  async notifyApprovalReminder(target: ApprovalRecipient, input: NotifyInput): Promise<NotifyResult> {
    const userId = target.userId != null && Number.isFinite(Number(target.userId)) ? Number(target.userId) : null;
    try {
      const resolved = await this.#resolveFeishuTarget(target);
      const recipientTag =
        userId != null
          ? `u${userId}`
          : target.personId != null
            ? `p${Number(target.personId)}`
            : target.feishuAccount
              ? `f${createHash('sha1').update(target.feishuAccount.trim()).digest('hex').slice(0, 8)}`
              : 'anon';
      const traceKey = input.traceId ? `${input.traceId}:${recipientTag}:n`.slice(0, 96) : randomUUID();
      const dedupeKey = traceKey;
      const traceUuid = uuidFromKey(dedupeKey);
      const scrubbed = this.#scrub(input.body);
      // 先落 pending 占位抢幂等键：同键重复触发直接跳过，确保同一待办对同一当事人绝不重复发消息。
      const claim = await this.#logEvent({
        direction: 'outbound',
        channel: 'bot_p2p',
        kind: 'notify',
        userId,
        openId: resolved ? resolved.id.slice(0, 64) : null,
        dedupeKey,
        status: 'pending',
        contentDigest: buildDigest(scrubbed),
        link: input.link ?? null,
        traceId: traceUuid,
      });
      if (claim.duplicate) {
        return { mode: 'p2p', status: resolved ? 'sent' : 'degraded', degraded: !resolved };
      }
      if (!resolved) {
        this.logger.warn(JSON.stringify({ event: 'feishu_approval_no_account', userId, personId: target.personId ?? null, title: input.title }));
        await appPool.query(`UPDATE feishu_event SET status='degraded', error='no_feishu_account', updated_at=now() WHERE id=$1`, [claim.id]);
        return { mode: 'one_time_display', status: 'degraded', degraded: true };
      }
      const send = await this.#sendP2P(resolved.id, this.#compose(input.title, scrubbed, input.link), resolved.type);
      const status: FeishuStatus = send.ok ? 'sent' : this.#degrade('bot_p2p', send.error ?? 'unknown');
      await appPool.query(
        `UPDATE feishu_event
            SET status=$2, error=$3, message_id=$4, delivered_at=CASE WHEN $5::boolean THEN now() ELSE NULL END, updated_at=now()
          WHERE id=$1`,
        [claim.id, status, send.ok ? null : send.error ?? null, send.messageId ?? null, send.ok],
      );
      await this.#audit({ intent: 'feishu_approval_remind', actorId: userId, authz: 'allow', dlpResult: 'masked', outputRef: send.messageId ?? `status=${status}`, traceId: traceUuid });
      return { mode: 'p2p', status, degraded: status === 'degraded', messageId: send.messageId };
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'feishu_approval_remind_error', userId, error: (e as Error).message }));
      return { mode: 'one_time_display', status: 'degraded', degraded: true };
    }
  }

  /** 批量当事人提醒：按 userId / personId / feishuAccount 去重，逐个投递互不中断。 */
  async notifyApprovalBatch(targets: ApprovalRecipient[], input: NotifyInput): Promise<NotifyResult[]> {
    const seen = new Set<string>();
    const list: ApprovalRecipient[] = [];
    for (const t of targets) {
      if (t.userId == null && t.personId == null && !t.feishuAccount) continue;
      const key = t.userId != null ? `u:${t.userId}` : t.personId != null ? `p:${t.personId}` : `f:${t.feishuAccount}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(t);
    }
    const out: NotifyResult[] = [];
    for (const t of list) {
      out.push(await this.notifyApprovalReminder(t, input));
    }
    return out;
  }

  /** 按能力点查在岗账号（含 '*' 通配授予；deny 优先；排除指定账号），供解析审批人/会签人。 */
  async findUsersByCapability(capability: string, opts: { excludeUserIds?: number[] } = {}): Promise<number[]> {
    try {
      const { rows } = await appPool.query(
        `SELECT DISTINCT u.id
           FROM icap_user u
           JOIN icap_user_role ur ON ur.org_id=u.org_id AND ur.user_id=u.id
           JOIN icap_role_permission rp ON rp.org_id=ur.org_id AND rp.role_code=ur.role_code
          WHERE u.org_id=$1 AND u.status='active' AND u.deleted_at IS NULL
            AND rp.effect='allow' AND rp.capability IN ($2, '*')
            AND NOT EXISTS (
              SELECT 1 FROM icap_user_role ur2
              JOIN icap_role_permission rp2 ON rp2.org_id=ur2.org_id AND rp2.role_code=ur2.role_code
              WHERE ur2.org_id=u.org_id AND ur2.user_id=u.id AND rp2.effect='deny' AND rp2.capability IN ($2, '*')
            )
            AND ($3::bigint[] IS NULL OR u.id <> ALL($3::bigint[]))
          ORDER BY u.id`,
        [ORG_ID, capability, opts.excludeUserIds && opts.excludeUserIds.length > 0 ? opts.excludeUserIds : null],
      );
      return rows.map((r: { id: string | number }) => Number(r.id));
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'feishu_cap_resolve_failed', capability, error: (e as Error).message }));
      return [];
    }
  }

  /** 按角色码查在岗账号（排除指定账号），供解析审批人/升级承接人。 */
  async findUsersByRoles(roles: string[], opts: { excludeUserIds?: number[] } = {}): Promise<number[]> {
    if (!roles || roles.length === 0) return [];
    try {
      const { rows } = await appPool.query(
        `SELECT DISTINCT u.id
           FROM icap_user u
           JOIN icap_user_role ur ON ur.org_id=u.org_id AND ur.user_id=u.id
          WHERE u.org_id=$1 AND u.status='active' AND u.deleted_at IS NULL AND ur.role_code = ANY($2::text[])
            AND ($3::bigint[] IS NULL OR u.id <> ALL($3::bigint[]))
          ORDER BY u.id`,
        [ORG_ID, roles, opts.excludeUserIds && opts.excludeUserIds.length > 0 ? opts.excludeUserIds : null],
      );
      return rows.map((r: { id: string | number }) => Number(r.id));
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'feishu_role_resolve_failed', roles, error: (e as Error).message }));
      return [];
    }
  }

  /** M6-10 某执行点的生效受托人（可按委托人集合收窄），排除指定账号。 */
  async findDelegateeUserIds(enforcerKey: string, opts: { delegatorIds?: number[]; excludeUserIds?: number[] } = {}): Promise<number[]> {
    try {
      const { rows } = await appPool.query(
        `SELECT DISTINCT d.delegatee_id
           FROM approval_item d
           JOIN approval_item t ON t.org_id=d.org_id AND t.id=d.target_item_id AND t.deleted_at IS NULL
          WHERE d.org_id=$1 AND t.enforcer_key=$2 AND d.kind='delegation' AND d.enabled AND d.deleted_at IS NULL
            AND (d.until_at IS NULL OR d.until_at >= now())
            AND ($3::bigint[] IS NULL OR d.delegator_id = ANY($3::bigint[]))
            AND ($4::bigint[] IS NULL OR d.delegatee_id <> ALL($4::bigint[]))
          ORDER BY d.delegatee_id`,
        [
          ORG_ID,
          enforcerKey,
          opts.delegatorIds && opts.delegatorIds.length > 0 ? opts.delegatorIds : null,
          opts.excludeUserIds && opts.excludeUserIds.length > 0 ? opts.excludeUserIds : null,
        ],
      );
      return rows.map((r: { delegatee_id: string | number }) => Number(r.delegatee_id));
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'feishu_deleg_resolve_failed', enforcerKey, error: (e as Error).message }));
      return [];
    }
  }

  /**
   * 会签事项的当事人集合（三源合一，去重）：
   * ① M6-10 会签事项授权会签人（signer_person_ids，person.id）；
   * ② M9-11 会签人登记中绑定该会签事项的启用人员（含手填 feishu_account）；
   * ③ M6-10 该执行点生效委托的受托人。
   */
  async findCountersignRecipients(enforcerKey: string, opts: { excludeUserIds?: number[] } = {}): Promise<ApprovalRecipient[]> {
    try {
      const { rows } = await appPool.query(
        `WITH item AS (
           SELECT id, signer_person_ids FROM approval_item WHERE org_id=$1 AND enforcer_key=$2 AND deleted_at IS NULL LIMIT 1
         ), pids AS (
           SELECT DISTINCT t.pid::int AS person_id FROM item i CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(i.signer_person_ids, '[]'::jsonb)) AS t(pid)
           UNION
           SELECT DISTINCT s.person_id FROM quotation_signer s, item
            WHERE s.org_id=$1 AND s.approval_item_id=item.id AND s.enabled=true AND s.deleted_at IS NULL AND s.person_id IS NOT NULL
         )
         SELECT DISTINCT u.id AS user_id, COALESCE(p.id, u.person_id) AS person_id, qs.feishu_account
           FROM pids
           LEFT JOIN person p ON p.id=pids.person_id
           LEFT JOIN icap_user u ON u.org_id=$1 AND u.person_id=p.id AND u.status='active' AND u.deleted_at IS NULL
           LEFT JOIN LATERAL (
             SELECT s.feishu_account FROM quotation_signer s
              WHERE s.org_id=$1 AND s.enabled=true AND s.deleted_at IS NULL
                AND (s.person_id=p.id OR (u.id IS NOT NULL AND s.user_id=u.id))
                AND s.feishu_account IS NOT NULL AND btrim(s.feishu_account) <> ''
              ORDER BY (s.approval_item_id IS NOT DISTINCT FROM (SELECT id FROM item)) DESC, s.id LIMIT 1
           ) qs ON true
          WHERE ($3::bigint[] IS NULL OR u.id IS NULL OR u.id <> ALL($3::bigint[]))`,
        [ORG_ID, enforcerKey, opts.excludeUserIds && opts.excludeUserIds.length > 0 ? opts.excludeUserIds : null],
      );
      const list: ApprovalRecipient[] = rows.map((r: { user_id: string | number | null; person_id: string | number | null; feishu_account: string | null }) => ({
        userId: r.user_id == null ? null : Number(r.user_id),
        personId: r.person_id == null ? null : Number(r.person_id),
        feishuAccount: r.feishu_account,
      }));
      const delegateeIds = await this.findDelegateeUserIds(enforcerKey, { excludeUserIds: opts.excludeUserIds });
      for (const id of delegateeIds) list.push({ userId: id });
      return list;
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'feishu_cs_resolve_failed', enforcerKey, error: (e as Error).message }));
      return [];
    }
  }

  /**
   * review_queue 人工复核 / 升级待办的统一飞书提醒（事务提交后调用）：
   * 收件人 = 指定承接人（assigned_user_id）或岗位角色持有者（assigned_role / 工作台任务配置 handler_roles / fallbackRoles）
   * 并集该执行点的生效受托人；traceId 固定绑定 review_queue.id，幂等不重复轰炸，未闭环才发。
   */
  async notifyReviewQueueTask(queueIdRaw: number, opts: { title?: string; enforcerKey?: string; fallbackRoles?: string[]; excludeUserIds?: number[]; link?: string } = {}): Promise<void> {
    const queueId = Number(queueIdRaw);
    if (!Number.isInteger(queueId) || queueId <= 0) return;
    try {
      const { rows } = await appPool.query(
        `SELECT id, queue_type, ref_type, ref_id, assigned_role, assigned_user_id, reason, due_at, submitted_by_user_id
           FROM review_queue WHERE org_id=$1 AND id=$2 AND closed_at IS NULL LIMIT 1`,
        [ORG_ID, queueId],
      );
      if (rows.length === 0) return;
      const q = rows[0] as { queue_type: string; ref_type: string; ref_id: string | number; assigned_role: string | null; assigned_user_id: string | number | null; reason: string | null; due_at: Date | null; submitted_by_user_id: string | number | null };
      const exclude = [...new Set([...(opts.excludeUserIds ?? []), ...(q.submitted_by_user_id != null ? [Number(q.submitted_by_user_id)] : [])])];
      const userIds: number[] = [];
      if (q.assigned_user_id != null) {
        userIds.push(Number(q.assigned_user_id));
      } else {
        let roles: string[] = q.assigned_role ? [q.assigned_role] : [];
        if (roles.length === 0) {
          const { rows: tc } = await appPool.query(
            `SELECT handler_roles FROM workbench_task_config WHERE org_id=$1 AND source_kind='review_queue' AND source_ref=$2 AND enabled=true AND deleted_at IS NULL LIMIT 1`,
            [ORG_ID, q.queue_type],
          );
          roles = Array.isArray(tc[0]?.handler_roles) ? (tc[0].handler_roles as string[]) : [];
        }
        if (roles.length === 0) roles = opts.fallbackRoles ?? [];
        userIds.push(...(await this.findUsersByRoles(roles, { excludeUserIds: exclude })));
      }
      if (opts.enforcerKey) {
        const delegIds = await this.findDelegateeUserIds(opts.enforcerKey, {
          delegatorIds: q.assigned_user_id != null ? [Number(q.assigned_user_id)] : undefined,
          excludeUserIds: exclude,
        });
        userIds.push(...delegIds);
      }
      if (userIds.length === 0) return;
      const refLabel = q.ref_type === 'inquiry' ? '询盘' : q.ref_type === 'customer' ? '客户' : '业务对象';
      const dueText = q.due_at ? new Date(q.due_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : null;
      const title = opts.title ?? '复核审批提醒：您有新的待处理复核事项';
      const body = [
        q.reason ? `事项说明：${q.reason}` : null,
        `关联对象：${refLabel} #${q.ref_id}（复核单 #${queueId}）`,
        dueText ? `处理时限：${dueText} 前` : null,
        '请登录系统处理该事项。',
      ].filter(Boolean).join('\n');
      const link = opts.link ?? (q.assigned_role === 'system_admin' ? '/app/M1/today-admin' : q.assigned_role && q.assigned_role.startsWith('sales') ? '/app/M1/today-sales' : '/app/M1/today-marketing');
      await this.notifyApprovalBatch(userIds.map((id) => ({ userId: id })), { title, body, link, kind: 'notify', traceId: `aq_rq_${queueId}` });
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'feishu_review_queue_remind_failed', queueId, error: (e as Error).message }));
    }
  }

  /** 出站通知 → 群自定义机器人 Webhook（零权限审批，摘要+回链）。 */
  async notifyGroup(webhookUrl: string, input: NotifyInput): Promise<NotifyResult> {
    const text = this.#compose(input.title, this.#scrub(input.body), input.link);
    const digest = buildDigest(this.#scrub(input.body));
    const send = await this.#post(webhookUrl, { msg_type: 'text', content: { text } }, 'group');
    const status: FeishuStatus = send.ok ? 'sent' : this.#degrade('group_webhook', send.error ?? 'unknown');
    await this.#logEvent({
      direction: 'outbound',
      channel: 'group_webhook',
      kind: 'notify',
      dedupeKey: input.traceId ? `${input.traceId}:group` : randomUUID(),
      status,
      contentDigest: digest,
      link: input.link ?? null,
      error: send.ok ? null : send.error ?? null,
      messageId: send.messageId ?? null,
      traceId: input.traceId ?? null,
    });
    await this.#audit({ intent: 'feishu_group_notify', actorId: null, authz: 'allow', dlpResult: 'masked', outputRef: send.messageId ?? null, traceId: input.traceId });
    return { mode: 'group_webhook', status, degraded: status === 'degraded', messageId: send.messageId };
  }

  /** M11-03 临时密码直发：绑定→私聊直发本人（管理员不见明文）；未绑定→一次性展示兜底。 */
  async deliverTempPassword(userId: number, tempPassword: string, traceId?: string): Promise<DeliverResult> {
    const { openId } = await this.resolveBinding(userId);
    const mode = resolveDeliveryMode(!!openId);
    if (mode === 'p2p' && openId) {
      const text = `【ICAP】您的账号临时密码：${tempPassword}（首次登录须立即修改，24 小时内有效）`;
      const send = await this.#sendP2P(openId, text);
      const status: FeishuStatus = send.ok ? 'sent' : this.#degrade('bot_p2p', send.error ?? 'unknown');
      // 事件只记"已投递"，content_digest 固定占位，绝不落明文
      await this.#logEvent({
        direction: 'outbound',
        channel: 'bot_p2p',
        kind: 'temp_password',
        userId,
        openId,
        dedupeKey: traceId ? `${traceId}:temp_password` : randomUUID(),
        status,
        contentDigest: '[REDACTED:credential]',
        error: send.ok ? null : send.error ?? null,
        messageId: send.messageId ?? null,
        traceId: traceId ?? null,
      });
      await this.#audit({ intent: 'temp_password_deliver', actorId: userId, authz: 'allow', dlpResult: 'blocked', outputRef: `status=${status}`, traceId });
      if (status === 'sent') return { delivered: true, viaFeishu: true }; // 不返回明文
      return { delivered: false, viaFeishu: false };
    }
    // 未绑定兜底：一次性展示（明文仅此返回，交管理员线下转交）+ 入审计（不含明文）
    await this.#audit({ intent: 'temp_password_fallback_display', actorId: userId, authz: 'allow', dlpResult: 'clean', outputRef: 'one_time_display', traceId });
    return { delivered: false, viaFeishu: false, tempPassword };
  }

  /** 管理员/本人重置 → 生成临时密码 → 飞书直发（不向调用方回传明文，除非未绑定兜底）。 */
  async resetAndDeliver(userId: number): Promise<DeliverResult & { resetTokenIssued: boolean }> {
    const traceId = randomUUID();
    const { tempPassword } = await this.auth.requestReset(userId);
    const res = await this.deliverTempPassword(userId, tempPassword, traceId);
    return { ...res, resetTokenIssued: true };
  }

  /** 敏感操作一次性验证码下发（M9-09）：仅存哈希、短 TTL、单次；经飞书私聊下发（不向调用方返回明文）。 */
  async issueVerifyCode(userId: number, purpose: string): Promise<{ delivered: boolean; viaFeishu: boolean; ttlMinutes: number }> {
    const traceId = randomUUID();
    const code = String(randomBytes(3).readUIntBE(0, 3) % 10 ** VERIFY_CODE_LENGTH).padStart(VERIFY_CODE_LENGTH, '0');
    const { hash, algo } = await hashPassword(code);
    await appPool.query(`UPDATE icap_verify_challenge SET consumed_at=now() WHERE org_id=$1 AND user_id=$2 AND purpose=$3 AND consumed_at IS NULL`, [
      ORG_ID,
      userId,
      purpose,
    ]);
    await appPool.query(
      `INSERT INTO icap_verify_challenge (org_id, user_id, purpose, code_hash, alg, expires_at)
       VALUES ($1,$2,$3,$4,$5, now() + ($6 || ' minutes')::interval)`,
      [ORG_ID, userId, purpose, hash, algo, String(VERIFY_CODE_TTL_MINUTES)],
    );
    const { openId } = await this.resolveBinding(userId);
    let delivered = false;
    if (openId) {
      const text = `【ICAP】敏感操作验证码：${code}（${VERIFY_CODE_TTL_MINUTES} 分钟内有效，仅可使用一次；请勿转发他人）`;
      const send = await this.#sendP2P(openId, text);
      delivered = send.ok;
      await this.#logEvent({
        direction: 'outbound',
        channel: 'bot_p2p',
        kind: 'verify_code',
        userId,
        openId,
        dedupeKey: `${traceId}:verify_code`,
        status: send.ok ? 'sent' : 'degraded',
        contentDigest: '[REDACTED:credential]',
        error: send.ok ? null : send.error ?? null,
        messageId: send.messageId ?? null,
        traceId,
      });
    }
    await this.#audit({ intent: 'verify_code_issue', actorId: userId, authz: 'ask', dlpResult: 'blocked', outputRef: `purpose=${purpose};delivered=${delivered}`, traceId });
    return { delivered, viaFeishu: !!openId, ttlMinutes: VERIFY_CODE_TTL_MINUTES };
  }

  /** 校验并单次消费验证码（限尝试次数、过期即失效；比对哈希，不存明文）。 */
  async consumeVerifyCode(userId: number, purpose: string, code: string): Promise<{ ok: boolean; reason?: string }> {
    const { rows } = await appPool.query(
      `SELECT id, code_hash, alg, attempts, max_attempts, consumed_at, expires_at > now() AS unexpired
         FROM icap_verify_challenge
        WHERE org_id=$1 AND user_id=$2 AND purpose=$3 AND consumed_at IS NULL
        ORDER BY created_at DESC LIMIT 1`,
      [ORG_ID, userId, purpose],
    );
    if (rows.length === 0) return { ok: false, reason: 'NO_CHALLENGE' };
    const ch = rows[0];
    if (!ch.unexpired) return { ok: false, reason: 'EXPIRED' };
    if (!canConsumeChallenge(false, Number(ch.attempts), Number(ch.max_attempts))) return { ok: false, reason: 'TOO_MANY_ATTEMPTS' };
    const norm = normalizeVerifyCode(code);
    if (!isVerifyCodeFormat(norm)) {
      await appPool.query(`UPDATE icap_verify_challenge SET attempts=attempts+1 WHERE id=$1`, [Number(ch.id)]);
      return { ok: false, reason: 'MALFORMED' };
    }
    const ok = await verifyPassword(norm, ch.code_hash as string, ch.alg as HashAlgo);
    if (!ok) {
      await appPool.query(`UPDATE icap_verify_challenge SET attempts=attempts+1 WHERE id=$1`, [Number(ch.id)]);
      return { ok: false, reason: 'INVALID' };
    }
    await appPool.query(`UPDATE icap_verify_challenge SET consumed_at=now() WHERE id=$1`, [Number(ch.id)]);
    await this.#audit({ intent: 'verify_code_consume', actorId: userId, authz: 'allow', outputRef: `purpose=${purpose}` });
    return { ok: true };
  }

  /** 入站事件留痕 + 幂等（message_id/event_id → dedupe_key）；重复事件不二次入库（回流骨架，P1）。 */
  async recordInbound(input: { eventId?: string; messageId?: string; openId?: string; text?: string }): Promise<{ duplicate: boolean; id: number }> {
    const dedupe = input.eventId ?? input.messageId ?? randomUUID();
    return this.#logEvent({
      direction: 'inbound',
      channel: 'bot_p2p',
      kind: 'inbound',
      openId: input.openId ?? null,
      dedupeKey: dedupe,
      status: 'received',
      contentDigest: this.#scrub(input.text ?? ''),
      eventId: input.eventId ?? null,
      messageId: input.messageId ?? null,
    });
  }

  // —— 内部 ——
  async #dispatchP2p(
    userId: number | null,
    openId: string | null,
    title: string,
    scrubbedBody: string,
    link: string | undefined,
    kind: 'notify',
    traceId?: string,
  ): Promise<NotifyResult> {
    const mode = resolveDeliveryMode(!!openId);
    const digest = buildDigest(scrubbedBody);
    if (mode === 'one_time_display' || !openId) {
      // 未绑定：降级站内/邮件（P1 通道），标记 degraded
      const status = this.#degrade('bot_p2p', 'not_bound');
      await this.#logEvent({ direction: 'outbound', channel: 'bot_p2p', kind, userId, dedupeKey: traceId ? `${traceId}:notify` : randomUUID(), status, contentDigest: digest, link: link ?? null, error: 'not_bound', traceId: traceId ?? null });
      return { mode: 'one_time_display', status, degraded: true };
    }
    const send = await this.#sendP2P(openId, this.#compose(title, scrubbedBody, link));
    const status: FeishuStatus = send.ok ? 'sent' : this.#degrade('bot_p2p', send.error ?? 'unknown');
    await this.#logEvent({ direction: 'outbound', channel: 'bot_p2p', kind, userId, openId, dedupeKey: traceId ? `${traceId}:notify` : randomUUID(), status, contentDigest: digest, link: link ?? null, error: send.ok ? null : send.error ?? null, messageId: send.messageId ?? null, traceId: traceId ?? null });
    await this.#audit({ intent: 'feishu_notify', actorId: userId, authz: 'allow', dlpResult: 'masked', outputRef: send.messageId ?? `status=${status}`, traceId });
    return { mode: 'p2p', status, degraded: status === 'degraded', messageId: send.messageId };
  }

  /** 解析当事人的飞书投递标识：open_id 优先，其次 M9-11 飞书账号/显式飞书账号，再次 person 邮箱。 */
  async #resolveFeishuTarget(target: ApprovalRecipient): Promise<ResolvedTarget | null> {
    let personId = target.personId != null ? Number(target.personId) : null;
    if (target.userId != null) {
      const { rows } = await appPool.query(`SELECT feishu_open_id, person_id FROM icap_user WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, Number(target.userId)]);
      if (rows.length > 0) {
        const openId = (rows[0].feishu_open_id as string | null) ?? null;
        if (openId && openId.trim()) return { id: openId.trim(), type: 'open_id' };
        if (personId == null && rows[0].person_id != null) personId = Number(rows[0].person_id);
      }
    }
    const explicitAccount = target.feishuAccount && target.feishuAccount.trim() && target.feishuAccount.trim() !== '—' ? target.feishuAccount.trim() : null;
    if (explicitAccount) return { id: explicitAccount, type: accountReceiveType(explicitAccount) };

    if (target.userId != null || personId != null) {
      const { rows } = await appPool.query(
        `SELECT feishu_account FROM quotation_signer
          WHERE org_id=$1 AND enabled=true AND deleted_at IS NULL
            AND (($2::bigint IS NOT NULL AND user_id=$2::bigint) OR ($3::bigint IS NOT NULL AND person_id=$3::bigint))
            AND feishu_account IS NOT NULL AND btrim(feishu_account) <> ''
          ORDER BY CASE WHEN $2::bigint IS NOT NULL AND user_id=$2::bigint THEN 0 ELSE 1 END, id LIMIT 1`,
        [ORG_ID, target.userId != null ? Number(target.userId) : null, personId],
      );
      const acc = rows[0]?.feishu_account as string | undefined;
      if (acc && acc.trim()) return { id: acc.trim(), type: accountReceiveType(acc.trim()) };
    }

    if (personId != null) {
      const { rows } = await appPool.query(`SELECT email FROM person WHERE id=$1`, [personId]);
      const email = (rows[0]?.email as string | null) ?? null;
      if (email && email.includes('@')) return { id: email.trim(), type: 'email' };
    }
    return null;
  }

  async #sendP2P(openId: string, text: string, receiveIdType: ReceiveIdType = 'open_id'): Promise<SendResult> {
    if (!this.enabled) return this.#mockSend();
    try {
      const token = await this.#tenantToken();
      const res = await fetch(`${FEISHU_BASE}/im/v1/messages?receive_id_type=${receiveIdType}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ receive_id: openId, msg_type: 'text', content: JSON.stringify({ text }) }),
      });
      const j = (await res.json()) as { code?: number; msg?: string; data?: { message_id?: string } };
      if (j.code === 0) return { ok: true, messageId: j.data?.message_id, mock: false };
      return { ok: false, error: `feishu_p2p:${String(j.code)}:${j.msg ?? ''}`, mock: false };
    } catch (e) {
      return { ok: false, error: `feishu_p2p_exc:${(e as Error).message}`, mock: false };
    }
  }

  async #post(url: string, payload: Record<string, unknown>, label: string): Promise<SendResult> {
    if (!this.enabled) return this.#mockSend();
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const j = (await res.json()) as { code?: number; msg?: string; data?: { message_id?: string } };
      if (j.code === 0) return { ok: true, messageId: j.data?.message_id, mock: false };
      return { ok: false, error: `${label}:${String(j.code)}:${j.msg ?? ''}`, mock: false };
    } catch (e) {
      return { ok: false, error: `${label}_exc:${(e as Error).message}`, mock: false };
    }
  }

  #mockSend(): SendResult {
    return { ok: true, messageId: `mock_${randomUUID().slice(0, 8)}`, mock: true };
  }

  async #tenantToken(): Promise<string> {
    const res = await fetch(`${FEISHU_BASE}/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: process.env.LARK_APP_ID, app_secret: process.env.LARK_APP_SECRET }),
    });
    const j = (await res.json()) as { tenant_access_token?: string };
    if (!j.tenant_access_token) throw new Error('no tenant_access_token');
    return j.tenant_access_token;
  }

  /** PII/凭据/成本脱敏（复用 domain DLP，100% 单测）——保证通知出站无 PII 全文。 */
  #scrub(body: string): string {
    const { masked } = maskDlp(body ?? '', ['pii', 'credential', 'cost']);
    return masked;
  }

  #compose(title: string, body: string, link?: string): string {
    return [title, body, link ? `详情：${link}` : ''].filter(Boolean).join('\n');
  }


  #degrade(channel: string, error: string): FeishuStatus {
    this.logger.warn(JSON.stringify({ event: 'feishu_degrade', channel, error, to: 'email/in-app' }));
    return 'degraded';
  }

  async #logEvent(f: {
    direction: 'inbound' | 'outbound';
    channel: 'group_webhook' | 'bot_p2p';
    kind: 'notify' | 'temp_password' | 'verify_code' | 'inbound';
    dedupeKey: string;
    status: FeishuStatus | 'received' | 'pending';
    contentDigest?: string | null;
    link?: string | null;
    error?: string | null;
    messageId?: string | null;
    eventId?: string | null;
    openId?: string | null;
    userId?: number | null;
    traceId?: string | null;
  }): Promise<{ duplicate: boolean; id: number }> {
    // 投递时刻（sent/received）在应用侧判定并作为独立参数绑定，避免同一 $n 复用于
    //   varchar 目标列与 CASE 比较导致 PG 类型推导冲突。
    const deliveredAt = f.status === 'sent' || f.status === 'received' ? new Date() : null;
    const ins = await appPool.query(
      `INSERT INTO feishu_event (org_id, direction, channel, kind, open_id, user_id, message_id, event_id, dedupe_key, status, content_digest, link, error, trace_id, delivered_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (org_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND deleted_at IS NULL DO NOTHING
       RETURNING id`,
      [
        ORG_ID,
        f.direction,
        f.channel,
        f.kind,
        f.openId ?? null,
        f.userId ?? null,
        f.messageId ?? null,
        f.eventId ?? null,
        f.dedupeKey,
        f.status,
        f.contentDigest ?? null,
        f.link ?? null,
        f.error ?? null,
        f.traceId ?? null,
        deliveredAt,
      ],
    );
    if (ins.rows.length > 0) return { duplicate: false, id: Number(ins.rows[0].id) };
    const ex = await appPool.query(`SELECT id FROM feishu_event WHERE org_id=$1 AND dedupe_key=$2 AND deleted_at IS NULL`, [ORG_ID, f.dedupeKey]);
    return { duplicate: true, id: Number(ex.rows[0]?.id ?? 0) };
  }

  async #audit(input: { intent: string; actorId: number | null; authz: 'allow' | 'ask' | 'deny'; dlpResult?: 'clean' | 'masked' | 'blocked'; outputRef?: string | null; traceId?: string | null }): Promise<void> {
    // 审计为交付留痕的一部分，await 保证落库且不产生游离 Promise（避免连接池关闭时竞态）。
    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, dlp_result, output_ref)
       VALUES ($1,$2,'system',$3,'feishu',$4,$5,$6,$7)`,
      [ORG_ID, input.traceId ?? randomUUID(), input.actorId, input.intent, input.authz, input.dlpResult ?? 'clean', input.outputRef ?? null],
    );
  }

  /** 最近出站留痕（看板/排障；摘要+状态，不含明文）。 */
  async recentEvents(limit = 50): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, direction, channel, kind, status, content_digest, link, error, created_at FROM feishu_event WHERE org_id=$1 ORDER BY created_at DESC LIMIT $2`,
      [ORG_ID, limit],
    );
    return rows;
  }
}

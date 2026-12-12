// 飞书集成 + 出站 + 临时密码直发 + 二次因子（WP-16 / M10-01/02/03、M9-05）。
// 飞书是渠道/端点，不是事实源：所有动作映射回 ICAP 身份（open_id↔用户一一对应），写动作经服务端 RBAC。
// 出站仅摘要+回链；PII 全文出域=0（digest 经 domain maskDlp 脱敏）；临时密码经机器人私聊直发本人、
//   管理员不见明文（未绑定走一次性展示兜底）；发送失败自动降级邮件/站内。投递/下发事件入审计（不含明文）。
// 凭据托管：LARK_APP_ID/SECRET；本阶段 ICAP_FEISHU_ENABLED!=true 或缺凭据 → mock（不发网络、结论一致可测）。
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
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

  /** open_id↔用户绑定维护（M10-01，仅 system_admin；feishu:bind）。 */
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

  /** M9-04 临时密码直发（M10-03）：绑定→私聊直发本人（管理员不见明文）；未绑定→一次性展示兜底。 */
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

  /** 敏感操作一次性验证码下发（M9-05）：仅存哈希、短 TTL、单次；经飞书私聊下发（不向调用方返回明文）。 */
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
    userId: number,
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

  async #sendP2P(openId: string, text: string): Promise<SendResult> {
    if (!this.enabled) return this.#mockSend();
    try {
      const token = await this.#tenantToken();
      const res = await fetch(`${FEISHU_BASE}/im/v1/messages?receive_id_type=open_id`, {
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

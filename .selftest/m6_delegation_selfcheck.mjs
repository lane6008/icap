// M6-06「事件委托」真实栈自检（迁移 0063）：
//   ① GET  /delegations 列表可读（含 demo_seed 灌入的 send_auth / deal_confirm 行），中文字段齐备
//   ② POST /delegations 校验：自委托拒绝、发件授权缺客户范围拒绝、同键重复登记 409
//   ③ 越归属发件：无委托 → 403 SEND_FORBIDDEN；登记 send_auth → 放行发出；撤销 → 恢复 403 拦截
//   ④ deal_confirm：登记写回 icap_user.delegated_confirmer_id，撤销清空（派生快照联动）
//   ⑤ 退役入口确认：POST /followup/exceptions 与 PATCH /identity/users/:id/delegated-confirmer 应 404
// 运行：node .selftest/m6_delegation_selfcheck.mjs   （需 API 在 3001、库已 migrate 0063 + demo_seed）
// 输出落盘：node .selftest/m6_delegation_selfcheck.mjs > .selftest/m6_delegation_selfcheck.out.txt 2>&1
// 数据面：只新增 inquiry_draft / event_delegation 行并在结尾删除（审计表仅追加，保留本次留痕）。
import { readFileSync, writeFileSync } from 'node:fs';

const OUT = 'e:/0-Qoder/0-ICAP/.selftest/m6_delegation_selfcheck.out.txt';
const lines = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  lines.push(s);
  console.log(s);
};

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const client = ownerPool;

const BASE = 'http://127.0.0.1:3001/api';
const fail = [];
const check = (name, ok, extra) => {
  log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra !== undefined ? ` :: ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`);
  if (!ok) fail.push(name);
};

async function signIn(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status} ${await r.text()}`);
  return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), user: (await r.json()).user };
}

async function api(cookie, method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie, connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* 非 JSON 原样保留 */
  }
  return { status: r.status, json, text };
}

const createdDraftIds = [];
let createdDelegationIds = [];
const REASON = '自检：M6-06 事件委托登记→发件放行→撤销恢复拦截';

try {
  const admin = await signIn('admin');
  log(`登录：admin=${admin.user?.userId}`);

  // ── ① 列表可读 ────────────────────────────────────────────
  const list = await api(admin.cookie, 'GET', '/delegations?limit=200');
  check('① GET /delegations 200', list.status === 200, { status: list.status });
  const rows = Array.isArray(list.json) ? list.json : (list.json?.items ?? []);
  check('① 列表含种子 send_auth', rows.some((r) => r.matter === 'send_auth'), rows.length);
  check('① 列表含种子 deal_confirm', rows.some((r) => r.matter === 'deal_confirm'), rows.map((r) => r.matter));
  const first = rows[0];
  check(
    '① 行形状带中文可用字段（delegator_name/delegatee_name/scope_text/until_text/status）',
    !!first && ['matter', 'delegator_name', 'delegatee_name', 'scope_text', 'until_text', 'status'].every((k) => k in first),
    first && Object.keys(first),
  );

  // ── ⑤ 旧入口退役 ──────────────────────────────────────────
  const oldEx = await api(admin.cookie, 'POST', '/followup/exceptions', { customerId: 1, personId: 1, reason: 'x' });
  check('⑤ POST /followup/exceptions 已下线（404）', oldEx.status === 404, oldEx.status);
  const oldDel = await api(admin.cookie, 'PATCH', '/identity/users/1/delegated-confirmer', { delegateeId: 2 });
  check('⑤ PATCH /identity/users/:id/delegated-confirmer 已下线（404）', oldDel.status === 404, oldDel.status);

  // ── ② 服务端校验 ──────────────────────────────────────────
  // 受托发件人：取一个 sales_rep（有 draft:create/approve/send）；委托人：销售主管 liushi。
  const repQ = await client.query(
    `SELECT u.id, u.person_id, u.username FROM icap_user u
       JOIN icap_user_role r ON r.user_id = u.id AND r.role_code = 'sales_rep'
      WHERE u.org_id=1 AND u.deleted_at IS NULL AND u.person_id IS NOT NULL AND u.status='active'
      ORDER BY u.id LIMIT 1`,
  );
  const accQ = await client.query(
    `SELECT u.id, u.person_id, u.username, u.delegated_confirmer_id FROM icap_user u WHERE u.org_id=1 AND u.username IN ('liushi','ailing')`,
  );
  const byName = Object.fromEntries(accQ.rows.map((r) => [r.username, r]));
  if (repQ.rows.length === 0 || !byName.liushi || !byName.ailing) throw new Error('缺少自检所需演示账号（sales_rep / liushi / ailing）');
  const zs = repQ.rows[0];
  const liu = byName.liushi;
  const confirmerBefore = liu.delegated_confirmer_id == null ? null : Number(liu.delegated_confirmer_id);
  const sender = await signIn(zs.username);
  log(`发件人=${zs.username}(user ${zs.id}/person ${zs.person_id}) 委托人=liushi(user ${liu.id})`);

  const selfDeleg = await api(admin.cookie, 'POST', '/delegations', {
    matter: 'send_auth',
    delegatorId: zs.id,
    delegateeId: zs.id,
    refType: 'customer',
    refId: 1,
    reason: REASON,
  });
  check('② 自委托被拒（400 且中文原因）', selfDeleg.status === 400, { s: selfDeleg.status, t: selfDeleg.text.slice(0, 160) });

  const noRef = await api(admin.cookie, 'POST', '/delegations', {
    matter: 'send_auth',
    delegatorId: liu.id,
    delegateeId: zs.id,
    reason: REASON,
  });
  check('② 发件授权未绑客户被拒（400）', noRef.status === 400, { s: noRef.status, t: noRef.text.slice(0, 160) });

  const badMatter = await api(admin.cookie, 'POST', '/delegations', {
    matter: 'quote_sign',
    delegatorId: liu.id,
    delegateeId: zs.id,
    reason: REASON,
  });
  check('② 事项不在值域被拒（400）', badMatter.status === 400, { s: badMatter.status });

  // ── ③ 越归属发件链路 ────────────────────────────────────
  // 候选线索：已背调通过且非红线 + 该渠道已有收件许可 + 已过 S4（发送不再推漏斗）
  //          + 客户归属人≠发件人 + 尚无生效中的同键委托（否则一上来就是放行态）。
  const cand = await client.query(
    `SELECT i.id AS inquiry_id, o.entity_id AS customer_id, c.company_name, o.owner_person_id, i.channel
       FROM inquiry i
       JOIN customer c ON c.id = i.customer_id AND c.deleted_at IS NULL
       JOIN LATERAL (
         SELECT ow.entity_id, ow.owner_person_id FROM ownership ow
          WHERE ow.org_id=i.org_id AND ow.entity_type='customer' AND ow.entity_id=i.customer_id AND ow.deleted_at IS NULL
          ORDER BY ow.id DESC LIMIT 1
       ) o ON TRUE
       JOIN LATERAL (
         SELECT br.light, br.review_status FROM background_report br
          WHERE br.org_id = i.org_id AND (br.inquiry_id = i.id OR br.customer_id = i.customer_id)
          ORDER BY br.created_at DESC LIMIT 1
       ) br ON TRUE
      WHERE i.org_id = 1 AND i.deleted_at IS NULL
        AND br.light <> 'red' AND br.review_status = 'approved'
        AND EXISTS (SELECT 1 FROM consent_record cr WHERE cr.org_id=1 AND cr.customer_id=i.customer_id AND cr.channel=i.channel AND cr.state='granted')
        AND (i.funnel_stage IN ('S6','S7','S8','lost') OR (i.funnel_stage = 'S5' AND i.funnel_sub_stage = 'S5-3'))
        AND o.owner_person_id IS DISTINCT FROM $1
        AND NOT EXISTS (SELECT 1 FROM event_delegation e WHERE e.org_id=1 AND e.matter='send_auth' AND e.delegatee_id=$2
                        AND e.ref_id = o.entity_id AND e.status='active' AND e.deleted_at IS NULL)
      ORDER BY i.id
      LIMIT 1`,
    [zs.person_id, zs.id],
  );
  if (cand.rows.length === 0) throw new Error('未找到可用线索（需已背调通过 + 渠道许可 + 已过 S4 + 非本人归属）');
  const target = cand.rows[0];
  log(`候选：inquiry=${target.inquiry_id} customer=${target.customer_id}(${target.company_name}) channel=${target.channel} owner_person=${target.owner_person_id} ≠ 发件人 person=${zs.person_id}`);

  async function makeApprovedDraft(cookie) {
    const c = await api(cookie, 'POST', '/followup/drafts', {
      inquiryId: Number(target.inquiry_id),
      kind: 'first_response',
      channel: target.channel,
      subject: 'Self-check follow-up note',
      body: 'Hello, following up on your earlier enquiry.',
    });
    if (c.status >= 400) throw new Error(`createDraft 失败 ${c.status} ${c.text.slice(0, 200)}`);
    const id = Number(c.json.id);
    createdDraftIds.push(id);
    const rv = await api(cookie, 'POST', `/followup/drafts/${id}/review`, { to: 'approved', reason: '自检审定' });
    if (rv.status >= 400) throw new Error(`review 失败 ${rv.status} ${rv.text.slice(0, 200)}`);
    return id;
  }

  const draftA = await makeApprovedDraft(sender.cookie);
  const sendBefore = await api(sender.cookie, 'POST', `/followup/drafts/${draftA}/send`, {});
  check('③ 无委托时越归属发件被拦（403 SEND_FORBIDDEN）', sendBefore.status === 403, { s: sendBefore.status, t: sendBefore.text.slice(0, 200) });

  const created = await api(admin.cookie, 'POST', '/delegations', {
    matter: 'send_auth',
    delegatorId: liu.id,
    delegateeId: zs.id,
    refType: 'customer',
    refId: Number(target.customer_id),
    until: '2027-12-31',
    reason: REASON,
  });
  check('③ 登记 send_auth 成功', created.status < 300 && !!created.json?.id, { s: created.status, t: created.text.slice(0, 200) });
  const edId = Number(created.json?.id);
  if (edId) createdDelegationIds.push(edId);

  const dup = await api(admin.cookie, 'POST', '/delegations', {
    matter: 'send_auth',
    delegatorId: liu.id,
    delegateeId: zs.id,
    refType: 'customer',
    refId: Number(target.customer_id),
    reason: REASON,
  });
  check('② 同键重复登记被拒（409 且中文提示已有生效中委托）', dup.status === 409, { s: dup.status, t: dup.text.slice(0, 200) });

  const sendAfter = await api(sender.cookie, 'POST', `/followup/drafts/${draftA}/send`, {});
  check('③ 委托生效后越归属发件放行（201/200 且 sent=true）', sendAfter.status < 300 && sendAfter.json?.sent === true, {
    s: sendAfter.status,
    t: sendAfter.text.slice(0, 200),
  });

  // PATCH 改期：把有效期改到过去时刻应被拒（合法日期口径）
  const badUntil = await api(admin.cookie, 'PATCH', `/delegations/${edId}`, { until: 'abc' });
  check('② PATCH 非法日期被拒（400）', badUntil.status === 400, { s: badUntil.status, t: badUntil.text.slice(0, 160) });
  const patchReason = await api(admin.cookie, 'PATCH', `/delegations/${edId}`, { reason: `${REASON}（已改期）` });
  check('② PATCH 改原因成功', patchReason.status < 300 && String(patchReason.json?.reason ?? '').includes('已改期'), { s: patchReason.status });

  const revoke = await api(admin.cookie, 'DELETE', `/delegations/${edId}`);
  check('④ DELETE 撤销成功且状态转 revoked', revoke.status < 300 && revoke.json?.status === 'revoked', { s: revoke.status, t: revoke.text.slice(0, 200) });

  const draftB = await makeApprovedDraft(sender.cookie);
  const sendRevoked = await api(sender.cookie, 'POST', `/followup/drafts/${draftB}/send`, {});
  check('③ 撤销后恢复拦截（403 SEND_FORBIDDEN）', sendRevoked.status === 403, { s: sendRevoked.status, t: sendRevoked.text.slice(0, 200) });

  const listAfter = await api(admin.cookie, 'GET', '/delegations?matter=send_auth&status=active&q=' + encodeURIComponent('自检'));
  const stillActive = (Array.isArray(listAfter.json) ? listAfter.json : []).filter((r) => r.id === edId);
  check('③ 撤销行不再出现在生效列表', stillActive.length === 0, stillActive.length);
  const listRevoked = await api(admin.cookie, 'GET', '/delegations?matter=send_auth&status=revoked&limit=200');
  const revokedSeen = (Array.isArray(listRevoked.json) ? listRevoked.json : []).some((r) => r.id === edId);
  check('③ 撤销行可在「已撤销」筛选项回溯（历史留档）', revokedSeen, listRevoked.status);

  // ── ④ deal_confirm 派生列联动（委托人用 liushi：种子的该事项登记在 boss 名下，不扰动）──────
  const hasDeal = await client.query(
    `SELECT id FROM event_delegation WHERE org_id=1 AND matter='deal_confirm' AND delegator_id=$1 AND status='active' AND deleted_at IS NULL LIMIT 1`,
    [liu.id],
  );
  if (hasDeal.rows.length > 0) {
    log('SKIP ④ liushi 已有生效中的成交确认受托，跳过派生列联动');
  } else {
    const d1 = await api(admin.cookie, 'POST', '/delegations', {
      matter: 'deal_confirm',
      delegatorId: Number(liu.id),
      delegateeId: zs.id,
      reason: REASON,
    });
    check('④ 登记 deal_confirm 成功', d1.status < 300 && !!d1.json?.id, { s: d1.status, t: d1.text.slice(0, 200) });
    const edId2 = Number(d1.json?.id);
    if (edId2) createdDelegationIds.push(edId2);
    const colAfter = await client.query(`SELECT delegated_confirmer_id FROM icap_user WHERE id=$1`, [liu.id]);
    check('④ 登记写回派生列 icap_user.delegated_confirmer_id', Number(colAfter.rows[0].delegated_confirmer_id) === Number(zs.id), {
      expected: zs.id,
      actual: colAfter.rows[0].delegated_confirmer_id,
    });
    const dupDeal = await api(admin.cookie, 'POST', '/delegations', {
      matter: 'deal_confirm',
      delegatorId: Number(liu.id),
      delegateeId: Number(byName.ailing.id),
      reason: REASON,
    });
    check('④ 同一委托人第二条成交确认受托被拒（409，uq_ed_deal 对齐单列）', dupDeal.status === 409, { s: dupDeal.status, t: dupDeal.text.slice(0, 160) });
    if (edId2) {
      const r2 = await api(admin.cookie, 'DELETE', `/delegations/${edId2}`);
      check('④ 撤销 deal_confirm 成功', r2.status < 300, { s: r2.status });
      const colCleared = await client.query(`SELECT delegated_confirmer_id FROM icap_user WHERE id=$1`, [liu.id]);
      check('④ 撤销清空派生列', colCleared.rows[0].delegated_confirmer_id === null, {
        actual: colCleared.rows[0].delegated_confirmer_id,
        confirmerBefore,
      });
    }
  }

  // ── 权限口径：一线岗不可见（zs 即 sales_rep） ──────────────────
  {
    const denied = await api(sender.cookie, 'GET', '/delegations');
    check(`权限：销售专员（${zs.username}）读委托列表被拒（403）`, denied.status === 403, { user: zs.username, s: denied.status });
  }
} catch (err) {
  check('脚本执行未抛异常', false, String(err && err.message ? err.message : err));
} finally {
  // 清理：硬删本次登记的委托（含已撤销行）+ 删除本次新增的草稿（审计表仅追加，保留留痕）
  if (createdDelegationIds.length > 0) {
    const affQ = await client
      .query(`SELECT delegator_id FROM event_delegation WHERE org_id=1 AND id = ANY($1::bigint[])`, [createdDelegationIds])
      .catch(() => ({ rows: [] }));
    const delegatorIds = [...new Set(affQ.rows.map((r) => Number(r.delegator_id)))];
    await client.query('DELETE FROM event_delegation WHERE org_id=1 AND id = ANY($1::bigint[])', [createdDelegationIds]).catch(() => {});
    // 派生快照回填：删行后按残留的生效 deal_confirm 重算（无则置 NULL），避免自检留下脏列值
    if (delegatorIds.length > 0) {
      await client
        .query(
          `UPDATE icap_user u SET delegated_confirmer_id = (
             SELECT e.delegatee_id FROM event_delegation e
              WHERE e.org_id=u.org_id AND e.matter='deal_confirm' AND e.delegator_id=u.id AND e.status='active' AND e.deleted_at IS NULL
              ORDER BY e.id DESC LIMIT 1)
            WHERE u.org_id=1 AND u.id = ANY($1::bigint[]) AND u.deleted_at IS NULL`,
          [delegatorIds],
        )
        .catch(() => {});
    }
  }
  if (createdDraftIds.length > 0) {
    await client
      .query(`UPDATE review_queue SET closed_at=now() WHERE org_id=1 AND queue_type='draft_review' AND ref_type='draft' AND ref_id = ANY($1::bigint[])`, [createdDraftIds])
      .catch(() => {});
    await client.query('DELETE FROM inquiry_draft WHERE org_id=1 AND id = ANY($1::bigint[])', [createdDraftIds]).catch(() => {});
  }
  log(`清理：删除委托 ${createdDelegationIds.length} 行、草稿 ${createdDraftIds.length} 行`);
  log(fail.length === 0 ? '\n==== M6-06 事件委托自检全部通过 ====' : `\n==== 失败 ${fail.length} 项：${fail.join(' | ')} ====`);
  writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  await client.end().catch(() => {});
  process.exit(fail.length === 0 ? 0 : 1);
}

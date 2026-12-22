// 三道关端到端集成测试（WP-05 门禁，真实库；无库跳过）。
// 覆盖：accepted 建档+入有效询盘、跨渠道查重合并（不重复建档）、过滤拦截、低置信转人工队列、软删同键复活、
//       M6-01 采集过滤销售地区（剔除国家→废单、非目标国→region_review 人工队列）、
//       M5-03 客户黑名单（拉黑客户新询盘→废单，解除后恢复采集）、
//       三道关旁路建档（废单改判 / 未过三关原始件人工放行）——只建查重锚点，admitted_at 仍为空，
//       入册 M5-03 由背调通过触发（见 diligence.service.test.ts）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { CalendarService } from '../sla/calendar.service.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import { TripgateService } from './triplegate.service.js';

const RUN = `wp05-${Date.now()}`;
const EMAIL = `buyer-${RUN}@wp05.test`;
// M5-03 拉黑自检客户：公司名带 Ltd，解除用例走同一行（不另建，避免残留）
const BL_EMAIL = `bl-${RUN}@wp05.test`;
const BL_COMPANY = 'Blacklist Test Ltd';
let dbReady = false;
const svc = new TripgateService(new CalendarService());
// 带合规规则的实例：①过滤关据此读取剔除/目标国家（末位位置参=compliance）
const svcRegion = new TripgateService(new CalendarService(), undefined, undefined, undefined, undefined, undefined, undefined, new ComplianceService());

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`); // 绕过仅追加触发器
    await c.query(`DELETE FROM funnel_event WHERE inquiry_id IN (SELECT id FROM inquiry WHERE external_ref LIKE 'wp05-%')`);
    await c.query(`DELETE FROM review_queue WHERE ref_id IN (SELECT id FROM inquiry WHERE external_ref LIKE 'wp05-%')`);
    await c.query(`DELETE FROM inquiry WHERE external_ref LIKE 'wp05-%'`);
    await c.query(`DELETE FROM contact WHERE email LIKE '%wp05.test'`);
    await c.query(`DELETE FROM customer WHERE dedup_key LIKE '%wp05.test' OR company_name = 'Blacklist Test Ltd'`);
    await c.query(`DELETE FROM inquiry_raw WHERE external_ref LIKE 'wp05-%'`);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

/** collection_filter 现值快照（config + active），供国别用例临时改写后原样还原。 */
type RuleSnapshot = { config: string; active: boolean } | null;
let ruleSnapshot: RuleSnapshot = null;

async function takeRuleSnapshot(): Promise<void> {
  const { rows } = await appPool.query(`SELECT config::text AS config, active FROM compliance_rule WHERE org_id=1 AND code='collection_filter' LIMIT 1`);
  ruleSnapshot = rows[0] ? { config: String(rows[0].config), active: Boolean(rows[0].active) } : null;
}

async function restoreRule(): Promise<void> {
  if (!ruleSnapshot) return;
  await appPool.query(`UPDATE compliance_rule SET config=$1::jsonb, active=$2, updated_at=now() WHERE org_id=1 AND code='collection_filter'`, [
    ruleSnapshot.config,
    ruleSnapshot.active,
  ]);
}

/** 临时写入剔除/目标清单并强制规则上线（只动这两键，其余阈值保持现值）。 */
async function setRegionFilter(excludedCountries: string[], targetCountries: string[]): Promise<void> {
  await appPool.query(
    `UPDATE compliance_rule
        SET config = jsonb_set(jsonb_set(config, '{excludedCountries}', $1::jsonb), '{targetCountries}', $2::jsonb),
            active = true, updated_at = now()
      WHERE org_id = 1 AND code = 'collection_filter'`,
    [JSON.stringify(excludedCountries), JSON.stringify(targetCountries)],
  );
}

async function ingest(body: string, subject: string | null, ref: string): Promise<number> {
  // 与真实 ingest 一致的幂等语义：同 (org,channel,external_ref) 命中已有台账则复用，不重复插入。
  const ins = await appPool.query(
    `INSERT INTO inquiry_raw (org_id, channel, external_ref, raw_subject, raw_body, received_at, fetched_at, trace_id)
     VALUES (1,'website',$1,$2,$3,now(),now(),$4)
     ON CONFLICT (org_id, channel, external_ref) WHERE external_ref IS NOT NULL DO NOTHING
     RETURNING id`,
    [ref, subject, body, `t-${ref}`],
  );
  if (ins.rows[0]) return Number(ins.rows[0].id);
  const back = await appPool.query(
    `SELECT id FROM inquiry_raw WHERE org_id=1 AND channel='website' AND external_ref=$1`,
    [ref],
  );
  return Number(back.rows[0].id);
}

beforeAll(async () => {
  if (dbReady) {
    await purge();
    await takeRuleSnapshot();
  }
});
afterAll(async () => {
  if (dbReady) {
    await restoreRule();
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('TripgateService（真实库）', () => {
  it('干净询盘 → accepted：建客户 + 有效询盘 + S1 事件', async () => {
    const rawId = await ingest(`We need 500 pcs LED panels ship to Los Angeles, contact ${EMAIL}, budget $12000`, 'LED Panel Order', `${RUN}-ok`);
    const out = await svc.processRaw(rawId);
    expect(out.disposition).toBe('accepted');
    expect(out.customerId).not.toBeNull();
    expect(out.inquiryId).not.toBeNull();
    const q = await appPool.query(`SELECT status, funnel_stage, level, customer_id FROM inquiry WHERE id=$1`, [out.inquiryId]);
    expect(q.rows[0].status).toBe('active');
    expect(q.rows[0].funnel_stage).toBe('S1');
    // 三道关只建「查重锚点」，不写 admitted_at：入 M5-03 台账要等背调通过（迁移 0068）
    const adm = await appPool.query(`SELECT admitted_at, admitted_by, admitted_source FROM customer WHERE id=$1`, [out.customerId]);
    expect(adm.rows[0].admitted_at).toBeNull();
    expect(adm.rows[0].admitted_source).toBeNull();
    const ev = await appPool.query(`SELECT event_type FROM funnel_event WHERE inquiry_id=$1`, [out.inquiryId]);
    expect(ev.rows.some((r) => r.event_type === 'ingest')).toBe(true);
  });

  it('同邮箱跨渠道 → 查重合并（不重复建档，复用同一客户）', async () => {
    const r1 = await ingest(`500 pcs LED, ${EMAIL}`, 'Order A', `${RUN}-d1`);
    const a = await svc.processRaw(r1);
    const r2 = await ingest(`another 200 pcs LED panels, ${EMAIL}`, 'Order B', `${RUN}-d2`);
    const b = await svc.processRaw(r2);
    expect(a.customerId).not.toBeNull();
    expect(b.customerId).toBe(a.customerId); // 合并到同一客户
    const cnt = await appPool.query(`SELECT count(*)::int n FROM customer WHERE dedup_key = $1`, [`email:${EMAIL}`]);
    expect(cnt.rows[0].n).toBe(1); // 不重复建档
  });

  it('钓鱼/欺诈 → rejected：不建客户', async () => {
    const rawId = await ingest(`Send via western union wire transfer, give me bank details, free sample catalog`, 'Urgent', `${RUN}-rej`);
    const out = await svc.processRaw(rawId);
    expect(out.disposition).toBe('rejected');
    expect(out.customerId).toBeNull();
  });

  it('要素缺失/低置信 → review：入人工队列', async () => {
    const rawId = await ingest(`hello`, null, `${RUN}-rev`);
    const out = await svc.processRaw(rawId);
    expect(out.disposition).toBe('review');
    const rq = await appPool.query(`SELECT queue_type FROM review_queue WHERE ref_id=$1`, [out.inquiryId]);
    expect(rq.rows.length).toBeGreaterThan(0);
  });

  it('软删后同 external_ref → 复活（复用同 id，清软删，记 revive 事件）', async () => {
    const rawId = await ingest(`900 pcs solar lamps, ${EMAIL} ship to Houston`, 'Revive Test', `${RUN}-rv`);
    const first = await svc.processRaw(rawId);
    const inqId = first.inquiryId!;
    // 软删
    await appPool.query(`UPDATE inquiry SET deleted_at=now() WHERE id=$1`, [inqId]);
    // 重新采集同键
    const rawId2 = await ingest(`900 pcs solar lamps restock, ${EMAIL}`, 'Revive Test 2', `${RUN}-rv`);
    const second = await svc.processRaw(rawId2);
    expect(second.inquiryId).toBe(inqId); // 复用，不新建
    expect(second.revived).toBe(true);
    const chk = await appPool.query(`SELECT deleted_at FROM inquiry WHERE id=$1`, [inqId]);
    expect(chk.rows[0].deleted_at).toBeNull(); // 复活清软删
    const ev = await appPool.query(`SELECT event_type FROM funnel_event WHERE inquiry_id=$1`, [inqId]);
    expect(ev.rows.some((r) => r.event_type === 'revive')).toBe(true);
  });

  it('M6-01 剔除国家 → rejected 废单：不建档，①过滤关留痕 excluded_country', async () => {
    await setRegionFilter(['PT', 'IR'], []);
    const rawId = await ingest(`We are a distributor, Country: Portugal, need 300 pcs LED panels`, 'PT Order', `${RUN}-cf-ex`);
    const out = await svcRegion.processRaw(rawId);
    expect(out.disposition).toBe('rejected');
    expect(out.customerId).toBeNull();
    expect(out.reasons.some((r) => r.includes('剔除国家'))).toBe(true);
    const q = await appPool.query(`SELECT status, triage->'filter'->>'category' AS cat, triage->'filter'->'countries' AS countries FROM inquiry WHERE id=$1`, [out.inquiryId]);
    expect(q.rows[0].status).toBe('rejected');
    expect(q.rows[0].cat).toBe('excluded_country');
    expect(JSON.parse(JSON.stringify(q.rows[0].countries))).toEqual(['PT']);
    await restoreRule();
  });

  it('M6-01 非目标国（目标清单非空）→ review + region_review 人工队列；剔除清单为空不拦', async () => {
    await setRegionFilter([], ['DE', 'FR']);
    const rawId = await ingest(`Country: Brazil, please quote 400 pcs of fittings, budget $8000`, 'BR Order', `${RUN}-cf-tg`);
    const out = await svcRegion.processRaw(rawId);
    expect(out.disposition).toBe('review');
    const q = await appPool.query(`SELECT triage->'filter'->>'category' AS cat FROM inquiry WHERE id=$1`, [out.inquiryId]);
    expect(q.rows[0].cat).toBe('outside_target');
    const rq = await appPool.query(`SELECT queue_type, priority FROM review_queue WHERE ref_id=$1`, [out.inquiryId]);
    expect(rq.rows.some((r) => r.queue_type === 'region_review')).toBe(true);
    await restoreRule();
  });

  it('M6-01 两份清单均空 → 国别不参与判定（正常询盘仍 accepted）', async () => {
    await setRegionFilter([], []);
    const rawId = await ingest(`Country: Nigeria, 260 pcs solar street light, contact ${RUN}-ng@wp05.test`, 'NG Order', `${RUN}-cf-none`);
    const out = await svcRegion.processRaw(rawId);
    expect(out.disposition).toBe('accepted');
    await restoreRule();
  });

  // M5-03 拉黑：只按强键精确命中（联系人邮箱 / 公司名归一），命中即①过滤关废单，不建档、inquiry_raw 仅追加留痕
  it('M5-03 拉黑客户（联系人邮箱命中）→ rejected 废单：不建档，留痕 blacklisted', async () => {
    const cust = await appPool.query(
      `INSERT INTO customer (org_id, company_name, country, blacklist_state, blacklisted_at, blacklist_reason)
       VALUES (1, $1, 'DE', 'blacklisted', now(), '自检：竞对套价') RETURNING id`,
      [BL_COMPANY],
    );
    const customerId = Number(cust.rows[0].id);
    await appPool.query(`INSERT INTO contact (org_id, customer_id, email) VALUES (1, $1, $2)`, [customerId, BL_EMAIL]);
    const rawId = await ingest(`We need 500 pcs LED panels ship to Los Angeles, write to ${BL_EMAIL}, budget $12000`, 'LED Order', `${RUN}-bl-mail`);
    const out = await svc.processRaw(rawId);
    expect(out.disposition).toBe('rejected');
    expect(out.customerId).toBeNull(); // 拉黑询盘不建客户、不进有效询盘
    expect(out.reasons.some((r) => r.includes('已拉黑') && r.includes('竞对套价'))).toBe(true);
    const q = await appPool.query(`SELECT status, customer_id, triage->'filter'->>'category' AS cat FROM inquiry WHERE id=$1`, [out.inquiryId]);
    expect(q.rows[0].status).toBe('rejected');
    expect(q.rows[0].customer_id).toBeNull();
    expect(q.rows[0].cat).toBe('blacklisted');
    const rawKeep = await appPool.query(`SELECT count(*)::int n FROM inquiry_raw WHERE id=$1`, [rawId]);
    expect(rawKeep.rows[0].n).toBe(1); // 仅追加台账不被静默丢弃
  });

  it('M5-03 拉黑客户（公司名归一命中 Ltd/Limited）→ rejected：且优先于噪声判定', async () => {
    const rawId = await ingest(`Send via western union, free sample catalog, from Blacklist Test Limited`, 'Quote', `${RUN}-bl-comp`);
    const out = await svc.processRaw(rawId, { identityHints: { companyName: 'Blacklist Test Limited' } });
    expect(out.disposition).toBe('rejected');
    const q = await appPool.query(`SELECT triage->'filter'->>'category' AS cat FROM inquiry WHERE id=$1`, [out.inquiryId]);
    expect(q.rows[0].cat).toBe('blacklisted'); // 而非 phishing/price_fishing
    expect(out.reasons.some((r) => r.includes('已拉黑'))).toBe(true);
  });

  // 入册闸门已后置到背调通过（用户 2026-12-21 口径）：既往只有 AI accepted 建档，两条人工旁路
  //   （废单改判为有效、未过三关的原始件人工放行）customer_id 恒为 NULL，这类客户连查重锚点都没有。
  it('废单改判为有效 → 自动补建客户并回写 inquiry.customer_id（生命周期 lead、未入册）', async () => {
    const rawId = await ingest(
      `Send via western union wire transfer, free sample catalog, contact rej-${RUN}@wp05.test`,
      'Suspicious Order',
      `${RUN}-adj`,
    );
    const first = await svc.processRaw(rawId);
    expect(first.disposition).toBe('rejected');
    expect(first.customerId).toBeNull(); // 废单阶段确实不建档
    const out = await svc.adjudicate({
      rawId,
      to: 'active',
      reason: '自检：人工复核确认为真实买家',
      actorUserId: null,
      gates: { filter: 'pass' },
    });
    expect(out.customerId).not.toBeNull(); // 强键命中既有客户时复用不重建（查重同一口径），故不断言新建档
    const q = await appPool.query(`SELECT customer_id, status FROM inquiry WHERE id=$1`, [out.inquiryId]);
    expect(q.rows[0].status).toBe('active');
    expect(Number(q.rows[0].customer_id)).toBe(Number(out.customerId));
    const c = await appPool.query(`SELECT lifecycle_stage, company_name, admitted_at FROM customer WHERE id=$1`, [out.customerId]);
    expect(c.rows.length).toBe(1);
    expect(c.rows[0].lifecycle_stage).toBe('lead'); // 自动建档只写能确定的画像，其余留空交人工补
    expect(c.rows[0].company_name).toBeTruthy();
    expect(c.rows[0].admitted_at).toBeNull(); // 人工旁路建档同样只是线索，不入 M5-03 台账
  });

  it('未过三道关的原始件 → 人工放行：自动建档（未入册）+ 挂客户 + 画像回填国别', async () => {
    const rawId = await ingest(
      `We need 300 pcs LED panels, Country: Germany, contact rel-${RUN}@wp05.test`,
      'Manual Release Order',
      `${RUN}-release`,
    );
    const out = await svc.adjudicate({
      rawId,
      to: 'active',
      level: 'B',
      reason: '自检：采集器故障未过三道关，人工核验后放行',
      actorUserId: null,
      gates: { filter: 'pass', identify: 'complete', dedup: 'new' },
    });
    expect(out.status).toBe('active');
    expect(out.customerId).not.toBeNull();
    const q = await appPool.query(
      `SELECT i.customer_id, i.status, i.funnel_stage,
              i.triage->'dedup'->>'decision' AS dedup, i.triage->'dedup'->>'manual' AS dedup_manual,
              c.dedup_key, c.lifecycle_stage, c.country, c.source_channel, c.admitted_at, c.admitted_source
         FROM inquiry i JOIN customer c ON c.id = i.customer_id WHERE i.id=$1`,
      [out.inquiryId],
    );
    expect(q.rows.length).toBe(1); // 询盘已挂客户，不是孤儿单
    expect(q.rows[0].status).toBe('active');
    expect(q.rows[0].funnel_stage).toBe('S1');
    expect(q.rows[0].dedup).toBe('new');
    expect(q.rows[0].dedup_manual).toBe('true'); // 人工结论标 manual，与 AI 判定区分
    expect(q.rows[0].lifecycle_stage).toBe('lead');
    expect(q.rows[0].country).toBe('DE'); // 正文结构化国别自动回填
    expect(q.rows[0].source_channel).toBe('website');
    expect(q.rows[0].admitted_at).toBeNull(); // 放行只落锚点，入册等背调
    expect(q.rows[0].admitted_source).toBeNull();
    const cnt = await appPool.query(`SELECT count(*)::int n FROM customer WHERE dedup_key=$1`, [`email:rel-${RUN}@wp05.test`]);
    expect(cnt.rows[0].n).toBe(1); // 只建一份档
  });

  it('M5-03 解除拉黑 → 同邮箱新询盘不再被拦（恢复正常采集）', async () => {
    await appPool.query(
      `UPDATE customer SET blacklist_state='released', blacklisted_at=NULL, blacklist_reason=NULL,
              released_at=now(), release_reason='自检：已澄清误拉黑' WHERE company_name=$1`,
      [BL_COMPANY],
    );
    const rawId = await ingest(`We need 500 pcs LED panels ship to Los Angeles, write to ${BL_EMAIL}, budget $12000`, 'LED Order 2', `${RUN}-bl-rel`);
    const out = await svc.processRaw(rawId);
    expect(out.disposition).not.toBe('rejected');
    const q = await appPool.query(`SELECT triage->'filter'->>'category' AS cat FROM inquiry WHERE id=$1`, [out.inquiryId]);
    expect(q.rows[0].cat).not.toBe('blacklisted');
  });
});

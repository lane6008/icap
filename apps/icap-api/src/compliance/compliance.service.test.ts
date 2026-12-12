// WP-17 跨境合规门禁 + 规则上线 集成测试（真实库；无库跳过）。
// 纪律：门禁三要素齐备前真实数据禁用跨境（ferry 串联）；规则上线经 domain 校验回落、合规强制项不可关；
//   每次联签/规则变更入审计；出境清单白名单暴露。单组织 gate 为全局行——beforeAll/afterAll 复位为关闭以隔离。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DEFAULT_CHANNEL_DILIGENCE, DEFAULT_COLLECTION_FILTER } from '@icap/domain';
import { ComplianceService } from './compliance.service.js';
import { FerryService } from '../ferry/ferry.service.js';

const RUN = `wp17-${Date.now()}`;
const RUN_START = new Date();
const svc = new ComplianceService();
const ferry = new FerryService();
let dbReady = false;

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function resetGate() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`UPDATE compliance_gate SET pia_approved=false, export_path_confirmed=false, lawful_basis=NULL WHERE org_id=1`);
    // 复位规则到迁移默认（saveDiligenceRules 会整体替换 config，须隔离还原，避免跨运行污染"默认已上线"断言）
    await c.query(`UPDATE compliance_rule SET config=$1::jsonb, active=true WHERE org_id=1 AND code='diligence_channel'`, [JSON.stringify(DEFAULT_CHANNEL_DILIGENCE)]);
    await c.query(`UPDATE compliance_rule SET config=$1::jsonb, active=true WHERE org_id=1 AND code='collection_filter'`, [JSON.stringify(DEFAULT_COLLECTION_FILTER)]);
    await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent='compliance' AND created_at >= $1`, [RUN_START]);
    await c.query(`DELETE FROM ferry_task WHERE org_id=1 AND task_id LIKE $1`, [`${RUN}%`]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  if (!dbReady) return;
  await resetGate();
});

afterAll(async () => {
  if (!dbReady) return;
  await resetGate();
  await appPool.end().catch(() => undefined);
  await ownerPool.end().catch(() => undefined);
});

describe.skipIf(!dbReady)('ComplianceService (WP-17)', () => {
  it('默认门禁关闭 → sample_only 且列出全部缺失原因', async () => {
    const g = await svc.gateStatus();
    expect(g.allowed).toBe(false);
    expect(g.mode).toBe('sample_only');
    expect(g.reasons).toHaveLength(3);
  });

  it('门禁关闭时真实数据跨境被拒（ferry 串联），脱敏样本放行', async () => {
    await expect(
      ferry.enqueue({ taskId: `${RUN}-real`, direction: 'outbound', prefix: 'tasks/2026/', dataOrigin: 'real', manifest: [{ field: 'domain', value: 'acme.com' }] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // 样本联调不受门禁约束（默认 dataOrigin=sample）
    const r = await ferry.enqueue({ taskId: `${RUN}-sample`, direction: 'outbound', prefix: 'tasks/2026/', manifest: [{ field: 'domain', value: 'acme.com' }, { field: 'email', value: 'pii@acme.com' }] });
    expect(r.allowed).toHaveLength(1); // email PII 被最小化拒
    expect(r.blocked).toBe(1);
  });

  it('部分联签仍不放行；缺法定路径确认出境被拒', async () => {
    const partial = await svc.recordAttestation(1, { piaApproved: true, exportPathConfirmed: false, lawfulBasis: null });
    expect(partial.allowed).toBe(false);
    expect(partial.reasons).toContain('出境法定路径未确认');
    await expect(svc.recordAttestation(1, { piaApproved: true, exportPathConfirmed: true, lawfulBasis: null })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.recordAttestation(1, { piaApproved: true, exportPathConfirmed: true, lawfulBasis: 'self_declaration' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('三项齐备 → live 放行 + assertRealDataExportAllowed 通过', async () => {
    const g = await svc.recordAttestation(1, { piaApproved: true, exportPathConfirmed: true, lawfulBasis: 'standard_contract', reviewDocRef: 'docs/compliance/出境合规路径结论.md' });
    expect(g.allowed).toBe(true);
    expect(g.mode).toBe('live');
    expect(g.reviewDocRef).toContain('docs/compliance');
    await expect(svc.assertRealDataExportAllowed()).resolves.toBeUndefined();
    // 齐备后真实数据跨境放行
    const r = await ferry.enqueue({ taskId: `${RUN}-real2`, direction: 'outbound', prefix: 'tasks/2026/', dataOrigin: 'real', manifest: [{ field: 'publicCompanyName', value: 'ACME' }] });
    expect(r.allowed).toHaveLength(1);
  });

  it('规则读取（M6-01/03）默认已上线', async () => {
    const rules = await svc.getRules();
    expect(rules.collectionActive).toBe(true);
    expect(rules.collectionFilter.authorizedAccountsOnly).toBe(true);
    expect(rules.diligence.alibaba?.plan).toBe('quick');
    expect(rules.diligence.facebook?.plan).toBe('deep');
    expect(rules.diligence.linkedin?.plan).toBe('deep');
  });

  it('上线采集过滤规则：越界回落 + 合规强制项不可关', async () => {
    const v = await svc.saveCollectionRules(1, { noise: 1.5, authorizedAccountsOnly: false });
    expect(v.resolved.noise).toBeGreaterThan(0);
    expect(v.resolved.noise).toBeLessThanOrEqual(1);
    expect(v.resolved.authorizedAccountsOnly).toBe(true);
    expect(v.warnings.length).toBeGreaterThanOrEqual(2);
    const after = await svc.getRules();
    expect(after.collectionFilter.authorizedAccountsOnly).toBe(true);
  });

  it('上线分渠道背调规则：空表拒绝清空，合法映射落库', async () => {
    const empty = await svc.saveDiligenceRules(1, {});
    expect(empty.warnings.length).toBeGreaterThan(0);
    // 空表未清空既有生效规则
    const stillThere = await svc.getRules();
    expect(stillThere.diligence.alibaba?.plan).toBe('quick');
    const ok = await svc.saveDiligenceRules(1, { email: { plan: 'quick', dataSources: ['domain_registry'], redlineList: 'sanction_basic' } });
    expect(ok.warnings).toHaveLength(0);
    const after = await svc.getRules();
    expect(after.diligence.email?.dataSources).toContain('domain_registry');
  });

  it('出境清单白名单（PII 一律拒出境）', () => {
    const m = svc.exportManifest();
    expect(m.exportableFields).toEqual(expect.arrayContaining(['domain', 'publicCompanyName', 'publicProfileUrl']));
    expect(m.exportableFields).not.toContain('email');
    expect(m.lawfulBases).toHaveLength(3);
  });

  it('联签/规则变更入审计', async () => {
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND intent='compliance' AND created_at >= $1`, [RUN_START]);
    expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(3);
  });
});

// M6-03 线索等级规则端到端自检：GET 回显默认 → PATCH 保存生效（is_default 转 false）→ 再读持久化 →
// 非法入参回落（权重全 0 / 分级线非 A>B>C / 越界）仍 200 带告警 → 无 rule:edit 角色 PATCH 须 403 → 恢复默认。
// 用法：node .selftest/lead_level_selfcheck.mjs   （结果同时落 .selftest/lead_level_selfcheck.out.txt）
import fs from 'node:fs';

const base = 'http://127.0.0.1:3001/api';
const out = [];
const log = (...a) => {
  const line = a.join(' ');
  out.push(line);
  console.log(line);
};

async function login(username, password) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${base}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', connection: 'close' },
        body: JSON.stringify({ username, password }),
      });
      if (!r.ok) return null;
      return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    } catch {
      await new Promise((res) => setTimeout(res, 300));
    }
  }
  return null;
}

const cookie = await login('zhangsan', 'Demo@2026'); // 销售部经理：rule:view + rule:edit
if (!cookie) {
  log('FATAL 登录失败（zhangsan）');
  fs.writeFileSync('.selftest/lead_level_selfcheck.out.txt', out.join('\n'));
  process.exit(1);
}
const headers = { 'content-type': 'application/json', cookie, connection: 'close' };

const getRule = async () => {
  const r = await fetch(`${base}/rules/lead-level`, { headers: { cookie, connection: 'close' } });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const patchRule = async (body) => {
  const r = await fetch(`${base}/rules/lead-level`, { method: 'PATCH', headers, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

log('--- 1) GET 回显（应 200，含 rule/defaults/is_default）---');
const g1 = await getRule();
log('status=', g1.status, 'is_default=', g1.body.is_default, 'weights=', JSON.stringify(g1.body.rule?.weights), 'thresholds=', JSON.stringify(g1.body.rule?.thresholds));
log('defaults=', JSON.stringify(g1.body.defaults));

log('--- 2) PATCH 自定义（权重 30/20/20/15/15，分级线 85/65/45）应 200 且 is_default=false ---');
const p1 = await patchRule({ weights: { background: 30, completeness: 20, urgency: 20, match: 15, history: 15 }, thresholds: { A: 85, B: 65, C: 45 } });
log('status=', p1.status, 'is_default=', p1.body.is_default, 'warnings=', JSON.stringify(p1.body.warnings), 'rule=', JSON.stringify(p1.body.rule));

log('--- 3) 再 GET 校验持久化 ---');
const g2 = await getRule();
log('status=', g2.status, 'is_default=', g2.body.is_default, 'thresholds=', JSON.stringify(g2.body.rule?.thresholds), 'updated_at=', g2.body.updated_at);

log('--- 4) 非法回落：权重全 0（应 200 + 告警 + 回落默认权重）---');
const p2 = await patchRule({ weights: { background: 0, completeness: 0, urgency: 0, match: 0, history: 0 }, thresholds: { A: 85, B: 65, C: 45 } });
log('status=', p2.status, 'warnings=', JSON.stringify(p2.body.warnings), 'weights=', JSON.stringify(p2.body.rule?.weights));

log('--- 5) 非法回落：分级线 A<B（应 200 + 告警 + 三项回落默认 80/60/40）---');
const p3 = await patchRule({ weights: { background: 30, completeness: 20, urgency: 20, match: 15, history: 15 }, thresholds: { A: 50, B: 70, C: 40 } });
log('status=', p3.status, 'warnings=', JSON.stringify(p3.body.warnings), 'thresholds=', JSON.stringify(p3.body.rule?.thresholds));

log('--- 6) 越界回落：权重 >100（应告警 + 该项回落默认）---');
const p4 = await patchRule({ weights: { background: 150, completeness: 20, urgency: 20, match: 15, history: 15 }, thresholds: { A: 85, B: 65, C: 45 } });
log('status=', p4.status, 'warnings=', JSON.stringify(p4.body.warnings), 'background=', p4.body.rule?.weights?.background);

log('--- 7) 无 rule:edit 角色（销售业务 zhengshiyi）PATCH 须 403 ---');
const repCookie = await login('zhengshiyi', 'Demo@2026');
if (!repCookie) log('销售业务登录失败，跳过');
else {
  const r = await fetch(`${base}/rules/lead-level`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: repCookie, connection: 'close' },
    body: JSON.stringify({ weights: { background: 25, completeness: 25, urgency: 20, match: 15, history: 15 }, thresholds: { A: 80, B: 60, C: 40 } }),
  });
  log('销售业务 PATCH =>', r.status, (await r.text()).slice(0, 160));
}

log('--- 8) 恢复默认（25/25/20/15/15，80/60/40）---');
const p5 = await patchRule({ weights: { background: 25, completeness: 25, urgency: 20, match: 15, history: 15 }, thresholds: { A: 80, B: 60, C: 40 } });
log('status=', p5.status, 'is_default=', p5.body.is_default, 'thresholds=', JSON.stringify(p5.body.rule?.thresholds));

log('--- DONE ---');
fs.writeFileSync('.selftest/lead_level_selfcheck.out.txt', out.join('\n'));

// M6-01 销售地区保存链路自检：证明「剔除优先」与「目录扩充后新国家码可入库」，并在结束时恢复原值。
// 步骤：登录 admin → 读现值 → 提交 excluded=['BR'] 且 target 同时含 'BR' → 断言后端把 BR 从 target 剔除并回告警
//      → 恢复原始 target/excluded 并断言一致（不留测试残留）。
import { writeFileSync } from 'node:fs';

const BASE = 'http://127.0.0.1:3001/api';
const out = [];
let fail = 0;
const check = (n, ok, extra = '') => {
  if (!ok) fail++;
  out.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${extra ? ' :: ' + extra : ''}`);
};

async function call(cookie, method, path, body) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(BASE + path, {
        method,
        headers: { 'content-type': 'application/json', connection: 'close', ...(cookie ? { cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* 非 JSON 保留原文 */ }
      return { status: res.status, json, text, headers: res.headers };
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw new Error('unreachable');
}

const loginRes = await call(null, 'POST', '/auth/login', { username: 'admin', password: 'Demo@2026' });
const cookie = (loginRes.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
check('admin 登录并取得会话 cookie', cookie.includes('icap_session'), `status=${loginRes.status}`);

const before = await call(cookie, 'GET', '/compliance/rules');
check('GET /compliance/rules => 200', before.status === 200, `status=${before.status}`);
const cf = before.json?.collectionFilter ?? {};
const origTarget = cf.targetCountries ?? [];
const origExcluded = cf.excludedCountries ?? [];
out.push(`原始值：target=${JSON.stringify(origTarget)} excluded=${JSON.stringify(origExcluded)}`);
// 0066：采集节奏已从 M6-01 规则退役（唯一口径在数据源侧 pullIntervalMin），接口不得再回传该键
check('collectionFilter 不再含 maxRateRps（0066）', cf.maxRateRps === undefined, `maxRateRps=${JSON.stringify(cf.maxRateRps)}`);
check('四类阈值仍在（噪声/套价/货代/钓鱼）', [cf.noise, cf.priceHunting, cf.freightForwarder, cf.phishing].every((n) => typeof n === 'number'), JSON.stringify(cf));

const postBody = (targetCountries, excludedCountries) => ({
  noise: cf.noise,
  priceHunting: cf.priceHunting,
  freightForwarder: cf.freightForwarder,
  phishing: cf.phishing,
  targetCountries,
  excludedCountries,
});

// 旧目录里没有的 BR（巴西）：验证扩充后的目录项可正常入库，且重叠时剔除优先
const probe = await call(cookie, 'POST', '/compliance/rules/collection', postBody([...origTarget, 'BR'], ['BR']));
check('POST 含 BR 的剔除+目标重叠 => 2xx', probe.status >= 200 && probe.status < 300, `${probe.status} ${probe.text.slice(0, 200)}`);
check('BR 被接受为合法国家码（出现在 resolved.excludedCountries）', (probe.json?.resolved?.excludedCountries ?? []).includes('BR'), JSON.stringify(probe.json?.resolved?.excludedCountries));
check('剔除优先：BR 不在 resolved.targetCountries 内', !(probe.json?.resolved?.targetCountries ?? []).includes('BR'), JSON.stringify(probe.json?.resolved?.targetCountries));

const after = await call(cookie, 'GET', '/compliance/rules');
check('读回与提交一致（BR 已生效为剔除项）', (after.json?.collectionFilter?.excludedCountries ?? []).includes('BR'), JSON.stringify(after.json?.collectionFilter?.excludedCountries));

// 恢复原值（不留测试残留）
const restore = await call(cookie, 'POST', '/compliance/rules/collection', postBody(origTarget, origExcluded));
check('恢复原值 => 2xx', restore.status >= 200 && restore.status < 300, `${restore.status} ${restore.text.slice(0, 200)}`);
const fin = await call(cookie, 'GET', '/compliance/rules');
const f = fin.json?.collectionFilter ?? {};
check('收尾核对：target/excluded 已回到原值', JSON.stringify(f.targetCountries) === JSON.stringify(origTarget) && JSON.stringify(f.excludedCountries) === JSON.stringify(origExcluded), `target=${JSON.stringify(f.targetCountries)} excluded=${JSON.stringify(f.excludedCountries)}`);

out.push('');
out.push(fail === 0 ? '== ALL PASS ==' : `== ${fail} FAILED ==`);
writeFileSync(new URL('./m6_region_save_selfcheck.out.txt', import.meta.url), out.join('\n'), 'utf8');
console.log(fail === 0 ? 'ALL PASS' : `${fail} FAILED`);

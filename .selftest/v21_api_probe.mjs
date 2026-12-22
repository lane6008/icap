// V2.1 编号整理后的接口链路回归探测（只读 GET）：
// 覆盖 M4-07 / M6-01~M6-10 / M9-10 / M9-11 各页面对应的列表或读取端点，
// 确认 API 重启后菜单新页与编号迁移 0077 不影响实际数据接口。
const BASE = 'http://localhost:3001/api';
const OUT = 'e:/0-Qoder/0-ICAP/.selftest/v21_api_probe.out.txt';
const lines = [];
const push = (s) => lines.push(s);

const health = await fetch(`${BASE}/health`).then((r) => r.json());
push(`health ${health.status} db=${health.db}`);

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
push(`login ${login.status} ${cookie ? 'cookie-ok' : 'NO-COOKIE'}`);

// 页面编号 → 端点
const probes = [
  ['M4-07 资料导入', '/analytics/external-datasets'],
  ['M6-01 采集过滤', '/compliance/rules'],
  ['M6-02 查重归一', '/rules/dedup'],
  ['M6-03 线索等级规则', '/rules/lead-level'],
  ['M6-05 分派规则', '/rules/assign'],
  ['M6-06 超时规则', '/rules/stage-timeout'],
  ['M6-07 工作日历', '/calendar'],
  ['M6-08 风控设置', '/guardrail/risk-gate'],
  ['M6-09 境外审核规则', '/compliance/rules/sg-agent-review'],
  ['M6-10 审批与委托规则', '/approval'],
  ['M6-10 委托归档只读', '/delegations'],
  ['M9-10 模型选择配置', '/system/models'],
  ['M9-11 会签人登记', '/system/signers'],
  ['M9-11 事项候选', '/system/signers/item-options'],
];

for (const [label, path] of probes) {
  try {
    const res = await fetch(BASE + path, { headers: { cookie } });
    const ct = res.headers.get('content-type') || '';
    let summary = '';
    if (ct.includes('json')) {
      const j = await res.json();
      if (Array.isArray(j)) summary = `array n=${j.length}`;
      else if (Array.isArray(j?.items)) summary = `items n=${j.items.length}`;
      else if (Array.isArray(j?.rows)) summary = `rows n=${j.rows.length}`;
      else if (Array.isArray(j?.list)) summary = `list n=${j.list.length}`;
      else summary = `keys ${Object.keys(j ?? {}).slice(0, 8).join(',')}`;
    } else {
      summary = `non-json ${ct}`;
    }
    push(`${res.ok ? 'OK ' : 'ERR'} ${res.status} ${label} ${path} :: ${summary}`);
  } catch (e) {
    push(`EXC  ${label} ${path} :: ${e.message}`);
  }
}

const fail = lines.filter((l) => !l.startsWith('OK ') && !l.startsWith('health') && !l.startsWith('login')).length;
push(`---- total=${probes.length} non-ok=${fail}`);
await import('node:fs').then((fs) => fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8'));
console.log(lines.slice(-3).join('\n'));

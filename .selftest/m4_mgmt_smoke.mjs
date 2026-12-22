// M4-06 经营级预警 + M1 运营级迁入 + 赢单 PI 冒烟：登录后扫卡、按受众过滤列表、抽查端点存在。
const BASE = 'http://127.0.0.1:3001/api';
const jar = [];
async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(jar.length ? { cookie: jar.join('; ') } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.getSetCookie?.() ?? [];
  for (const c of sc) jar.push(c.split(';')[0]);
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data };
}
const out = [];
const log = (s) => { out.push(s); console.log(s); };

const login = await call('POST', '/auth/login', { username: 'admin', password: 'Demo@2026' });
log(`login=${login.status}`);

const gen = await call('POST', '/advisory/generate');
log(`generate=${gen.status} created=${gen.data?.created} skipped=${gen.data?.skipped}`);

const mgr = await call('GET', '/advisory?audience=management&status=pending&limit=50');
const mgrRows = Array.isArray(mgr.data) ? mgr.data : [];
log(`list[management]=${mgr.status} n=${mgrRows.length} kinds=${[...new Set(mgrRows.map((r) => r.kind))].join(',')}`);
log(`  every.audience=management? ${mgrRows.every((r) => r.audience === 'management') || mgrRows.length === 0}`);

const wb = await call('GET', '/advisory?audience=workbench&status=pending&limit=50');
const wbRows = Array.isArray(wb.data) ? wb.data : [];
log(`list[workbench]=${wb.status} n=${wbRows.length} kinds=${[...new Set(wbRows.map((r) => r.kind))].join(',')}`);
log(`  every.audience=workbench? ${wbRows.every((r) => r.audience === 'workbench') || wbRows.length === 0}`);

// 若有 management 待决卡，采纳一张应为 acknowledge 且状态转 adopted
if (mgrRows.length > 0) {
  const id = mgrRows[0].id;
  const adopt = await call('POST', `/advisory/${id}/adopt`, { note: '冒烟确认' });
  log(`adopt(mgmt)=${adopt.status} executed=${adopt.data?.outcome?.executed} status=${adopt.data?.status}`);
}
// 回滚这张为 pending 以便重复冒烟（直接改库不可行，这里仅提示）
log('note: adopted 卡需人工或下次扫描不受影响（幂等按对象同类）');

// 赢单 PI 端点存在性（无 body 应 4xx 而非 404）
const wonCheck = await call('POST', '/won/checklist', {});
log(`POST /won/checklist=${wonCheck.status} (非404即路由存在)`);
const wonPi = await call('GET', '/won/pi/1');
log(`GET /won/pi/1=${wonPi.status} (非404即路由存在)`);
// 知识附件端点存在性
const ka = await call('GET', '/knowledge/entries/1/attachments/0');
log(`GET /knowledge/entries/1/attachments/0=${ka.status} (非404即路由存在)`);

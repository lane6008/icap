// M5-02 行级「详情」+「修改」接口自检（真实库 + 真实 HTTP 栈）
// 以 admin（system_admin）与 zhangsan（sales_manager）双身份验证：
//   1) GET /identity/users/:id/detail 五区块齐全、无 password_hash、内层键全部有中文标签；
//   2) 越部门线看详情 → 403；
//   3) PATCH /identity/users/:id 画像幂等回写生效、非法值 400、非管理员改受托确认人 403、只改状态 200。
// 结论同时落 .out.txt（PowerShell 控制台 GBK 会乱码，故以文件为准）。
import { writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';

const BASE = 'http://127.0.0.1:3001/api';
const PWD = 'Demo@2026';
const out = [];
const say = (s) => out.push(s);

async function req(cookie, method, path, body) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(BASE + path, {
        method,
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), connection: 'close' },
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

async function login(username) {
  const r = await req(null, 'POST', '/auth/login', { username, password: PWD });
  if (r.status !== 201 && r.status !== 200) throw new Error(`login ${username} failed: ${r.status} ${r.text}`);
  const cookies = res_cookies(r);
  if (!cookies.includes('icap_session')) throw new Error(`login ${username} 未拿到会话 cookie：${JSON.stringify(cookies)}`);
  return { cookie: cookies, user: r.json?.user };
}
function res_cookies(r) {
  // fetch 在 Node 新版下 headers.get('set-cookie') 只回一条，必须用 getSetCookie()
  const raw = typeof r.headers?.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers?.get('set-cookie')].filter(Boolean);
  return raw.map((c) => String(c).split(';')[0]).join('; ');
}

// ── 中文标签单一来源：解析 labels.ts 的 FIELD_LABELS / DIMENSION_LABELS 键集 ──
const labelsSrc = readFileSync(new URL('../apps/web/src/pages/ops/labels.ts', import.meta.url), 'utf8');
function keysOfBlock(name) {
  const start = labelsSrc.indexOf(`export const ${name}`);
  if (start < 0) return new Set();
  const end = labelsSrc.indexOf('\n};', start);
  const block = labelsSrc.slice(start, end < 0 ? labelsSrc.length : end);
  return new Set([...block.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*|'[^']+')\s*:/gm)].map((m) => m[1].replace(/'/g, '')));
}
const LABEL_KEYS = new Set([...keysOfBlock('FIELD_LABELS'), ...keysOfBlock('DIMENSION_LABELS')]);
say(`labels.ts 收录字段码 ${LABEL_KEYS.size} 个（解析失败时为 0，会让标签断言失真）`);

function leafKeys(obj, acc) {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) leafKeys(v, acc);
    else if (!/[^\x00-\x7F]/.test(k)) acc.push(k); // 中文区块名本身不参与字段码翻译判定，但其子层要递归
  }
  return acc;
}

let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail++;
  say(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' :: ' + extra : ''}`);
};

const admin = await login('admin');
say(`admin 登录 ok，roles=${JSON.stringify(admin.user?.roles ?? admin.user?.role ?? null)}`);

// ── 取一个销售线、已有分派画像的账号 ──
const listSales = await req(admin.cookie, 'GET', '/identity/users?line=sales');
check('GET /identity/users?line=sales => 200', listSales.status === 200, `status=${listSales.status}`);
const rows = Array.isArray(listSales.json) ? listSales.json : (listSales.json?.items ?? []);
say(`销售线账号数=${rows.length}`);
const target = rows.find((r) => r.seniority != null && r.region);
if (!target) {
  say('FAIL  未能找到带分派画像的销售线账号（后续画像断言跳过）');
  fail++;
} else {
  say(`目标账号：userId=${target.userId} username=${target.username} role=${target.primaryRole} region=${target.region} seniority=${target.seniority} loadCap=${target.loadCap} delegate=${target.delegatedConfirmerId}`);

  // ── 1. 详情：全部字段 ──
  const d = await req(admin.cookie, 'GET', `/identity/users/${target.userId}/detail`);
  check('GET /identity/users/:id/detail => 200', d.status === 200, `status=${d.status} ${d.status !== 200 ? d.text.slice(0, 200) : ''}`);
  const detail = d.json ?? {};
  const sections = Object.keys(detail);
  say(`区块：${JSON.stringify(sections, null, 0)}`);
  check('五区块齐全（账号/角色与层级/花名册/画像/登录与安全）', sections.length === 5 && sections.every((s) => /[^\x00-\x7F]/.test(s)), `sections=${sections.length}`);
  check('详情不含 password_hash', !JSON.stringify(detail).includes('password_hash'));
  const keys = leafKeys(detail, []);
  say(`内层字段码共 ${keys.length} 个：${keys.join(', ')}`);
  const untranslated = keys.filter((k) => !LABEL_KEYS.has(k));
  check('内层字段码全部收录中文标签（无英文裸键）', LABEL_KEYS.size > 200 && keys.length > 30 && untranslated.length === 0, `labelKeys=${LABEL_KEYS.size} fields=${keys.length} untranslated=${untranslated.join(',')}`);
  const personSec = detail['花名册基本信息（只读 person，不可在本系统修改）'];
  check('花名册区块为对象且含人事职级/职级数据范围', personSec && typeof personSec === 'object' && 'person_class' in personSec && 'rank_scope' in personSec, JSON.stringify(personSec));
  const profSec = detail['业务分派画像（assign_profile，M6-05 分派候选池）'];
  check('画像区块含负责区域/产品线/语种/资历/私海上限/候选组标签/参与分派/当前负载', profSec && typeof profSec === 'object' && ['assign_region', 'product_lines', 'languages', 'seniority', 'load_cap', 'group_tags', 'assign_enabled', 'current_load'].every((k) => k in profSec), JSON.stringify(profSec));
  check('画像区块的负责区域与列表行一致', profSec?.assign_region === target.region, `${profSec?.assign_region} vs ${target.region}`);
  say('详情全文：\n' + JSON.stringify(detail, null, 1));

  // ── 2. 画像幂等回写（admin）──
  const p = await req(admin.cookie, 'PATCH', `/identity/users/${target.userId}`, { region: target.region, seniority: target.seniority, loadCap: target.loadCap });
  check('admin PATCH 画像同值回写 => 200 ok', p.status === 200 && p.json?.ok === true, `${p.status} ${p.text.slice(0, 160)}`);
  const d2 = await req(admin.cookie, 'GET', `/identity/users/${target.userId}/detail`);
  check('回写后画像字段未漂移', d2.json?.['业务分派画像（assign_profile，M6-05 分派候选池）']?.assign_region === target.region && Number(d2.json?.['业务分派画像（assign_profile，M6-05 分派候选池）']?.seniority) === Number(target.seniority));

  // ── 3. 非法值 ──
  const bad1 = await req(admin.cookie, 'PATCH', `/identity/users/${target.userId}`, { seniority: 9 });
  check('seniority 越界 => 400', bad1.status === 400, `${bad1.status} ${bad1.text.slice(0, 160)}`);
  const bad2 = await req(admin.cookie, 'PATCH', `/identity/users/${target.userId}`, { loadCap: 0 });
  check('loadCap 非正 => 400', bad2.status === 400, `${bad2.status} ${bad2.text.slice(0, 160)}`);
  const bad3 = await req(admin.cookie, 'PATCH', `/identity/users/${target.userId}`, { region: '  ' });
  check('region 清空 => 400', bad3.status === 400, `${bad3.status} ${bad3.text.slice(0, 160)}`);

  // ── 4. 销售经理（同线）视角 ──
  const zs = await login('zhangsan');
  say(`zhangsan 登录 ok，roles=${JSON.stringify(zs.user?.roles ?? zs.user?.role ?? null)}`);
  const sameLine = rows.find((r) => r.userId !== target.userId && r.primaryRole && r.primaryRole.startsWith('sales'));
  if (sameLine) {
    const okSelf = await req(zs.cookie, 'GET', `/identity/users/${sameLine.userId}/detail`);
    check('销售经理看本线人员详情 => 200', okSelf.status === 200, `${okSelf.status} ${okSelf.text.slice(0, 160)}`);
    // 只改状态（表单会预填回传当前受托确认人）→ 不应吃 403
    const onlyStatus = await req(zs.cookie, 'PATCH', `/identity/users/${sameLine.userId}`, { status: sameLine.status, delegatedConfirmerId: sameLine.delegatedConfirmerId });
    check('同线经理只改状态+回传原受托确认人 => 200', onlyStatus.status === 200 && onlyStatus.json?.ok === true, `${onlyStatus.status} ${onlyStatus.text.slice(0, 200)}`);
    const other = rows.find((r) => r.userId !== sameLine.userId);
    const denyDelegate = await req(zs.cookie, 'PATCH', `/identity/users/${sameLine.userId}`, { delegatedConfirmerId: other.userId });
    check('非管理员改受托确认人 => 403', denyDelegate.status === 403, `${denyDelegate.status} ${denyDelegate.text.slice(0, 200)}`);
  }
  const listMk = await req(admin.cookie, 'GET', '/identity/users?line=marketing');
  const mkRows = Array.isArray(listMk.json) ? listMk.json : (listMk.json?.items ?? []);
  if (mkRows.length) {
    const cross = await req(zs.cookie, 'GET', `/identity/users/${mkRows[0].userId}/detail`);
    check('销售经理跨线看市场部人员详情 => 403', cross.status === 403, `${cross.status} ${cross.text.slice(0, 200)}`);
  }
}

say('');
say(fail === 0 ? '== ALL PASS ==' : `== ${fail} FAILED ==`);
writeFileSync(new URL('./m5_user_detail_selfcheck.out.txt', import.meta.url), out.join('\n'), 'utf8');
console.log(fail === 0 ? 'ALL PASS' : `${fail} FAILED`);

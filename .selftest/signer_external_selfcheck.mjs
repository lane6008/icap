// 【已知滞后（V2.1k / migration 0080 后）】“系统外会签人（signer_kind=external，仅飞书账号提醒）”模式已废弃：
//   会签人登记迁到 M5-04，登记即开通 signer_<personId> 系统账号并补授 signer 角色，接口不再下发 signer_kind。
//   本脚本仅作历史回归参考，现行口径请看 signer_scope_selfcheck.mjs（M1-04 最小访问面）。
// M9-11 会签人两模式（系统内下拉 / 系统外飞书）+ 下拉候选 只读冒烟（写操作用测试标记，跑完清理）。
// 认证：HttpOnly session cookie（getSetCookie 组装）；需 setting:edit → system_admin。
const BASE = 'http://localhost:3001/api';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m); } };
const NOTE = 'SELFTEST-QSIG-EXT-' + Date.now();

async function login(user, pwd) {
  const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: user, password: pwd }) });
  const cookies = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookies };
}

async function main() {
  const { status, cookies } = await login('admin', 'Demo@2026');
  ok(status === 200, `登录 admin 200（got ${status}）`);
  const H = { cookie: cookies, 'content-type': 'application/json', connection: 'close' };
  const rf = async (p, init) => {
    for (let i = 0; i < 3; i++) {
      try { return await fetch(BASE + p, init); } catch (e) { if (i === 2) throw e; await new Promise((r) => setTimeout(r, 300)); }
    }
  };
  const get = async (p) => { const r = await rf(p, { headers: H }); return { s: r.status, j: await r.json().catch(() => null) }; };
  const post = async (p, b) => { const r = await rf(p, { method: 'POST', headers: H, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => null) }; };
  const patch = async (p, b) => { const r = await rf(p, { method: 'PATCH', headers: H, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => null) }; };
  const del = async (p) => { const r = await rf(p, { method: 'DELETE', headers: H }); return { s: r.status, j: await r.json().catch(() => null) }; };

  // 0) 预扫：清掉上次中断残留的测试行
  const pre = await get('/system/signers');
  for (const row of (pre.j ?? [])) {
    if (typeof row.note === 'string' && row.note.startsWith('SELFTEST-QSIG-EXT')) await del(`/system/signers/${Number(row.id)}`);
  }

  // 1) 列表带 signer_kind
  const list = await get('/system/signers');
  ok(list.s === 200 && Array.isArray(list.j), `GET /system/signers 200 且数组（${list.s}）`);
  ok(list.j?.length > 0 && 'signer_kind' in list.j[0], '列表行含 signer_kind 字段');

  // 2) 下拉候选：编号 · 部门 · 人名
  const opts = await get('/system/signers/user-options');
  ok(opts.s === 200 && Array.isArray(opts.j) && opts.j.length > 0, `GET user-options 200 非空（${opts.s}）`);
  const o0 = opts.j?.[0];
  ok(o0 && typeof o0.value === 'string' && o0.label?.includes('·'), '候选含 value 且 label 用「·」拼三段');
  ok(o0 && 'department' in o0 && 'name' in o0, '候选含 department / name');

  // 3) 系统外新增（部门+人名+飞书账号）
  const ext = await post('/system/signers', { function: 'finance', signerKind: 'external', department: '测试财务部', signerName: '外部张三', feishuAccount: 'ou_ext_' + NOTE, enabled: true, note: NOTE });
  ok(ext.s === 201 || ext.s === 200, `系统外新增成功（${ext.s}）`);
  ok(ext.j?.signer_kind === 'external' && ext.j?.user_id === null, '系统外行 signer_kind=external 且 user_id=null');
  ok(ext.j?.feishu_account === 'ou_ext_' + NOTE && ext.j?.signer_name === '外部张三', '系统外行回带飞书账号/姓名');
  const extId = Number(ext.j?.id);

  // 4) 系统外缺飞书账号 → 400
  const badExt = await post('/system/signers', { function: 'product', signerKind: 'external', signerName: '缺账号', note: NOTE + '-BAD' });
  ok(badExt.s === 400, `系统外缺飞书账号被拒 400（${badExt.s}）`);

  // 5) 系统内 userId 不存在 → 404
  const badUser = await post('/system/signers', { function: 'finance', signerKind: 'user', userId: 99999999, note: NOTE + '-BADU' });
  ok(badUser.s === 404, `系统内账号不存在被拒 404（${badUser.s}）`);

  // 6) 系统内新增（取一个真实 userId）
  let userOk = false;
  if (o0) {
    const u = await post('/system/signers', { function: 'product', signerKind: 'user', userId: Number(o0.value), enabled: true, note: NOTE + '-U' });
    userOk = (u.s === 200 || u.s === 201) && u.j?.signer_kind === 'user' && u.j?.user_id != null;
    ok(userOk, `系统内新增成功且 user_id 非空（${u.s}）`);
    if (u.j?.id) await del(`/system/signers/${Number(u.j.id)}`);
  }

  // 7) PATCH 系统外行改停用
  const pu = await patch(`/system/signers/${extId}`, { enabled: false });
  ok((pu.s === 200 || pu.s === 201) && pu.j?.enabled === false, `系统外行 PATCH 停用成功（${pu.s}）`);

  // 8) 清理
  const cl = await del(`/system/signers/${extId}`);
  ok(cl.s === 200, `删除测试系统外行（${cl.s}）`);
  // 兜底清 BAD 行（若前面对照库残留则软删）
  const after = await get('/system/signers');
  for (const row of (after.j ?? [])) {
    if (typeof row.note === 'string' && row.note.startsWith(NOTE)) await del(`/system/signers/${Number(row.id)}`);
  }

  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error('ERR', e); process.exit(2); });

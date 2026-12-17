// 临时核对：M2-01 列表当前返回的 subject / review_mode / reviewer / transfer_by / manual_assignable。
// 结果落盘（PowerShell 控制台中文会乱码，不作为判读依据）。用完可删。
import { writeFileSync } from 'node:fs';
const BASE = process.env.API_BASE ?? 'http://localhost:3001/api';
const out = [];

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'ailing', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
out.push(`login ailing: ${login.status} ${cookie ? 'cookie-ok' : 'NO-COOKIE'}`);

const r = await fetch(`${BASE}/triplegate/inquiries?limit=50&includeReview=1`, { headers: { Cookie: cookie } });
const rows = await r.json().catch(() => null);
out.push(`GET /triplegate/inquiries?includeReview=1 → ${r.status} · ${Array.isArray(rows) ? rows.length : 'n/a'} 行`);
if (Array.isArray(rows)) {
  out.push('id | ext | status? | subject | review_mode | reviewer | transfer_by | manual_assignable | owner');
  for (const x of rows) {
    out.push(
      [x.id, x.external_ref ?? '-', x.status ?? '-', x.subject ?? '<NULL>', x.review_mode ?? '<none>', x.reviewer ?? '-', x.transfer_by ?? '-', String(x.manual_assignable), x.owner_name ?? '-'].join(' | '),
    );
  }
  out.push('keys: ' + Object.keys(rows[0] ?? {}).join(', '));
}
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/tmp_m2_list.out.txt', out.join('\n') + '\n', 'utf8');
console.log('written');

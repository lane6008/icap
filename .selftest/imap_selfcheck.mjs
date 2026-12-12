// 真实 IMAP 拉取自测（不依赖真实邮箱、不碰数据库）：
// 本地起一个最小 IMAP 服务器（CAPABILITY/LOGIN/SELECT/EXAMINE/UID SEARCH/UID FETCH/UID STORE/LOGOUT），
// 验证 EmailImapAdapter 的真实拉取行为：未读筛选、pageSize 取最新、folder 透传、markRead 语义、
// 归一字段（Message-ID 幂等键 / 发件人 / 收件邮箱 / 正文 / 附件元信息）、部分失败与全部失败降级。
// 另外校验 domain 的定时拉取到期判定 isPullDue（调度器用）。
// 注意：inquiry_raw 是仅追加表，本自测不做真实入库。
import net from 'node:net';
import { EmailImapAdapter } from 'file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/ingest/adapters.js';
import { isPullDue } from 'file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js';

const CRLF = '\r\n';
let pass = 0;
let fail = 0;
function check(name, ok, extra) {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${extra ? ` | ${extra}` : ''}`);
}

/** 构造一封 RFC822 原文（CRLF 换行）。 */
function buildMessage({ id, from, to, subject, date, text, attachment }) {
  const headers = [
    `Message-ID: ${id}`,
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${date}`,
    'MIME-Version: 1.0',
  ];
  if (!attachment) {
    return [...headers, 'Content-Type: text/plain; charset=utf-8', '', text, ''].join(CRLF);
  }
  const b = 'B1';
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${b}"`,
    '',
    `--${b}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    text,
    `--${b}`,
    `Content-Type: application/pdf; name="${attachment}"`,
    `Content-Disposition: attachment; filename="${attachment}"`,
    'Content-Transfer-Encoding: base64',
    '',
    'JVBERi0xLjQK',
    `--${b}--`,
    '',
  ].join(CRLF);
}

/** 启动假 IMAP 服务器；返回端口与可断言的服务端状态。 */
function startFakeImap(messages) {
  const state = {
    commands: [],
    selectedPath: null,
    readOnly: null,
    stored: [],
    messages: messages.map((m, i) => ({ uid: i + 1, seq: i + 1, seen: m.seen === true, raw: Buffer.from(m.raw, 'utf8') })),
  };
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    const send = (s) => sock.write(s + CRLF);
    send('* OK [CAPABILITY IMAP4rev1 UIDPLUS] fake-imap ready');

    const handle = (line) => {
      state.commands.push(line);
      const m = /^(\S+)\s+(?:(UID)\s+)?([A-Z]+)\s*([\s\S]*)$/i.exec(line);
      if (!m) return send('* BAD invalid command');
      const [, tag, , cmdRaw, rest] = m;
      const cmd = cmdRaw.toUpperCase();
      switch (cmd) {
        case 'CAPABILITY':
          send('* CAPABILITY IMAP4rev1 UIDPLUS');
          return send(`${tag} OK CAPABILITY completed`);
        case 'LOGIN':
          return send(`${tag} OK LOGIN completed`);
        case 'NAMESPACE':
          send('* NAMESPACE (("" "/")) NIL NIL');
          return send(`${tag} OK NAMESPACE completed`);
        case 'LIST':
        case 'LSUB': {
          const mm = /^"([^"]*)"\s+"([^"]*)"/.exec(rest);
          const name = mm ? mm[2] : rest.replace(/"/g, '').trim();
          if (name === '') send('* LIST (\\Noselect) "/" ""');
          else send(`* LIST (\\HasNoChildren) "/" "${name}"`);
          return send(`${tag} OK ${cmd} completed`);
        }
        case 'SELECT':
        case 'EXAMINE': {
          state.selectedPath = rest.replace(/^"|"$/g, '');
          state.readOnly = cmd === 'EXAMINE';
          send('* FLAGS (\\Seen \\Answered \\Flagged \\Deleted)');
          send(`* ${state.messages.length} EXISTS`);
          send('* 0 RECENT');
          send('* OK [UIDVALIDITY 1] UIDs valid');
          send(`* OK [UIDNEXT ${state.messages.length + 1}] Predicted next UID`);
          return send(`${tag} OK [${state.readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${cmd} completed`);
        }
        case 'SEARCH': {
          const unseenOnly = /UNSEEN/i.test(rest);
          const uids = state.messages.filter((x) => (unseenOnly ? !x.seen : true)).map((x) => x.uid);
          send(`* SEARCH${uids.length ? ` ${uids.join(' ')}` : ''}`);
          return send(`${tag} OK UID SEARCH completed`);
        }
        case 'FETCH': {
          const uid = Number(rest.split(/\s+/)[0]);
          const target = state.messages.find((x) => x.uid === uid);
          if (!target) return send(`${tag} OK UID FETCH completed`);
          const flags = target.seen ? '\\Seen' : '';
          if (/BODY(?:\.PEEK)?\[\]/i.test(rest)) {
            sock.write(`* ${target.seq} FETCH (UID ${target.uid} FLAGS (${flags}) BODY[] {${target.raw.length}}${CRLF}`);
            sock.write(target.raw);
            sock.write(`)${CRLF}`);
          } else {
            send(`* ${target.seq} FETCH (UID ${target.uid} FLAGS (${flags}))`);
          }
          return send(`${tag} OK UID FETCH completed`);
        }
        case 'STORE': {
          const uid = Number(rest.split(/\s+/)[0]);
          const target = state.messages.find((x) => x.uid === uid);
          if (target && /\+FLAGS/i.test(rest) && /\\Seen/i.test(rest)) target.seen = true;
          state.stored.push({ uid, raw: rest });
          if (target) send(`* ${target.seq} FETCH (UID ${target.uid} FLAGS (${target.seen ? '\\Seen' : ''}))`);
          return send(`${tag} OK UID STORE completed`);
        }
        case 'LOGOUT':
          send('* BYE fake-imap closing');
          send(`${tag} OK LOGOUT completed`);
          return sock.end();
        case 'NOOP':
          return send(`${tag} OK NOOP completed`);
        case 'CLOSE':
          return send(`${tag} OK CLOSE completed`);
        default:
          return send(`${tag} NO ${cmd} not supported`);
      }
    };

    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      let idx;
      while ((idx = buf.indexOf(CRLF)) >= 0) {
        const line = buf.subarray(0, idx).toString('utf8');
        buf = buf.subarray(idx + 2);
        handle(line);
      }
    });
    sock.on('error', () => {});
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ port, state, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

const M1 = buildMessage({
  id: '<m1@icap.demo>',
  from: 'LinkedIn <notifications@linkedin.com>',
  to: 'sales@icap.demo',
  subject: 'New message from buyer',
  date: 'Fri, 11 Dec 2026 09:00:00 +0800',
  text: 'Hello, we need 500 pcs.',
});
const M2 = buildMessage({
  id: '<m2@icap.demo>',
  from: 'Buyer <buyer@example.com>',
  to: 'sales@icap.demo',
  subject: 'RFQ quote',
  date: 'Sat, 12 Dec 2026 08:00:00 +0800',
  text: 'Please quote 200 units.',
  attachment: 'spec.pdf',
});
const M3 = buildMessage({
  id: '<m3@icap.demo>',
  from: 'Old <old@example.com>',
  to: 'sales@icap.demo',
  subject: 'Already read',
  date: 'Thu, 10 Dec 2026 08:00:00 +0800',
  text: 'seen before',
});

const mkMailbox = (port, extra = {}) => ({
  account: 'sales@icap.demo',
  password: 'demo-authcode',
  imapHost: '127.0.0.1',
  imapPort: port,
  secure: false,
  folder: 'INBOX',
  enabled: true,
  ...extra,
});

// —— A：真实拉取 + 未读筛选 + 归一 ——
const s1 = await startFakeImap([
  { raw: M1, seen: false },
  { raw: M2, seen: false },
  { raw: M3, seen: true },
]);
let a1;
try {
  a1 = await new EmailImapAdapter().fetch({
    config: { pageSize: 100, timeoutSec: 10, markRead: false, mailboxes: [mkMailbox(s1.port)] },
  });
} catch (e) {
  console.log('DEBUG commands:', JSON.stringify(s1.state.commands, null, 1));
  console.log('DEBUG err:', e.message, '| executed=', e.executedCommand, '| status=', e.responseStatus, '| text=', e.responseText);
  throw e;
}
check('A1 只返回未读邮件（已读的不拉）', a1.messages.length === 2, `got=${a1.messages.length}`);
check('A2 无部分失败', a1.errors.length === 0, JSON.stringify(a1.errors));
const byRef = new Map(a1.messages.map((m) => [m.externalRef, m]));
const m1 = byRef.get('<m1@icap.demo>');
const m2 = byRef.get('<m2@icap.demo>');
check('A3 Message-ID 作幂等键', !!m1 && !!m2, [...byRef.keys()].join(','));
check('A4 渠道=email', a1.messages.every((m) => m.channel === 'email'));
check('A5 主题/正文归一', m1?.rawSubject === 'New message from buyer' && String(m1?.rawBody).includes('500 pcs'), `${m1?.rawSubject} / ${String(m1?.rawBody).slice(0, 30)}`);
check('A6 发件人取地址（供渠道识别规则匹配）', m1?.from === 'notifications@linkedin.com', String(m1?.from));
check('A7 收件邮箱账号', m1?.account === 'sales@icap.demo', String(m1?.account));
check('A8 收件时间解析为 ISO', typeof m1?.receivedAt === 'string' && m1.receivedAt.startsWith('2026-12-11T01:00'), String(m1?.receivedAt));
check('A9 附件只留元信息不落二进制', Array.isArray(m2?.attachments) && m2.attachments.length === 1 && m2.attachments[0].name === 'spec.pdf' && m2.attachments[0].contentType === 'application/pdf' && !('content' in m2.attachments[0]), JSON.stringify(m2?.attachments));
check('A10 markRead=false → 只读开箱(EXAMINE) 且未发 STORE', s1.state.readOnly === true && s1.state.stored.length === 0, `readOnly=${s1.state.readOnly} stored=${s1.state.stored.length}`);
check('A11 folder 透传 INBOX', s1.state.selectedPath === 'INBOX', String(s1.state.selectedPath));
check('A12 未读状态未被改动', s1.state.messages.filter((x) => !x.seen).length === 2);

// —— B：pageSize 封顶取最新 ——
const b1 = await new EmailImapAdapter().fetch({
  config: { pageSize: 1, timeoutSec: 10, markRead: false, mailboxes: [mkMailbox(s1.port)] },
});
check('B1 pageSize=1 只取最新一封', b1.messages.length === 1 && b1.messages[0].externalRef === '<m2@icap.demo>', b1.messages.map((m) => m.externalRef).join(','));

// —— C：markRead=true → 读写开箱 + 置 \Seen + 下一轮不再重复拉 ——
const c1 = await new EmailImapAdapter().fetch({
  config: { pageSize: 100, timeoutSec: 10, markRead: true, mailboxes: [mkMailbox(s1.port)] },
});
check('C1 markRead=true 拉到 2 封', c1.messages.length === 2, `got=${c1.messages.length}`);
check('C2 读写开箱(SELECT)', s1.state.readOnly === false, `readOnly=${s1.state.readOnly}`);
check('C3 逐封 STORE +FLAGS (\\Seen)', s1.state.stored.length === 2 && s1.state.stored.every((s) => /\\Seen/i.test(s.raw)), JSON.stringify(s1.state.stored));
const c2 = await new EmailImapAdapter().fetch({
  config: { pageSize: 100, timeoutSec: 10, markRead: true, mailboxes: [mkMailbox(s1.port)] },
});
check('C4 标记已读后下一轮不再拉（不重复入库）', c2.messages.length === 0, `got=${c2.messages.length}`);
await s1.close();

// —— D：自定义文件夹 ——
const s2 = await startFakeImap([{ raw: M1, seen: false }]);
const d1 = await new EmailImapAdapter().fetch({
  config: { pageSize: 10, timeoutSec: 10, mailboxes: [mkMailbox(s2.port, { folder: 'Archive' })] },
});
check('D1 folder=Archive 透传', s2.state.selectedPath === 'Archive' && d1.messages.length === 1, `${s2.state.selectedPath} / ${d1.messages.length}`);

// —— E：多邮箱部分失败（一个通、一个不通）——
const e1 = await new EmailImapAdapter().fetch({
  config: {
    pageSize: 10,
    timeoutSec: 5,
    mailboxes: [mkMailbox(s2.port), mkMailbox(1, { account: 'support@icap.demo' })],
  },
});
check('E1 部分失败仍返回已取到的邮件', e1.messages.length === 1, `got=${e1.messages.length}`);
check('E2 部分失败原因进 errors', e1.errors.length === 1 && /support@icap\.demo/.test(e1.errors[0]), JSON.stringify(e1.errors));
await s2.close();

// —— F：全部失败显式抛错（不静默返回空）——
let fErr = '';
try {
  await new EmailImapAdapter().fetch({ config: { timeoutSec: 5, mailboxes: [mkMailbox(1)] } });
} catch (e) {
  fErr = e.message;
}
check('F1 全部邮箱不可达 → imap_all_mailboxes_failed', /imap_all_mailboxes_failed/.test(fErr), fErr.slice(0, 120));

// —— G：未配置 / 缺密码 ——
let gErr = '';
try {
  await new EmailImapAdapter().fetch();
} catch (e) {
  gErr = e.message;
}
check('G1 未配置任何邮箱 → imap_not_configured', gErr === 'imap_not_configured', gErr);

let hErr = '';
try {
  await new EmailImapAdapter().fetch({
    config: { mailboxes: [{ account: 'sales@icap.demo', imapHost: '127.0.0.1', imapPort: 993 }] },
  });
} catch (e) {
  hErr = e.message;
}
check('G2 缺密码 → 明确报错不静默', /imap_password_missing/.test(hErr), hErr.slice(0, 120));

// —— I：调度到期判定（domain 纯函数）——
const NOW = new Date('2026-12-12T10:00:00Z');
const minAgo = (m) => new Date(NOW.getTime() - m * 60_000);
check('I1 未配间隔不拉', isPullDue({ intervalMin: null, now: NOW }) === false && isPullDue({ intervalMin: 0, now: NOW }) === false);
check('I2 从未拉过即拉', isPullDue({ intervalMin: 15, lastPullAt: null, now: NOW }) === true);
check('I3 未到间隔不拉 / 到间隔拉', isPullDue({ intervalMin: 15, lastPullAt: minAgo(10), now: NOW }) === false && isPullDue({ intervalMin: 15, lastPullAt: minAgo(15), now: NOW }) === true);
check('I4 失败尝试也计入（防热重试）', isPullDue({ intervalMin: 15, lastPullAt: minAgo(120), lastAttemptAt: minAgo(2), now: NOW }) === false);

console.log(`\n== IMAP 自测：${pass} 通过 / ${fail} 失败 ==`);
process.exitCode = fail === 0 ? 0 : 1;

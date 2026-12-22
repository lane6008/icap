// 生成并导入一份 B2B 外贸「渠道媒体投放明细表（ROI 核算模板）」虚拟演示数据：
// 参考 Meta Ads（Facebook/Instagram/WhatsApp）、Google Ads（搜索/效果最大化/YouTube）、阿里国际站（直通车/顶展/问鼎）、LinkedIn Ads 月度报表口径。
// 通过真实上传接口 POST /analytics/external-datasets 导入（生成可下载的标准 OOXML .xlsx 原件），重复执行会先清理同名种子。
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

process.loadEnvFile('e:/0-Qoder/0-ICAP/.env');
const { Client } = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json')('pg');
const BASE = process.env.ICAP_API_BASE || 'http://127.0.0.1:3001/api';

const DATASET_NAME = '渠道媒体投放明细表（B2B 外贸 ROI 模板）';
const HEADERS = ['月份', '媒体平台', '广告产品', '目标市场', '展示量', '点击量', '询盘数', '有效询盘数', '报价数', '赢单数', '投放费用(USD)', '成交金额(USD)'];

// 月度季节系数（2 月春节回落、3 月与 9-10 月广交会采购潮、7-8 月欧美夏休；12 月为截至 21 日的月内累计 MTD）
const MONTH_FACTOR = [0.88, 0.74, 1.12, 1.08, 1.04, 0.97, 0.89, 0.91, 1.16, 1.2, 1.15, 0.76];

// cpc（单次点击成本 USD）、cpl（单条询盘成本 USD）、aov（首单试单均额 USD）按各平台 B2B 外贸典型区间设定
const LINES = [
  { platform: 'Meta', product: 'Facebook 线索表单广告', region: '欧洲', spend: 10500, ctr: 0.019, cpc: 1.9, cpl: 36, validRate: 0.54, quoteRate: 0.32, aov: 14000, roas: 5.2 },
  { platform: 'Meta', product: 'Instagram 信息流广告', region: '北美', spend: 6800, ctr: 0.014, cpc: 1.6, cpl: 48, validRate: 0.44, quoteRate: 0.26, aov: 12000, roas: 3.1 },
  { platform: 'Meta', product: 'WhatsApp 对话广告', region: '东南亚', spend: 5400, ctr: 0.026, cpc: 1.1, cpl: 19, validRate: 0.58, quoteRate: 0.35, aov: 8500, roas: 4.8 },
  { platform: 'Google', product: '搜索关键词广告', region: '欧洲', spend: 26000, ctr: 0.034, cpc: 4.2, cpl: 92, validRate: 0.68, quoteRate: 0.44, aov: 26000, roas: 6.8 },
  { platform: 'Google', product: '效果最大化广告', region: '北美', spend: 15500, ctr: 0.022, cpc: 2.6, cpl: 68, validRate: 0.62, quoteRate: 0.4, aov: 20000, roas: 5.6 },
  { platform: 'Google', product: 'YouTube 视频广告', region: '南美', spend: 8200, ctr: 0.011, cpc: 0.85, cpl: 120, validRate: 0.38, quoteRate: 0.22, aov: 18000, roas: 2.4 },
  { platform: '阿里国际站', product: '外贸直通车', region: '东南亚', spend: 18000, ctr: 0.028, cpc: 2.4, cpl: 32, validRate: 0.58, quoteRate: 0.42, aov: 10500, roas: 5.0 },
  { platform: '阿里国际站', product: '顶级展位', region: '欧洲', spend: 22000, ctr: 0.016, cpc: 3.8, cpl: 78, validRate: 0.64, quoteRate: 0.48, aov: 24000, roas: 5.8 },
  { platform: '阿里国际站', product: '品牌问鼎广告', region: '中东', spend: 12000, ctr: 0.013, cpc: 3.5, cpl: 95, validRate: 0.61, quoteRate: 0.46, aov: 21000, roas: 4.4 },
  { platform: 'LinkedIn', product: '决策者表单广告', region: '北美', spend: 11000, ctr: 0.012, cpc: 7.5, cpl: 85, validRate: 0.74, quoteRate: 0.45, aov: 32000, roas: 6.2 },
  { platform: 'LinkedIn', product: '行业展会定向广告', region: '中东', spend: 6500, ctr: 0.01, cpc: 6.8, cpl: 110, validRate: 0.7, quoteRate: 0.4, aov: 29000, roas: 5.0 },
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildRows() {
  const rnd = mulberry32(20261222);
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const month = `2026-${String(m).padStart(2, '0')}`;
    const season = MONTH_FACTOR[m - 1];
    const maturity = 1 + (m - 1) * 0.008; // 下半年投放优化带来轻微效率提升
    for (const l of LINES) {
      const spend = Math.round(l.spend * season * (0.94 + rnd() * 0.12));
      const cpl = l.cpl * (1.08 - (maturity - 1) * 2.5) * (0.93 + rnd() * 0.14);
      const leads = Math.max(1, Math.round(spend / cpl));
      const ctr = l.ctr * (0.92 + rnd() * 0.16);
      const cpc = l.cpc * (0.94 + rnd() * 0.12);
      const finalClicks = Math.max(leads, Math.round(spend / cpc));
      const impressions = Math.max(finalClicks, Math.round(finalClicks / ctr));
      const validLeads = Math.min(leads, Math.max(1, Math.round(leads * l.validRate * (0.95 + rnd() * 0.1))));
      const quotes = Math.max(1, Math.min(validLeads, Math.round(validLeads * l.quoteRate * (0.94 + rnd() * 0.12))));
      const targetWon = (spend * l.roas * maturity * (0.88 + rnd() * 0.24)) / l.aov;
      const won = Math.min(quotes, Math.max(0, Math.round(targetWon)));
      const dealPrice = Math.round(l.aov * (0.92 + rnd() * 0.16) / 100) * 100;
      const revenue = won * dealPrice;
      rows.push([month, l.platform, l.product, l.region, impressions, finalClicks, leads, validLeads, quotes, won, spend, revenue]);
    }
  }
  return rows;
}

// —— 最小标准 OOXML xlsx 打包（内联字符串 + 数值单元格 + 列宽，DEFLATE 压缩）——
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function colRef(idx) {
  let s = '';
  let n = idx + 1;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function escXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function buildXlsx(headers, rows) {
  const all = [headers, ...rows];
  const sheetRows = all.map((r, ri) => {
    const cells = r.map((v, ci) => {
      const ref = `${colRef(ci)}${ri + 1}`;
      if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t>${escXml(v)}</t></is></c>`;
    }).join('');
    return `<row r="${ri + 1}">${cells}</row>`;
  }).join('');
  const colsXml = '<cols>' + headers.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${i >= 4 ? 14 : 18}" customWidth="1"/>`).join('') + '</cols>';
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:L${all.length}"/>${colsXml}<sheetData>${sheetRows}</sheetData></worksheet>`;
  const files = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="渠道媒体投放月度明细" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheetXml,
  };
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.from(content, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    const local = Buffer.concat([lh, nameBuf, comp]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, nameBuf]));
    locals.push(local);
    offset += local.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

async function api(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} 失败 ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

const loginRes = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
if (!loginRes.ok) throw new Error(`admin 登录失败：${loginRes.status}`);
const cookie = loginRes.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

const rows = buildRows();
const xlsx = buildXlsx(HEADERS, rows);

// 幂等：同名旧记录先物理清理，避免重复种子叠加
const db = new Client({ host: process.env.PGSQL_HOST || '127.0.0.1', port: Number(process.env.PGSQL_PORT || 5432), user: process.env.PGSQL_USER, password: process.env.PGSQL_PASSWORD, database: process.env.PGSQL_DATABASE });
await db.connect();
const delOld = await db.query('DELETE FROM external_bi_dataset WHERE name=$1 RETURNING id', [DATASET_NAME]);
if (delOld.rowCount) console.log(`清理同名旧数据集 ${delOld.rowCount} 条`);
await db.end();

const created = await api('/analytics/external-datasets', {
  method: 'POST',
  cookie,
  body: {
    name: DATASET_NAME,
    category: 'channel_cost',
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    sourceDesc: '虚拟演示数据 · 参考 Meta Ads / Google Ads / 阿里国际站直通车 / LinkedIn Ads 月度后台口径',
    remark: 'B2B 外贸渠道媒体投放 ROI 核算模板（金额统一美元 USD，赢单均额按外贸首单试单口径）。覆盖 Meta（Facebook/Instagram/WhatsApp）、Google（搜索/效果最大化/YouTube）、阿里国际站（直通车/顶展/问鼎）、LinkedIn 四类投流；2026-12 为截至 12-21 的月内累计（MTD），其余为完整自然月。仅供 BI 模块 ROI 统计调用，不纳入知识库。',
    file: {
      name: 'B2B渠道媒体投放明细表_2026年.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      data: xlsx.toString('base64'),
    },
  },
});

if (created.dataKind !== 'table' || created.rowCount !== rows.length) {
  throw new Error(`导入结果异常：kind=${created.dataKind}, rows=${created.rowCount}`);
}
console.log(`已导入数据集 id=${created.id}，行数=${created.rowCount}，列数=${created.headers.length}，原件大小=${created.fileSize} 字节`);

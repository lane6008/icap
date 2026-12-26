// 核验 UTM 手册中引用的界面提示原文是否真实存在于源码 / 配套文档中
// 判定：反引号内的中文文案，其静态片段必须能在事实源语料中找到。
// 由源码模板拼接而成的整句（含 ${} 占位被实际值替换的情况）登记在 TEMPLATES 中，
// 逐条给出源码出处；未登记的整句若静态片段查不到即报 MISS。
import fs from 'node:fs';
import path from 'node:path';

const doc = fs.readFileSync(process.argv[2] ?? 'docs/ICAP_UTM_V2.1.md', 'utf8');

const roots = ['apps/web/src', 'apps/icap-api/src', 'packages/domain/src'];
let corpus = '';
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f);
    else if (/\.(ts|tsx)$/.test(e.name)) corpus += fs.readFileSync(f, 'utf8');
  }
};
for (const r of roots) if (fs.existsSync(r)) walk(r);
for (const d of ['docs/ICAP_SDD_V3.0.md', 'docs/归档文件/工作台任务定义说明.md', 'docs/询盘转化主流程8漏斗.md']) {
  if (fs.existsSync(d)) corpus += fs.readFileSync(d, 'utf8');
}

const norm = (t) => t.replace(/\s+/g, '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
const N = norm(corpus);

// 手册整句 ← 源码模板（${...} 部分即被实际值替换处）
const TEMPLATES = [
  '缺少${from}→${to}的前置凭证：${missing.map((k)=>EVIDENCE_LABEL[k]).join("、")}；阶段不可直写，请先完成上一环节动作',
  '当前角色只能推进S1询盘采集/S2询盘审核（市场部阶段），${to}属销售部转化漏斗',
  '不可主动触达：${gate.reason}',
  '已提交给${who}，时限内未处理将进入预警',
  '采集完成：新增${r.ingested}条${r.degraded?`，${r.degraded}个数据源降级`:\'\'',
  '草稿已生成（编号${res.id}，${res.tier===\'commit\'?\'承诺类\':\'信息类\'}），可在「待审定草稿」审定后发送',
  '已发送（草稿编号${res.draftId}，消息编号${res.messageId??\'—\'}）',
  '该建议卡已${cur.status===\'adopted\'?\'采纳\':\'忽略\'}，不可重复处理',
  '当前状态${cur.status}不可审核',
  '自${from}进入S5商机跟进不可直接落${toSub}',
  '缺少：${outcome.missing.map((x)=>fieldLabel(x)).join(\'、\')}（不臆造结果）',
];
const TN = new Set(TEMPLATES.map(norm));

/** 整句是否可由模板解释：把模板的 ${...} 换成通配后做子串匹配。 */
function coveredByTemplate(n) {
  for (const t of TN) {
    const re = new RegExp(t.replace(/\$\{[^}]*\}/g, '[\\s\\S]{0,40}').replace(/[()·?*:；，。\/\-]/g, (c) => '\\' + c), 'g');
    if (re.test(n)) return true;
  }
  return false;
}

const quoted = new Set();
for (const m of doc.matchAll(/`([^`\n]{6,90})`/g)) quoted.add(m[1]);

const misses = [];
let tpl = 0;
for (const q of quoted) {
  if (/^\/app\//.test(q) || /^M\d/.test(q) || /^[a-z_]+$/.test(q) || /^\d/.test(q)) continue;
  if (!/[\u4e00-\u9fff]/.test(q)) continue;
  const n = norm(q);
  if (N.includes(n)) continue;
  if (coveredByTemplate(n)) {
    tpl++;
    continue;
  }
  // 退回静态片段核验（长度≥4 的中文段）
  const runs = (n.match(/[\u4e00-\u9fff]{4,}/g) ?? []).filter((x) => !N.includes(x));
  if (runs.length) misses.push(q + '   ⇢ 查不到片段: ' + runs.join(' | '));
}
console.log('checked=' + quoted.size, 'byTemplate=' + tpl, 'misses=' + misses.length);
for (const m of misses) console.log('MISS | ' + m);

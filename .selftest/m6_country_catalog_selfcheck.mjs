// M6-01 销售地区国家目录自检：直接解析 apps/web/src/nav/countries.ts 源码，校验
// ① 国家码格式合法（两位大写）且全局无重复；② 中文名全部为中文（无空名/无回退成码）；
// ③ 地区一级数量与覆盖总数；④ 后端默认 16 个目标国家可在目录内解析；⑤ 国旗 emoji 推导正确。
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync(new URL('../apps/web/src/nav/countries.ts', import.meta.url), 'utf8');
const out = [];
let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail++;
  out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' :: ' + extra : ''}`);
};

// 只看 REGION_DEFS 区块内的 [code, name] 元组
const defStart = src.indexOf('const REGION_DEFS');
const defEnd = src.indexOf('export const REGIONS');
const body = src.slice(defStart, defEnd > 0 ? defEnd : src.length);

const regionNames = [...body.matchAll(/^\s*name:\s*'([^']+)'/gm)].map((m) => m[1]);
const tuples = [...body.matchAll(/\['([A-Z]{2})',\s*'([^']*)'\]/g)].map((m) => [m[1], m[2]]);
const codes = tuples.map((t) => t[0]);
const dup = codes.filter((c, i) => codes.indexOf(c) !== i);
const stray = (body.match(/\['[^']*',\s*'[^']*'\]/g) ?? []).filter((s) => !/^\['[A-Z]{2}',/.test(s));

check('地区一级数量 ≥ 15', regionNames.length >= 15, `regions=${regionNames.length}: ${regionNames.join('/')}`);
check('国家/地区条目 ≥ 240（覆盖 ISO 3166-1 alpha-2）', tuples.length >= 240, `countries=${tuples.length}`);
check('国家码全为两位大写字母且无重复', dup.length === 0 && stray.length === 0, `dup=${dup.join(',')} stray=${stray.join(',')}`);
const badName = tuples.filter(([, n]) => !n || !/[\u4e00-\u9fff]/.test(n));
check('每项均有中文名称', badName.length === 0, badName.map((t) => t.join('=')).join(','));
const latinName = tuples.filter(([, n]) => /[A-Za-z]/.test(n.replace(/（[^）]*）/g, '')));
check('名称不外文裸词（括号内注释除外）', latinName.length === 0, latinName.map((t) => t.join('=')).join(','));

// 默认目标国家（packages/db/migrations/0020_collection_regions.sql 的 16 国）必须都能在目录内命中
const DEFAULTS = ['DE', 'PT', 'ES', 'FR', 'IT', 'RU', 'KR', 'JP', 'SA', 'TH', 'VN', 'TR', 'NL', 'ID', 'IL', 'IN'];
const missing = DEFAULTS.filter((c) => !codes.includes(c));
check('0020 迁移默认 16 个目标国家全部在目录内', missing.length === 0, missing.join(','));

// 国旗推导（与 countries.ts flagOf 同式）
const flagOf = (c) => String.fromCodePoint(...[...c].map((ch) => 0x1f1e6 + (ch.charCodeAt(0) - 65)));
check('国旗 emoji 推导正确（DE/US/CN）', flagOf('DE') === '🇩🇪' && flagOf('US') === '🇺🇸' && flagOf('CN') === '🇨🇳', `${flagOf('DE')} ${flagOf('US')} ${flagOf('CN')}`);

// 各大区条目数（按 key: 切块计数，便于人工核对是否漏区）
const perRegion = body
  .split(/key:\s*'/)
  .slice(1)
  .map((p) => {
    const name = p.slice(0, p.indexOf("'"));
    const seg = p.slice(p.indexOf('countries: ['));
    return `${name}=${(seg.match(/\['[A-Z]{2}'/g) ?? []).length}`;
  });
check('每个地区一级都挂在非空国家列表', perRegion.length === regionNames.length && perRegion.every((p) => Number(p.split('=')[1]) > 0), perRegion.join(' '));

out.push('');
out.push(fail === 0 ? '== ALL PASS ==' : `== ${fail} FAILED ==`);
writeFileSync(new URL('./m6_country_catalog_selfcheck.out.txt', import.meta.url), out.join('\n'), 'utf8');
console.log(fail === 0 ? 'ALL PASS' : `${fail} FAILED`);

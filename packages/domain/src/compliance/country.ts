// 国别归一与采集国别识别（M6-01 采集过滤 · 销售地区）。
// 用途单一：把询盘里「结构化」的国别写法（显式字段 / 带标签的 Country:、国家：、目的国： / 邮箱 ccTLD）
// 归一成 ISO 3166-1 alpha-2 大写码，供采集过滤的剔除国家 / 目标国家判定比对。
// 纪律：只认结构化线索，不扫正文自由提及（顺手提到别国供应商不该导致误拦）；认不出即不产出信号，
// 由调用方按「无证据不判定」处理（绝不因识别失败就拦截或放行到底）。
// 名称目录为常用贸易市场（英/中/常见别名），未收录写法返回 null 而非猜测。

/** 一行一国：`CODE=英文名,中文名,常见别名…`（英文全称必为第一个别名，用于反查展示名）。 */
const COUNTRY_ALIAS_LINES = `
AD=Andorra,安道尔
AE=United Arab Emirates,UAE,Emirates,阿联酋,阿拉伯联合酋长国
AF=Afghanistan,阿富汗
AG=Antigua and Barbuda,安提瓜和巴布达
AI=Anguilla,安圭拉
AL=Albania,阿尔巴尼亚
AM=Armenia,亚美尼亚
AO=Angola,安哥拉
AR=Argentina,阿根廷
AT=Austria,奥地利
AU=Australia,澳大利亚,澳洲
AW=Aruba,阿鲁巴
AZ=Azerbaijan,阿塞拜疆
BA=Bosnia and Herzegovina,Bosnia,波黑,波斯尼亚和黑塞哥维那
BB=Barbados,巴巴多斯
BD=Bangladesh,孟加拉国,孟加拉
BE=Belgium,比利时
BF=Burkina Faso,布基纳法索
BG=Bulgaria,保加利亚
BH=Bahrain,巴林
BI=Burundi,布隆迪
BJ=Benin,贝宁
BM=Bermuda,百慕大
BN=Brunei,文莱
BO=Bolivia,玻利维亚
BR=Brazil,巴西
BS=Bahamas,巴哈马
BT=Bhutan,不丹
BW=Botswana,博茨瓦纳
BY=Belarus,白俄罗斯
BZ=Belize,伯利兹
CA=Canada,加拿大
CD=Democratic Republic of the Congo,DR Congo,Congo Kinshasa,刚果（金）
CF=Central African Republic,中非
CG=Congo,Republic of the Congo,刚果（布）
CH=Switzerland,瑞士
CI=Côte d'Ivoire,Ivory Coast,科特迪瓦
CK=Cook Islands,库克群岛
CL=Chile,智利
CM=Cameroon,喀麦隆
CN=China,中国,中华人民共和国
CO=Colombia,哥伦比亚
CR=Costa Rica,哥斯达黎加
CU=Cuba,古巴
CV=Cabo Verde,Cape Verde,佛得角
CY=Cyprus,塞浦路斯
CZ=Czechia,Czech Republic,捷克
DE=Germany,德国
DJ=Djibouti,吉布提
DK=Denmark,丹麦
DM=Dominica,多米尼克
DO=Dominican Republic,多米尼加
DZ=Algeria,阿尔及利亚
EC=Ecuador,厄瓜多尔
EE=Estonia,爱沙尼亚
EG=Egypt,埃及
ER=Eritrea,厄立特里亚
ES=Spain,西班牙
ET=Ethiopia,埃塞俄比亚
FI=Finland,芬兰
FJ=Fiji,斐济
FR=France,法国
GA=Gabon,加蓬
GB=United Kingdom,UK,Great Britain,England,英国,大不列颠
GD=Grenada,格林纳达
GE=Georgia,格鲁吉亚
GH=Ghana,加纳
GI=Gibraltar,直布罗陀
GM=Gambia,冈比亚
GN=Guinea,几内亚
GQ=Equatorial Guinea,赤道几内亚
GR=Greece,希腊
GT=Guatemala,危地马拉
GU=Guam,关岛
GW=Guinea-Bissau,几内亚比绍
GY=Guyana,圭亚那
HK=Hong Kong,Hong Kong China,中国香港
HN=Honduras,洪都拉斯
HR=Croatia,克罗地亚
HT=Haiti,海地
HU=Hungary,匈牙利
ID=Indonesia,印度尼西亚,印尼
IE=Ireland,爱尔兰
IL=Israel,以色列
IN=India,印度
IQ=Iraq,伊拉克
IR=Iran,伊朗
IS=Iceland,冰岛
IT=Italy,意大利
JM=Jamaica,牙买加
JO=Jordan,约旦
JP=Japan,日本
KE=Kenya,肯尼亚
KG=Kyrgyzstan,吉尔吉斯斯坦
KH=Cambodia,柬埔寨
KP=North Korea,朝鲜
KR=South Korea,Korea,韩国,大韩民国
KW=Kuwait,科威特
KY=Cayman Islands,开曼群岛
KZ=Kazakhstan,哈萨克斯坦
LA=Laos,老挝
LB=Lebanon,黎巴嫩
LK=Sri Lanka,斯里兰卡
LR=Liberia,利比里亚
LS=Lesotho,莱索托
LT=Lithuania,立陶宛
LU=Luxembourg,卢森堡
LV=Latvia,拉脱维亚
LY=Libya,利比亚
MA=Morocco,摩洛哥
MD=Moldova,摩尔多瓦
ME=Montenegro,黑山
MG=Madagascar,马达加斯加
MK=North Macedonia,Macedonia,北马其顿
ML=Mali,马里
MM=Myanmar,Burma,缅甸
MN=Mongolia,蒙古
MO=Macao,Macau,中国澳门
MP=Northern Mariana Islands,北马里亚纳群岛
MR=Mauritania,毛里塔尼亚
MT=Malta,马耳他
MU=Mauritius,毛里求斯
MV=Maldives,马尔代夫
MW=Malawi,马拉维
MX=Mexico,墨西哥
MY=Malaysia,马来西亚
MZ=Mozambique,莫桑比克
NA=Namibia,纳米比亚
NE=Niger,尼日尔
NG=Nigeria,尼日利亚
NI=Nicaragua,尼加拉瓜
NL=Netherlands,Holland,荷兰
NO=Norway,挪威
NP=Nepal,尼泊尔
NR=Nauru,瑙鲁
NZ=New Zealand,新西兰
OM=Oman,阿曼
PA=Panama,巴拿马
PE=Peru,秘鲁
PG=Papua New Guinea,巴布亚新几内亚
PH=Philippines,菲律宾
PK=Pakistan,巴基斯坦
PL=Poland,波兰
PT=Portugal,葡萄牙
PY=Paraguay,巴拉圭
QA=Qatar,卡塔尔
RE=Reunion,Réunion,留尼汪
RO=Romania,罗马尼亚
RS=Serbia,塞尔维亚
RU=Russia,Russian Federation,俄罗斯
RW=Rwanda,卢旺达
SA=Saudi Arabia,沙特阿拉伯,沙特
SB=Solomon Islands,所罗门群岛
SC=Seychelles,塞舌尔
SD=Sudan,苏丹
SE=Sweden,瑞典
SG=Singapore,新加坡
SI=Slovenia,斯洛文尼亚
SK=Slovakia,斯洛伐克
SL=Sierra Leone,塞拉利昂
SM=San Marino,圣马力诺
SN=Senegal,塞内加尔
SO=Somalia,索马里
SR=Suriname,苏里南
SS=South Sudan,南苏丹
ST=Sao Tome and Principe,圣多美和普林西比
SV=El Salvador,萨尔瓦多
SY=Syria,叙利亚
SZ=Eswatini,Swaziland,斯威士兰
TD=Chad,乍得
TG=Togo,多哥
TH=Thailand,泰国
TJ=Tajikistan,塔吉克斯坦
TM=Turkmenistan,土库曼斯坦
TN=Tunisia,突尼斯
TO=Tonga,汤加
TR=Türkiye,Turkey,土耳其
TT=Trinidad and Tobago,特立尼达和多巴哥
TW=Taiwan,China Taiwan,中国台湾
TZ=Tanzania,Tanzania United Republic,坦桑尼亚
UA=Ukraine,乌克兰
UG=Uganda,乌干达
US=United States,USA,U.S.A.,United States of America,America,美国
UY=Uruguay,乌拉圭
UZ=Uzbekistan,乌兹别克斯坦
VE=Venezuela,委内瑞拉
VN=Vietnam,Viet Nam,越南
VU=Vanuatu,瓦努阿图
YE=Yemen,也门
ZA=South Africa,南非
ZM=Zambia,赞比亚
ZW=Zimbabwe,津巴布韦
`.trim();

/** 归一键：小写、去空格与标点（保留字母与中日韩字符）。 */
function aliasKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s.,'"·（）()\-/]/g, '');
}

/** 写法（英/中/别名，大小写与标点不敏感）→ ISO alpha-2 大写码。 */
const CODE_BY_ALIAS = new Map<string, string>();
/** ISO alpha-2 大写码 → 中文名（缺中文名时回落英文全称）。 */
const CN_BY_CODE = new Map<string, string>();
/** ISO alpha-2 大写码 → 英文全称。 */
const EN_BY_CODE = new Map<string, string>();

for (const line of COUNTRY_ALIAS_LINES.split('\n')) {
  const [code, rest] = line.split('=');
  if (!code || !rest) continue;
  const aliases = rest.split(',').map((a) => a.trim()).filter(Boolean);
  const en = aliases[0] ?? code;
  const cn = aliases.find((a) => /[\u4e00-\u9fff]/.test(a)) ?? en;
  EN_BY_CODE.set(code, en);
  CN_BY_CODE.set(code, cn);
  CODE_BY_ALIAS.set(code.toLowerCase(), code);
  for (const a of aliases) {
    const k = aliasKey(a);
    if (k && !CODE_BY_ALIAS.has(k)) CODE_BY_ALIAS.set(k, code);
  }
}

/** 目录内的全部国别码（大写），可用于界面校验「是否已收录」。 */
export const KNOWN_COUNTRY_CODES: string[] = [...CN_BY_CODE.keys()].sort();

/**
 * 归一任意国别写法 → ISO 3166-1 alpha-2 大写码；无法识别返回 null。
 * 接受二字码（大小写不限）、英文全称/简称、中文名，标点和大小写不参与比对。
 */
export function normalizeCountryCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  const exact = CODE_BY_ALIAS.get(aliasKey(raw));
  if (exact) return exact;
  // 形如「DE / Germany」「德国 (Germany)」：取首段再试一次，认不出仍按未知处理。
  const head = raw.split(/[/(,|]/)[0]?.trim();
  return head && head !== raw ? (CODE_BY_ALIAS.get(aliasKey(head)) ?? null) : null;
}

/** 国别码 → 「NG 尼日利亚」形式展示串（供判定理由回显）；目录外回落原码。 */
export function countryDisplayName(code: string | null | undefined): string {
  const c = (code ?? '').toUpperCase();
  if (!c) return '';
  const cn = CN_BY_CODE.get(c);
  return cn ? `${c} ${cn}` : c;
}

/** 一批国别码 → 展示串数组（去重、剔空）。 */
export function countryDisplayNames(codes: (string | null | undefined)[]): string[] {
  return [...new Set(codes.map((c) => normalizeCountryCode(c) ?? '').filter(Boolean))].map((c) => countryDisplayName(c));
}

/**
 * 不参与国别判定的通用/歧义域名后缀：这些两字母后缀在商务邮箱里几乎总是品牌域名
 * （.co 公司、.io 科技、.ai 智能、.me 个人、.tv 视频等），当作国家会误拦，故一律忽略。
 */
const NON_COUNTRY_TLDS = new Set(['co', 'io', 'ai', 'me', 'tv', 'gg', 'im', 'to', 'eu', 'uk']);

/** 邮箱域名 ccTLD → 国别码（仅两字母且非通用后缀；认不出返回 null）。 */
export function countryFromEmailDomain(emailOrDomain: string | null | undefined): string | null {
  const s = (emailOrDomain ?? '').trim().toLowerCase();
  if (!s) return null;
  const domain = s.includes('@') ? s.split('@')[1] ?? '' : s;
  const tld = (domain.split('.').pop() ?? '').trim();
  if (!/^[a-z]{2}$/.test(tld) || NON_COUNTRY_TLDS.has(tld)) return null;
  return CODE_BY_ALIAS.get(tld) ?? null;
}

/**
 * 带标签的国别线索（只匹配「标签 + 值」，不扫正文自由提及）。
 * 捕获值限 30 字符内，超出即视为整句而非国别，交给 normalizeCountryCode 二次判定。
 */
const LABELED_COUNTRY_PATTERNS: RegExp[] = [
  /\b(?:country|nation|based in|located in|ship to|shipping to|deliver to|destination)\s*[:：]\s*([A-Za-z\u4e00-\u9fff][A-Za-z\u4e00-\u9fff .,'-]{1,29})/gi,
  /(?:国家\/地区|国家|国别|所在国|目的国|目的地|发往|运往)\s*[:：]\s*([\u4e00-\u9fffA-Za-z][\u4e00-\u9fffA-Za-z ]{0,19})/g,
];

export interface CountrySignalsInput {
  /** 显式字段值（手工录入/名片解析的 country、背调身份提示的 country、要素 destination）；允许传单值或单值数组。 */
  values?: (string | string[] | null | undefined)[];
  /** 主题 + 正文：只取带标签的国别写法。 */
  text?: string | null;
  /** 联系邮箱：无其他线索时用 ccTLD 兜底。 */
  email?: string | null;
}

/**
 * 汇总一条询盘的国别信号（ISO alpha-2 大写、去重、保持「显式字段 → 标签文本 → ccTLD 兜底」次序）。
 * ccTLD 只在前面都没拿到线索时参与，避免用注册商域名覆盖客户自报国别。
 */
export function collectCountrySignals(input: CountrySignalsInput): string[] {
  const out: string[] = [];
  const push = (v: unknown): void => {
    const code = normalizeCountryCode(v);
    if (code && !out.includes(code)) out.push(code);
  };
  for (const v of input.values ?? []) {
    if (typeof v === 'string') push(v);
    else if (Array.isArray(v)) for (const one of v) push(one);
  }
  const text = input.text ?? '';
  if (text) {
    for (const re of LABELED_COUNTRY_PATTERNS) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) push(m[1]);
    }
  }
  if (out.length === 0) push(countryFromEmailDomain(input.email));
  return out;
}

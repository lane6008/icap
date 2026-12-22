// 销售地区国家目录（ISO 3166-1 alpha-2，含属地），按「地区 → 国家」两级组织，供 M6-01 目标国家 / 剔除国家选择器使用。
// 分区沿用联合国地理方案（Asia / Europe / Africa / Americas / Oceania 的次区域），一级共 20 个地区，便于按洲-区逐层展开。
// 国旗 emoji 由两位国家码推导（区域指示符 U+1F1E6..U+1F1FF），不再逐个硬编码，避免漏写与错写。
export interface Country {
  code: string; // ISO 3166-1 alpha-2（大写）
  name: string; // 中文名
  flag: string; // 国旗 emoji
}

export interface CountryRegion {
  key: string; // 地区标识（仅前端分组用，不入库）
  name: string; // 地区中文名
  countries: Country[];
}

/** 由 alpha-2 码推导国旗 emoji；非两位大写字母返回占位旗。 */
export function flagOf(code: string): string {
  const c = (code ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '🏳️';
  return String.fromCodePoint(...[...c].map((ch) => 0x1f1e6 + (ch.charCodeAt(0) - 65)));
}

/** 地区 → [国家码, 中文名][]：单一来源，国家归属与中文名同处一行，便于校对与增补。 */
const REGION_DEFS: { key: string; name: string; countries: [string, string][] }[] = [
  {
    key: 'east-asia',
    name: '东亚',
    countries: [
      ['CN', '中国'], ['JP', '日本'], ['KR', '韩国'], ['KP', '朝鲜'], ['MN', '蒙古'], ['TW', '中国台湾'], ['HK', '中国香港'], ['MO', '中国澳门'],
    ],
  },
  {
    key: 'south-east-asia',
    name: '东南亚',
    countries: [
      ['VN', '越南'], ['TH', '泰国'], ['ID', '印度尼西亚'], ['MY', '马来西亚'], ['PH', '菲律宾'], ['SG', '新加坡'],
      ['MM', '缅甸'], ['KH', '柬埔寨'], ['LA', '老挝'], ['BN', '文莱'], ['TL', '东帝汶'],
    ],
  },
  {
    key: 'south-asia',
    name: '南亚',
    countries: [
      ['IN', '印度'], ['PK', '巴基斯坦'], ['BD', '孟加拉国'], ['LK', '斯里兰卡'], ['NP', '尼泊尔'], ['BT', '不丹'], ['MV', '马尔代夫'], ['AF', '阿富汗'],
    ],
  },
  {
    key: 'central-asia',
    name: '中亚',
    countries: [['KZ', '哈萨克斯坦'], ['UZ', '乌兹别克斯坦'], ['TM', '土库曼斯坦'], ['TJ', '塔吉克斯坦'], ['KG', '吉尔吉斯斯坦']],
  },
  {
    key: 'west-asia',
    name: '西亚（中东）',
    countries: [
      ['TR', '土耳其'], ['IL', '以色列'], ['PS', '巴勒斯坦'], ['JO', '约旦'], ['LB', '黎巴嫩'], ['SY', '叙利亚'], ['IQ', '伊拉克'],
      ['IR', '伊朗'], ['SA', '沙特阿拉伯'], ['YE', '也门'], ['OM', '阿曼'], ['AE', '阿联酋'], ['QA', '卡塔尔'], ['BH', '巴林'],
      ['KW', '科威特'], ['CY', '塞浦路斯'], ['GE', '格鲁吉亚'], ['AM', '亚美尼亚'], ['AZ', '阿塞拜疆'],
    ],
  },
  {
    key: 'western-europe',
    name: '西欧',
    countries: [
      ['DE', '德国'], ['FR', '法国'], ['NL', '荷兰'], ['BE', '比利时'], ['LU', '卢森堡'], ['CH', '瑞士'], ['AT', '奥地利'], ['MC', '摩纳哥'], ['LI', '列支敦士登'],
    ],
  },
  {
    key: 'northern-europe',
    name: '北欧',
    countries: [
      ['GB', '英国'], ['IE', '爱尔兰'], ['SE', '瑞典'], ['NO', '挪威'], ['DK', '丹麦'], ['FI', '芬兰'], ['IS', '冰岛'],
      ['EE', '爱沙尼亚'], ['LV', '拉脱维亚'], ['LT', '立陶宛'], ['FO', '法罗群岛'], ['AX', '奥兰群岛'], ['SJ', '斯瓦尔巴和扬马延'],
      ['IM', '马恩岛'], ['GG', '根西岛'], ['JE', '泽西岛'],
    ],
  },
  {
    key: 'southern-europe',
    name: '南欧',
    countries: [
      ['PT', '葡萄牙'], ['ES', '西班牙'], ['AD', '安道尔'], ['IT', '意大利'], ['SM', '圣马力诺'], ['VA', '梵蒂冈'], ['MT', '马耳他'],
      ['SI', '斯洛文尼亚'], ['HR', '克罗地亚'], ['BA', '波斯尼亚和黑塞哥维那'], ['RS', '塞尔维亚'], ['ME', '黑山'], ['MK', '北马其顿'],
      ['AL', '阿尔巴尼亚'], ['GR', '希腊'], ['GI', '直布罗陀'],
    ],
  },
  {
    key: 'eastern-europe',
    name: '东欧',
    countries: [
      ['PL', '波兰'], ['CZ', '捷克'], ['SK', '斯洛伐克'], ['HU', '匈牙利'], ['RO', '罗马尼亚'], ['BG', '保加利亚'], ['UA', '乌克兰'],
      ['BY', '白俄罗斯'], ['MD', '摩尔多瓦'], ['RU', '俄罗斯'], ['XK', '科索沃'],
    ],
  },
  {
    key: 'north-africa',
    name: '北非',
    countries: [['EG', '埃及'], ['LY', '利比亚'], ['TN', '突尼斯'], ['DZ', '阿尔及利亚'], ['MA', '摩洛哥'], ['EH', '西撒哈拉'], ['SD', '苏丹']],
  },
  {
    key: 'west-africa',
    name: '西非',
    countries: [
      ['NG', '尼日利亚'], ['GH', '加纳'], ['CI', '科特迪瓦'], ['SN', '塞内加尔'], ['ML', '马里'], ['BF', '布基纳法索'], ['GN', '几内亚'],
      ['GW', '几内亚比绍'], ['LR', '利比里亚'], ['SL', '塞拉利昂'], ['TG', '多哥'], ['BJ', '贝宁'], ['NE', '尼日尔'], ['MR', '毛里塔尼亚'],
      ['GM', '冈比亚'], ['CV', '佛得角'], ['SH', '圣赫勒拿'],
    ],
  },
  {
    key: 'central-africa',
    name: '中非',
    countries: [
      ['TD', '乍得'], ['CF', '中非共和国'], ['CM', '喀麦隆'], ['GQ', '赤道几内亚'], ['GA', '加蓬'], ['CG', '刚果（布）'], ['CD', '刚果（金）'],
      ['ST', '圣多美和普林西比'], ['AO', '安哥拉'],
    ],
  },
  {
    key: 'east-africa',
    name: '东非',
    countries: [
      ['KE', '肯尼亚'], ['ET', '埃塞俄比亚'], ['TZ', '坦桑尼亚'], ['UG', '乌干达'], ['RW', '卢旺达'], ['BI', '布隆迪'], ['SO', '索马里'],
      ['DJ', '吉布提'], ['ER', '厄立特里亚'], ['SS', '南苏丹'], ['MG', '马达加斯加'], ['MU', '毛里求斯'], ['SC', '塞舌尔'], ['KM', '科摩罗'],
      ['IO', '英属印度洋领地'],
    ],
  },
  {
    key: 'southern-africa',
    name: '南部非洲',
    countries: [
      ['ZA', '南非'], ['ZW', '津巴布韦'], ['ZM', '赞比亚'], ['MW', '马拉维'], ['MZ', '莫桑比克'], ['BW', '博茨瓦纳'], ['NA', '纳米比亚'],
      ['LS', '莱索托'], ['SZ', '埃斯瓦蒂尼'],
    ],
  },
  {
    key: 'north-america',
    name: '北美洲',
    countries: [
      ['US', '美国'], ['CA', '加拿大'], ['MX', '墨西哥'], ['GL', '格陵兰'], ['BM', '百慕大'], ['PM', '圣皮埃尔和密克隆'], ['UM', '美国本土外小岛屿'],
    ],
  },
  {
    key: 'central-america',
    name: '中美洲',
    countries: [
      ['GT', '危地马拉'], ['BZ', '伯利兹'], ['SV', '萨尔瓦多'], ['HN', '洪都拉斯'], ['NI', '尼加拉瓜'], ['CR', '哥斯达黎加'], ['PA', '巴拿马'],
    ],
  },
  {
    key: 'caribbean',
    name: '加勒比',
    countries: [
      ['CU', '古巴'], ['JM', '牙买加'], ['HT', '海地'], ['DO', '多米尼加'], ['PR', '波多黎各'], ['BS', '巴哈马'], ['BB', '巴巴多斯'],
      ['TT', '特立尼达和多巴哥'], ['LC', '圣卢西亚'], ['VC', '圣文森特和格林纳丁斯'], ['GD', '格林纳达'], ['AG', '安提瓜和巴布达'],
      ['DM', '多米尼克'], ['KN', '圣基茨和尼维斯'], ['AW', '阿鲁巴'], ['CW', '库拉索'], ['SX', '荷属圣马丁'], ['MF', '法属圣马丁'],
      ['BQ', '博纳尔、圣尤斯特歇斯和萨巴'], ['KY', '开曼群岛'], ['TC', '特克斯和凯科斯群岛'], ['VG', '英属维尔京群岛'], ['VI', '美属维尔京群岛'],
      ['AI', '安圭拉'], ['MS', '蒙特塞拉特'], ['GP', '瓜德罗普'], ['MQ', '马提尼克'], ['BL', '圣巴泰勒米'],
    ],
  },
  {
    key: 'south-america',
    name: '南美洲',
    countries: [
      ['BR', '巴西'], ['AR', '阿根廷'], ['CL', '智利'], ['PE', '秘鲁'], ['CO', '哥伦比亚'], ['VE', '委内瑞拉'], ['EC', '厄瓜多尔'],
      ['BO', '玻利维亚'], ['PY', '巴拉圭'], ['UY', '乌拉圭'], ['GY', '圭亚那'], ['SR', '苏里南'], ['FK', '福克兰群岛（马尔维纳斯）'], ['GF', '法属圭亚那'],
    ],
  },
  {
    key: 'oceania',
    name: '大洋洲',
    countries: [
      ['AU', '澳大利亚'], ['NZ', '新西兰'], ['FJ', '斐济'], ['PG', '巴布亚新几内亚'], ['SB', '所罗门群岛'], ['VU', '瓦努阿图'],
      ['NC', '新喀里多尼亚'], ['PF', '法属波利尼西亚'], ['GU', '关岛'], ['MP', '北马里亚纳群岛'], ['AS', '美属萨摩亚'], ['WS', '萨摩亚'],
      ['TO', '汤加'], ['TV', '图瓦卢'], ['KI', '基里巴斯'], ['NR', '瑙鲁'], ['MH', '马绍尔群岛'], ['FM', '密克罗尼西亚联邦'], ['PW', '帕劳'],
      ['CK', '库克群岛'], ['NU', '纽埃'], ['TK', '托克劳'], ['WF', '瓦利斯和富图纳'], ['PN', '皮特凯恩群岛'], ['NF', '诺福克岛'],
      ['CC', '科科斯（基林）群岛'], ['CX', '圣诞岛'],
    ],
  },
  {
    key: 'antarctic',
    name: '南极及远洋岛屿',
    countries: [
      ['AQ', '南极洲'], ['BV', '布韦岛'], ['HM', '赫德岛和麦克唐纳群岛'], ['TF', '法属南部领地'], ['GS', '南乔治亚和南桑威奇群岛'],
    ],
  },
];

export const REGIONS: CountryRegion[] = REGION_DEFS.map((r) => ({
  key: r.key,
  name: r.name,
  countries: r.countries.map(([code, name]) => ({ code, name, flag: flagOf(code) })),
}));

/** 展平的国家目录（保持地区顺序：前 16 项仍落在原有默认目标国家所在分区内）。 */
export const COUNTRIES: Country[] = REGIONS.flatMap((r) => r.countries);

export const COUNTRY_BY_CODE: Record<string, Country> = Object.fromEntries(COUNTRIES.map((c) => [c.code, c]));

/** 国旗 + 中文名 + 代码，用于下拉与标签展示；目录外代码原样回显（保证历史值不空白）。 */
export function countryLabel(code: string): string {
  const c = COUNTRY_BY_CODE[code];
  return c ? `${c.flag} ${c.name} ${c.code}` : code;
}

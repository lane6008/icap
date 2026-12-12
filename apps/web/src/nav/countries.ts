// 销售地区国家目录（ISO 3166-1 alpha-2）。用于「询盘信息过滤规则」的目标国家 / 剔除国家选择。
// 前 16 项为现有目标地区（默认目标国家），其后为常见外贸市场，便于按需增删维护。
export interface Country {
  code: string; // ISO 3166-1 alpha-2（大写）
  name: string; // 中文名
  flag: string; // 国旗 emoji
}

export const COUNTRIES: Country[] = [
  // —— 现有 16 个目标地区 ——
  { code: 'DE', name: '德国', flag: '🇩🇪' },
  { code: 'PT', name: '葡萄牙', flag: '🇵🇹' },
  { code: 'ES', name: '西班牙', flag: '🇪🇸' },
  { code: 'FR', name: '法国', flag: '🇫🇷' },
  { code: 'IT', name: '意大利', flag: '🇮🇹' },
  { code: 'RU', name: '俄罗斯', flag: '🇷🇺' },
  { code: 'KR', name: '韩国', flag: '🇰🇷' },
  { code: 'JP', name: '日本', flag: '🇯🇵' },
  { code: 'SA', name: '沙特阿拉伯', flag: '🇸🇦' },
  { code: 'TH', name: '泰国', flag: '🇹🇭' },
  { code: 'VN', name: '越南', flag: '🇻🇳' },
  { code: 'TR', name: '土耳其', flag: '🇹🇷' },
  { code: 'NL', name: '荷兰', flag: '🇳🇱' },
  { code: 'ID', name: '印度尼西亚', flag: '🇮🇩' },
  { code: 'IL', name: '以色列', flag: '🇮🇱' },
  { code: 'IN', name: '印度', flag: '🇮🇳' },
  // —— 其它常见外贸市场（可按需增删）——
  { code: 'US', name: '美国', flag: '🇺🇸' },
  { code: 'GB', name: '英国', flag: '🇬🇧' },
  { code: 'CA', name: '加拿大', flag: '🇨🇦' },
  { code: 'AU', name: '澳大利亚', flag: '🇦🇺' },
  { code: 'BR', name: '巴西', flag: '🇧🇷' },
  { code: 'MX', name: '墨西哥', flag: '🇲🇽' },
  { code: 'SE', name: '瑞典', flag: '🇸🇪' },
  { code: 'CH', name: '瑞士', flag: '🇨🇭' },
  { code: 'PL', name: '波兰', flag: '🇵🇱' },
  { code: 'AE', name: '阿联酋', flag: '🇦🇪' },
  { code: 'EG', name: '埃及', flag: '🇪🇬' },
  { code: 'NZ', name: '新西兰', flag: '🇳🇿' },
  { code: 'SG', name: '新加坡', flag: '🇸🇬' },
  { code: 'MY', name: '马来西亚', flag: '🇲🇾' },
  { code: 'PH', name: '菲律宾', flag: '🇵🇭' },
];

export const COUNTRY_BY_CODE: Record<string, Country> = Object.fromEntries(COUNTRIES.map((c) => [c.code, c]));

/** 国旗 + 中文名 + 代码，用于下拉与标签展示；未知代码原样回显。 */
export function countryLabel(code: string): string {
  const c = COUNTRY_BY_CODE[code];
  return c ? `${c.flag} ${c.name} ${c.code}` : code;
}

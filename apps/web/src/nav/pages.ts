// 菜单叶子（`${module}/${item}`）→ 操作型页面规格（操作按钮 + 弹窗 + 仅主要字段的列表）。
// 约定：
//  - 每个操作都对应一个真实后端写接口，字段与枚举对齐 domain/后端 DTO，不自造口径；
//  - BI 看板（M4）只挂 raw 只读面板，不提供业务操作；
//  - 未在此注册的叶子 = 后端未开放对应接口，沿用思维导图功能卡。
import type { PageSpec } from '../pages/ops/types.js';
import { M9_ACCOUNT_SPECS, M10_SPECS, M11_SPECS } from './specs/account.js';
import { M4_SPECS } from './specs/analytics.js';
import { M3_SPECS } from './specs/conversion.js';
import { M2_SPECS } from './specs/inquiry.js';
import { M7_SPECS } from './specs/knowledge.js';
import { M5_SPECS } from './specs/master.js';
import { M6_SPECS } from './specs/rules.js';
import { M9_SPECS } from './specs/system.js';
import { M1_SPECS } from './specs/workbench.js';

export const PAGE_SPECS: Record<string, PageSpec> = {
  ...M1_SPECS,
  ...M2_SPECS,
  ...M3_SPECS,
  ...M4_SPECS,
  ...M5_SPECS,
  ...M6_SPECS,
  ...M7_SPECS,
  ...M9_SPECS,
  ...M9_ACCOUNT_SPECS,
  ...M10_SPECS,
  ...M11_SPECS,
};

export function specFor(moduleKey: string | undefined, itemKey: string | undefined): PageSpec | undefined {
  if (!moduleKey || !itemKey) return undefined;
  return PAGE_SPECS[`${moduleKey}/${itemKey}`];
}

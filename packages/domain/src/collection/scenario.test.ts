// 业务场景维度单测：枚举/触发兼容性/归一回落/行判断。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOURCE_SCENARIOS,
  FERRY_SCENARIOS,
  isFerryScenario,
  isTriggerMode,
  normalizeScenarios,
  requiresCrossBorderFerry,
  scenarioAllowsAuto,
  scenarioAllowsTrigger,
  scenarioLabelsOf,
  sourceHasScenario,
} from './scenario.js';
import { buildFerryProbeTaskId, buildFerryTaskId, FERRY_PROBE_PREFIX, FERRY_SCENARIO_PREFIX, isLegalScenarioPrefix, isLoopSafe, validateScenarioTrigger } from '../ferry/task.js';

describe('场景枚举与触发方式', () => {
  it('两场景 + 两触发方式，码值稳定', () => {
    expect([...FERRY_SCENARIOS]).toEqual(['inquiry_collect', 'background_check']);
    expect(isFerryScenario('inquiry_collect')).toBe(true);
    expect(isFerryScenario('manual_collect')).toBe(false);
    expect(isFerryScenario(null)).toBe(false);
    expect(isTriggerMode('auto')).toBe(true);
    expect(isTriggerMode('cron')).toBe(false);
  });
  it('只有询盘采集可定时自动；背调只允许手动', () => {
    expect(scenarioAllowsAuto('inquiry_collect')).toBe(true);
    expect(scenarioAllowsAuto('background_check')).toBe(false);
    expect(scenarioAllowsTrigger('background_check', 'manual')).toBe(true);
    expect(scenarioAllowsTrigger('background_check', 'auto')).toBe(false);
    expect(scenarioAllowsTrigger('inquiry_collect', 'auto')).toBe(true);
  });
  it('入队校验：未知场景/未知触发/背调 auto 均报错', () => {
    expect(validateScenarioTrigger('inquiry_collect', 'auto')).toEqual([]);
    expect(validateScenarioTrigger('foo', 'bar')).toHaveLength(2);
    expect(validateScenarioTrigger('background_check', 'auto')).toEqual(['背调采集场景只允许单次手动触发（manual）']);
  });
});

describe('场景归一 normalizeScenarios', () => {
  it('数组去重去空白，保留合法值', () => {
    const r = normalizeScenarios([' background_check ', 'inquiry_collect', 'background_check']);
    expect(r.warnings).toEqual([]);
    expect(r.scenarios).toEqual(['background_check', 'inquiry_collect']);
  });
  it('逗号字符串形态同样可用', () => {
    expect(normalizeScenarios('inquiry_collect,background_check').scenarios).toEqual(['inquiry_collect', 'background_check']);
  });
  it('未知值被剔除并告警；全非法回落缺省场景（不静默变空）', () => {
    const r = normalizeScenarios(['foo', 'bar']);
    expect(r.scenarios).toEqual([...DEFAULT_SOURCE_SCENARIOS]);
    expect(r.warnings.length).toBeGreaterThan(1);
  });
  it('空入参回落缺省', () => {
    expect(normalizeScenarios(undefined).scenarios).toEqual(['inquiry_collect']);
    expect(normalizeScenarios([]).scenarios).toEqual(['inquiry_collect']);
  });
});

describe('场景展示与行判断', () => {
  it('中文标签拼接；未知码值原样保留便于排障', () => {
    expect(scenarioLabelsOf(['inquiry_collect', 'background_check'])).toBe('询盘数据采集 / 背调采集');
    expect(scenarioLabelsOf(['weird'])).toBe('weird');
    expect(scenarioLabelsOf(null)).toBe('');
  });
  it('无 scenarios 列的历史行按询盘采集处理', () => {
    expect(sourceHasScenario({}, 'inquiry_collect')).toBe(true);
    expect(sourceHasScenario({}, 'background_check')).toBe(false);
    expect(sourceHasScenario({ scenarios: ['background_check'] }, 'background_check')).toBe(true);
  });
  it('只有新加坡前置区（sg）才需跨境摆渡，境内/缺省地域一律不出境', () => {
    expect(requiresCrossBorderFerry('sg')).toBe(true);
    expect(requiresCrossBorderFerry('cn')).toBe(false);
    expect(requiresCrossBorderFerry(null)).toBe(false);
    expect(requiresCrossBorderFerry(undefined)).toBe(false);
    expect(requiresCrossBorderFerry('SG')).toBe(false); // 码值大小写敏感，脏值不入出境链路
  });
});

describe('场景化摆渡任务号与前缀', () => {
  it('task_id 幂等：同源同分钟同键', () => {
    expect(buildFerryTaskId('inquiry_collect', 260, '20261212T1345')).toBe('inquiry_collect.260.20261212T1345');
  });
  it('两场景子前缀均以去程主前缀 tasks/ 开头（不破坏防环）', () => {
    for (const s of FERRY_SCENARIOS) {
      expect(FERRY_SCENARIO_PREFIX[s].startsWith('tasks/')).toBe(true);
      expect(isLegalScenarioPrefix(s, 'outbound', `${FERRY_SCENARIO_PREFIX[s]}x.json`)).toBe(true);
    }
    expect(isLegalScenarioPrefix('inquiry_collect', 'outbound', 'tasks/diligence/x.json')).toBe(false);
    expect(isLegalScenarioPrefix('inquiry_collect', 'outbound', 'results/x.json')).toBe(false);
    expect(isLegalScenarioPrefix('background_check', 'inbound', 'results/x.json')).toBe(true);
  });
  // 测试摆渡（M9-02 通道自测）：不新增场景枚举（避DB CHECK 迁移），靠 probe. 任务号 + tasks/probe/ 子前缀区分
  it('自测摆渡：任务号可辨、前缀合法不破坏防环、不占用任何业务场景子前缀', () => {
    expect(buildFerryProbeTaskId(253, '20261212T1345')).toBe('probe.253.20261212T1345');
    expect(FERRY_PROBE_PREFIX.startsWith('tasks/')).toBe(true);
    expect(isLoopSafe('outbound', `${FERRY_PROBE_PREFIX}x.json`)).toBe(true);
    expect(isLoopSafe('inbound', FERRY_PROBE_PREFIX)).toBe(false);
    // 自测前缀不属于任何业务场景：业务入队路径不得借用 tasks/probe/
    for (const s of FERRY_SCENARIOS) {
      expect(isLegalScenarioPrefix(s, 'outbound', `${FERRY_PROBE_PREFIX}x.json`)).toBe(false);
    }
  });
});

// 静态门：按业务 Agent 配置大模型选择（M9-10）跨层接线自检。
// 口径来源：迁移 0058 + apps/icap-api/src/system/model-config.*（后端）+ apps/web/src/nav/specs/system.ts、menu.ts（前端）+ docs/ICAP_SDD_V2.0.md（文档）。
// 运行：node .selftest/model_selection_selfcheck.mjs
import { readFileSync } from 'node:fs';

const R = 'e:/0-Qoder/0-ICAP';
const read = (p) => readFileSync(`${R}/${p}`, 'utf8');

let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) console.log(`  [ok] ${name}`);
  else {
    fail += 1;
    console.log(`  [FAIL] ${name} ${extra}`);
  }
};

const mig = read('packages/db/migrations/0058_agent_model_config.sql');
const svc = read('apps/icap-api/src/system/model-config.service.ts');
const ctl = read('apps/icap-api/src/system/model-config.controller.ts');
const appmod = read('apps/icap-api/src/app.module.ts');
const spec = read('apps/web/src/nav/specs/system.ts');
const menu = read('apps/web/src/nav/menu.ts');
const sdd = read('docs/ICAP_SDD_V2.0.md');

// ── A. 迁移 0058 ────────────────────────────────────────────────
check('A1 建表 agent_model_config', /CREATE TABLE IF NOT EXISTS agent_model_config/.test(mig));
check('A2 稳定编码列 agent_code + 中文列 agent_name + config jsonb',
  /agent_code\s+varchar\(48\)/.test(mig) && /agent_name\s+varchar\(64\)/.test(mig) && /config\s+jsonb/.test(mig));
check('A3 provider CHECK 五值 + 温度 CHECK 0–2',
  /chk_amc_provider CHECK \(provider IN \('qwen','bailian','openai_compatible','gemini','custom'\)\)/.test(mig) &&
  /chk_amc_temp CHECK \(temperature >= 0 AND temperature <= 2\)/.test(mig));
check('A4 唯一索引 uq_amc_code（org_id, agent_code）软删过滤',
  /CREATE UNIQUE INDEX IF NOT EXISTS uq_amc_code ON agent_model_config \(org_id, agent_code\) WHERE deleted_at IS NULL/.test(mig));
check('A5 RLS org_isolation + icap_app 授权 + set_updated_at 触发器',
  /ENABLE ROW LEVEL SECURITY/.test(mig) && /CREATE POLICY org_isolation/.test(mig) &&
  /GRANT SELECT, INSERT, UPDATE, DELETE ON agent_model_config TO icap_app/.test(mig) &&
  /EXECUTE FUNCTION set_updated_at\(\)/.test(mig));
const seedCodes = ['tripgate', 'profile', 'diligence', 'assign_match', 'first_followup', 'quotation',
  'pi_contract', 'negotiation', 'sample_followup', 'market_insight', 'advisory', 'bi_report'];
check('A6 种子 12 类 Agent 全在（agent_code 幂等锚）',
  seedCodes.every((c) => mig.includes(`'${c}'`)), seedCodes.filter((c) => !mig.includes(`'${c}'`)).join(','));
check('A7 种子幂等 ON CONFLICT DO NOTHING', /ON CONFLICT \(org_id, agent_code\) WHERE deleted_at IS NULL DO NOTHING/.test(mig));

// ── B. 后端服务/控制器 ──────────────────────────────────────────
check('B1 控制器前缀 @Controller(\'system/models\')', /@Controller\('system\/models'\)/.test(ctl));
check('B2 写动作守卫 @RequireCapability(\'setting:edit\')', /@RequireCapability\('setting:edit'\)/.test(ctl));
check('B3 三端点 GET / + GET options + PATCH :agentCode',
  /@Get\(\)/.test(ctl) && /@Get\('options'\)/.test(ctl) && /@Patch\(':agentCode'\)/.test(ctl));
check('B4 apiKey 掩码不覆盖：mergeSourceConfig + maskConfigValue',
  svc.includes('mergeSourceConfig') && svc.includes('maskConfigValue') &&
  /mergeSourceConfig\([\s\S]*?\{ apiKey: input\.apiKey \}/.test(svc));
check('B5 列表/更新过滤 deleted_at IS NULL', (svc.match(/deleted_at IS NULL/g) || []).length >= 2);
check('B6 provider 候选后端单一来源 options()', /options\(\): \{ value: string; label: string \}\[\]/.test(svc));
check('B7 模块已注册 ModelConfigController + ModelConfigService',
  /ModelConfigController/.test(appmod) && /ModelConfigService/.test(appmod));

// ── C. 前端菜单/spec ────────────────────────────────────────────
check('C1 menu M9-10 叶子（model-selection / 模型选择配置 / sysOnly）',
  /key: 'model-selection'/.test(menu) && /code: 'M9-10'/.test(menu) && /title: '模型选择配置'/.test(menu) && /sysOnly: true/.test(menu));
check('C2 menu 三级功能点 M9-10-01', /code: 'M9-10-01'/.test(menu));
check('C3 spec 行编辑动作 ACT_EDIT_AGENT_MODEL（PATCH + rowIdKey + adminOnly）',
  /const ACT_EDIT_AGENT_MODEL: ActionDef = \{[\s\S]*?method: 'PATCH'[\s\S]*?path: '\/system\/models\/:agent_code'[\s\S]*?rowIdKey: 'agent_code'[\s\S]*?adminOnly: true/.test(spec));
check('C4 apiKey 字段为 password + noAutofill', /name: 'apiKey'[\s\S]*?type: 'password', noAutofill: true/.test(spec));
check('C5 列表 LIST_AGENT_MODELS（path + idKey + rowActions）',
  /const LIST_AGENT_MODELS: ListDef = \{[\s\S]*?path: '\/system\/models'[\s\S]*?idKey: 'agent_code'[\s\S]*?rowActions: \[ACT_EDIT_AGENT_MODEL\]/.test(spec));
check('C6 provider 中文标签（通义千问/百炼/Gemini 联网/自定义）',
  /qwen: '通义千问'/.test(spec) && /bailian: '百炼'/.test(spec) && /gemini: 'Gemini 联网'/.test(spec) && /custom: '自定义'/.test(spec));
check('C7 M9_SPECS 挂载 model-selection 页面键', /'M9\/model-selection': \{[\s\S]*?lists: \[LIST_AGENT_MODELS\]/.test(spec));

// ── D. SDD 文档集中说明 ─────────────────────────────────────────
check('D1 §10.2 扩写为 12 类业务 Agent 总表', /### 10\.2 [^\n]*12 类业务 Agent/.test(sdd));
check('D2 新增 §10.5 模型选择与路由配置（M9-10）', /### 10\.5 模型选择与路由配置（M9-10）/.test(sdd));
check('D3 §10.5 落库口径 agent_model_config（迁移 0058）', /表 `agent_model_config`（迁移 0058）/.test(sdd));
check('D4 §10.1 Model Router 行补注 M9-10/§10.5 交叉引用',
  /Model Router[\s\S]*?M9-10[\s\S]*?§10\.5/.test(sdd) || /在 M9-10 维护，见 §10\.5/.test(sdd));
check('D5 §9 接口清单追加 ModelConfigController /system/models',
  /ModelConfigController `\/system\/models`/.test(sdd) && /PATCH \/:agentCode[\s\S]*?setting:edit/.test(sdd));

console.log(`model_selection_selfcheck: fails=${fail}`);
process.exit(fail === 0 ? 0 : 1);

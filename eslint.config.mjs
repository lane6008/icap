import tseslint from 'typescript-eslint';

// —— ICAP 本地 ESLint 插件（WP-03 / M6-06 工作日历纪律）——
// 业务域禁止裸时间常量：SLA/限时计算必须走 @icap/domain libs/sla + work_calendar（PDP D3.15/D4）。
// sla 为唯一权威实现、auth 为会话基础设施（非业务 SLA 域），各自文件豁免。
const TIME_MS = new Set([1000, 60000, 3600000, 86400000]);
const TIME_UNIT = new Set([60, 3600, 86400]);

const icapPlugin = {
  rules: {
    'no-raw-time-constants': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          raw:
            '业务域禁止裸时间常量（值={{ val }}）；SLA/限时计算必须调用 @icap/domain libs/sla（addWorkHours/diffWorkHours）+ work_calendar，见 PDP D3.15/D4。',
        },
      },
      create(context) {
        return {
          Literal(node) {
            const v = node.value;
            if (typeof v === 'number' && (TIME_MS.has(v) || TIME_UNIT.has(v))) {
              context.report({ node, messageId: 'raw', data: { val: String(v) } });
            }
          },
        };
      },
    },
  },
};

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/*.config.js', '**/coverage/**'],
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    },
    plugins: { icap: icapPlugin },
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // WP-03 纪律：业务域禁用裸毫秒/小时常量
      'icap/no-raw-time-constants': 'error',
    },
  },
  {
    // 豁免：SLA 权威实现 + 会话基础设施 + 测试夹具
    files: ['packages/domain/src/sla/**', 'apps/icap-api/src/auth/**', '**/*.test.ts', '**/*.spec.ts'],
    rules: { 'icap/no-raw-time-constants': 'off' },
  },
);

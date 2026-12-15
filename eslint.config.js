import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const deepImport = {
  group: ['@psv/*/*'],
  message: '패키지끼리는 공개 진입점(@psv/shared, @psv/game-core)으로만 가져온다.',
};

const crossPackageRelative = {
  group: [
    '**/packages/**',
    '**/apps/**',
    '**/shared/src/**',
    '**/game-core/src/**',
    '**/server/src/**',
    '**/client/src/**',
  ],
  message: '다른 패키지 파일을 상대 경로로 가져오지 않는다. @psv/* 공개 진입점을 쓴다.',
};

const pureLayerBans = {
  group: [
    'three',
    'three/**',
    'react',
    'react/**',
    'react-dom',
    'react-dom/**',
    'colyseus',
    '@colyseus/*',
    'better-sqlite3',
  ],
  message: 'shared·game-core는 렌더링·UI·네트워크·DB에 의존하지 않는 순수 TypeScript다.',
};

const domGlobals = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'location',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'HTMLElement',
  'HTMLCanvasElement',
  'Element',
  'Node',
  'Event',
  'fetch',
].map((name) => ({ name, message: 'shared·game-core는 DOM·브라우저 API에 의존하지 않는다.' }));

// flat config에서 같은 규칙은 뒤의 설정이 앞을 덮으므로 범위마다 금지 목록을 합쳐서 한 번에 준다
const restrictImports = (...patterns) => ({
  'no-restricted-imports': ['error', { patterns: [deepImport, crossPackageRelative, ...patterns] }],
});

export default tseslint.config(
  {
    ignores: [
      'prototype/**',
      'assets/**',
      'assets-src/**',
      'docs/**',
      '**/dist/**',
      '**/node_modules/**',
      'apps/client/public/**',
      '**/coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      ...restrictImports(),
    },
  },
  {
    files: ['*.{js,ts}', 'apps/server/**/*.{ts,js}', 'apps/*/*.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['packages/shared/**/*.ts'],
    rules: {
      ...restrictImports(pureLayerBans, {
        group: ['@psv/game-core', '@psv/game-core/**'],
        message: 'shared는 game-core에 의존하지 않는다(의존 방향: game-core → shared).',
      }),
      'no-restricted-globals': ['error', ...domGlobals],
    },
  },
  {
    files: ['packages/game-core/**/*.ts'],
    rules: {
      ...restrictImports(pureLayerBans),
      'no-restricted-globals': ['error', ...domGlobals],
    },
  },
  {
    files: ['apps/server/**/*.ts'],
    rules: {
      ...restrictImports({
        group: ['@psv/client', '@psv/client/**'],
        message: '서버는 클라이언트 코드를 가져오지 않는다. 공용 코드는 @psv/shared에 둔다.',
      }),
    },
  },
  {
    files: ['apps/client/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...restrictImports({
        group: ['@psv/server', '@psv/server/**'],
        message: '클라이언트는 서버 코드를 가져오지 않는다. 공용 코드는 @psv/shared에 둔다.',
      }),
    },
  },
);

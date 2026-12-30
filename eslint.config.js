import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

const NO_TYPESCRIPT = 'This repository is JavaScript only.';

export default [
  { ignores: ['**/node_modules/', '**/.next/', '**/.turbo/', '**/coverage/'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: globals.node,
    },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'all' }],
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },
  {
    files: ['apps/api/src/**/*.js', 'packages/shared/src/**/*.js'],
    // Server code logs through pino so that redaction and request IDs apply.
    rules: { 'no-console': 'error' },
  },
  {
    files: ['apps/api/src/server.js'],
    rules: { 'no-console': ['error', { allow: ['error'] }] },
  },
  {
    // Commands talk to the person who runs them.
    files: ['apps/api/src/cli/**/*.js'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['apps/web/**/*.{js,jsx}'],
    plugins: { '@next/next': nextPlugin, 'react-hooks': reactHooks },
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    settings: { next: { rootDir: 'apps/web' } },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
      ...reactHooks.configs.recommended.rules,
    },
  },
  {
    files: ['**/test/**/*.{js,jsx}'],
    languageOptions: { globals: globals.jest },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-syntax': ['error', { selector: 'Program', message: NO_TYPESCRIPT }],
    },
  },
  prettier,
];

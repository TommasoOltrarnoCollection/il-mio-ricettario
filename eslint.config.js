import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default [
  {ignores: ['node_modules/**', 'dist/**', 'design/f1/**', 'test-results/**', 'playwright-report/**']},
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {files: ['**/*.{js,ts,tsx,mjs}'], languageOptions: {globals: {...globals.node, ...globals.browser, ...globals.serviceworker}}},
];

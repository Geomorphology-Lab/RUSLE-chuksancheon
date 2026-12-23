import js from '@eslint/js';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['dist', 'work', 'data_private', 'test-results', 'playwright-report', '.venv'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ['scripts/**/*.mjs', 'tests/**/*.{mjs,ts}', '*.config.*'], languageOptions: { globals: globals.node } },
  { files: ['src/**/*.{ts,tsx}'], ...hooks.configs.flat['recommended-latest'], languageOptions: { globals: globals.browser } },
);

import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    '**/coverage/',
    '**/cdk.out/',
    '**/.turbo/',
    'docs/',
  ]),
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
  {
    // NFR-14: core has no platform dependency (no Node built-ins, no browser globals).
    files: ['packages/core/**/*.ts'],
    ignores: ['packages/core/**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^node:',
              message: '@kohra/core must stay platform-free (NFR-14).',
            },
          ],
          paths: ['fs', 'path', 'os', 'crypto', 'http', 'https', 'child_process', 'events'].map(
            (name) => ({ name, message: '@kohra/core must stay platform-free (NFR-14).' }),
          ),
        },
      ],
      'no-restricted-globals': [
        'error',
        ...[
          'window',
          'document',
          'navigator',
          'localStorage',
          'indexedDB',
          'process',
          'Buffer',
          'fetch',
        ].map((name) => ({ name, message: '@kohra/core must stay platform-free (NFR-14).' })),
      ],
    },
  },
  {
    // The driver app and console bundle @kohra/iot-client; only src/node.ts may use Node APIs.
    files: ['packages/iot-client/src/**/*.ts'],
    ignores: ['packages/iot-client/src/node.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [{ regex: '^node:', message: 'Browser code: Node APIs go in src/node.ts.' }],
          paths: ['fs', 'path', 'os', 'crypto', 'net', 'tls', 'child_process'].map((name) => ({
            name,
            message: 'Browser code: Node APIs go in src/node.ts.',
          })),
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['process', 'Buffer', 'require'].map((name) => ({
          name,
          message: 'Browser code: Node APIs go in src/node.ts.',
        })),
      ],
    },
  },
  prettier,
);

import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const CORE_BASE_NODE_BUILTINS = [
  'fs',
  'path',
  'os',
  'crypto',
  'http',
  'https',
  'child_process',
  'events',
];
const EXTRA_NODE_BUILTINS = [
  'net',
  'tls',
  'dgram',
  'dns',
  'stream',
  'zlib',
  'url',
  'buffer',
  'util',
  'worker_threads',
  'perf_hooks',
  'assert',
  'tty',
  'vm',
  'module',
];
const ALL_NODE_BUILTINS = [...CORE_BASE_NODE_BUILTINS, ...EXTRA_NODE_BUILTINS];

const CORE_BASE_GLOBALS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'indexedDB',
  'process',
  'Buffer',
  'fetch',
];
const EXTRA_CORE_GLOBALS = [
  'WebSocket',
  'sessionStorage',
  'location',
  'history',
  'AudioContext',
  'webkitAudioContext',
  'DeviceMotionEvent',
  'speechSynthesis',
  'XMLHttpRequest',
  'Request',
  'Response',
  'caches',
  'setTimeout',
  'setInterval',
];
const ALL_CORE_GLOBALS = [...CORE_BASE_GLOBALS, ...EXTRA_CORE_GLOBALS];

const BROWSER_IO_GLOBALS = [
  'navigator',
  'DeviceMotionEvent',
  'AudioContext',
  'webkitAudioContext',
  'indexedDB',
  'caches',
  'localStorage',
  'sessionStorage',
  'fetch',
  'WebSocket',
  'XMLHttpRequest',
  'Request',
  'Response',
];
const SERVICE_BROWSER_GLOBALS = [
  'window',
  'document',
  'location',
  'history',
  'speechSynthesis',
  ...BROWSER_IO_GLOBALS,
];

const UI_AND_CLIENT_PACKAGES = [
  'react',
  'react-dom',
  'zustand',
  'idb-keyval',
  'eruda',
  'maplibre-gl',
  '@tanstack/react-query',
  'aws-amplify',
];

const DEEP_CORE_PATTERN = {
  regex: '^@kohra/core/[^/]+/.+',
  message: 'Import only @kohra/core/<slice> public barrels.',
};
const STRICT_TS_RULES = {
  '@typescript-eslint/no-non-null-assertion': 'error',
  '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
};

const banPaths = (names, message) => names.map((name) => ({ name, message }));
const banGlobals = (names, message) => names.map((name) => ({ name, message }));

function coreSliceBoundary(slice, forbiddenSlices) {
  const msg = `@kohra/core/${slice} must stay platform-free (NFR-14).`;
  return {
    files: [`packages/core/${slice}/**/*.ts`],
    ignores: ['**/*.test.ts'],
    rules: {
      ...STRICT_TS_RULES,
      'no-console': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^node:', message: msg },
            { regex: '^@aws-sdk/', message: msg },
            { regex: '^aws-cdk-lib(?:/|$)', message: msg },
            { regex: '^@kohra/iot-client(?:/|$)', message: msg },
            DEEP_CORE_PATTERN,
            {
              regex: `(?:^@kohra/core/|\\.\\./)(${forbiddenSlices.join('|')})(?:/|$)`,
              message: `@kohra/core/${slice} cannot depend on ${forbiddenSlices.join(', ')}.`,
            },
          ],
          paths: [
            ...banPaths(ALL_NODE_BUILTINS, msg),
            ...banPaths(UI_AND_CLIENT_PACKAGES, msg),
            ...banPaths(['mqtt', 'aedes', 'ws'], msg),
          ],
        },
      ],
      'no-restricted-globals': ['error', ...banGlobals(ALL_CORE_GLOBALS, msg)],
    },
  };
}

const DRIVE_BASE_PATTERNS = [
  { regex: '^node:', message: 'Browser code cannot import Node built-ins.' },
  { regex: '^aws-cdk-lib(?:/|$)', message: 'Drive app cannot import CDK.' },
  { regex: '^@aws-sdk/', message: 'Drive app uses @kohra/iot-client, not AWS SDK directly.' },
  DEEP_CORE_PATTERN,
  {
    regex: '^@kohra/iot-client/node$',
    message: 'Browser code cannot import @kohra/iot-client/node.',
  },
  {
    regex:
      '^(?:@kohra/(?:tiles-builder|infra|incident|iot-attach|hazard|sweeper|visibility|console|simulator)|(?:\\.\\./){2,}(?:services|infra|packages/tiles-builder|apps/console|apps/simulator))(?:/|$)',
    message: 'Drive app cannot import server, infra, CLI, or sibling app modules.',
  },
];
const DRIVE_BASE_PATHS = [
  ...banPaths(ALL_NODE_BUILTINS, 'Browser code cannot import Node built-ins.'),
  ...banPaths(
    ['aedes', 'ws', 'aws-cdk-lib'],
    'Drive app cannot import Node-only or infra packages.',
  ),
];

const SERVICE_BASE_PATTERNS = [
  DEEP_CORE_PATTERN,
  {
    regex: '^@kohra/iot-client(?:/|$)',
    message: 'Services do not use browser/Cognito @kohra/iot-client.',
  },
  { regex: '^aws-cdk-lib(?:/|$)', message: 'Service runtime code cannot import CDK.' },
  {
    regex:
      '^(?:@kohra/(?:tiles-builder|infra|drive|console|simulator)|(?:\\.\\./){2,}(?:apps|infra|packages/tiles-builder))(?:/|$)',
    message: 'Services cannot import apps, infra, or CLI packages.',
  },
];
const SERVICE_BASE_PATHS = banPaths(
  [...UI_AND_CLIENT_PACKAGES, 'mqtt', 'aedes', 'aws-cdk-lib'],
  'Services cannot import UI, browser, broker, or CDK packages.',
);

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
  coreSliceBoundary('estimate', ['detect', 'match', 'relevance', 'cluster', 'severity', 'physics']),
  coreSliceBoundary('match', ['estimate', 'detect', 'relevance', 'cluster', 'severity', 'physics']),
  coreSliceBoundary('detect', ['relevance', 'cluster', 'severity', 'physics']),
  {
    files: ['packages/tiles-builder/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      ...STRICT_TS_RULES,
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            DEEP_CORE_PATTERN,
            {
              regex: '^@kohra/iot-client(?:/|$)',
              message: 'tiles-builder CLI does not talk to IoT.',
            },
            { regex: '^aws-cdk-lib(?:/|$)', message: 'tiles-builder cannot import CDK.' },
            {
              regex:
                '^(?:@kohra/(?:drive|console|simulator|hazard|sweeper|visibility|incident|iot-attach|infra)|(?:\\.\\./){2,}(?:apps|services|infra))(?:/|$)',
              message: 'tiles-builder cannot import apps, services, or infra.',
            },
          ],
          paths: banPaths(
            UI_AND_CLIENT_PACKAGES,
            'tiles-builder CLI cannot import browser or UI packages.',
          ),
        },
      ],
      'no-restricted-globals': [
        'error',
        ...banGlobals(SERVICE_BROWSER_GLOBALS, 'tiles-builder CLI cannot use browser globals.'),
      ],
    },
  },
  {
    files: ['apps/drive/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.*'],
    rules: {
      ...STRICT_TS_RULES,
      'no-restricted-imports': [
        'error',
        { patterns: DRIVE_BASE_PATTERNS, paths: DRIVE_BASE_PATHS },
      ],
    },
  },
  {
    files: ['apps/drive/src/engine/**/*.ts'],
    ignores: ['**/*.test.*'],
    rules: {
      ...STRICT_TS_RULES,
      'no-console': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...DRIVE_BASE_PATTERNS,
            {
              regex: '^@kohra/iot-client(?:/|$)',
              message: 'DriveEngine uses a messaging adapter interface, not @kohra/iot-client.',
            },
            {
              regex: '(?:\\.\\./)+adapters(?:/|$)',
              allowTypeImports: true,
              message:
                'DriveEngine depends on adapter interfaces, not concrete adapters (TD 12.1).',
            },
          ],
          paths: [
            ...DRIVE_BASE_PATHS,
            ...banPaths(
              ['react', 'react-dom', 'zustand', 'idb-keyval', 'eruda'],
              'DriveEngine must stay plain TypeScript without React/UI/storage packages (TD 12.1).',
            ),
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...banGlobals(
          [...SERVICE_BROWSER_GLOBALS, 'alert', 'confirm'],
          'DriveEngine cannot call DOM or browser APIs directly (TD 12.1).',
        ),
      ],
    },
  },
  {
    files: ['apps/drive/src/{screens,components,store}/**/*.{ts,tsx}'],
    ignores: ['**/*.test.*'],
    rules: {
      ...STRICT_TS_RULES,
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...DRIVE_BASE_PATTERNS,
            {
              regex: '^@kohra/iot-client(?:/|$)',
              message: 'UI/store must not import @kohra/iot-client directly (TD 12.1).',
            },
            {
              regex: '(?:\\.\\./)+adapters(?:/|$)',
              allowTypeImports: true,
              message: 'UI/store must not import concrete adapters directly (TD 12.1).',
            },
          ],
          paths: [
            ...DRIVE_BASE_PATHS,
            ...banPaths(
              ['idb-keyval', 'eruda'],
              'UI/store must reach storage/debug only through adapters (TD 12.1).',
            ),
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...banGlobals(
          BROWSER_IO_GLOBALS,
          'UI/store cannot call browser sensor, storage, or network globals directly (TD 12.1).',
        ),
      ],
    },
  },
  {
    files: ['apps/console/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.*'],
    rules: {
      ...STRICT_TS_RULES,
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^node:', message: 'Console browser code cannot import Node built-ins.' },
            { regex: '^aws-cdk-lib(?:/|$)', message: 'Console app cannot import CDK.' },
            DEEP_CORE_PATTERN,
            {
              regex: '^@kohra/iot-client/node$',
              message: 'Console browser code cannot import @kohra/iot-client/node.',
            },
            {
              regex:
                '^(?:@kohra/(?:tiles-builder|infra|drive|simulator|incident|iot-attach|hazard|sweeper|visibility)|(?:\\.\\./){2,}(?:services|infra|packages/tiles-builder|apps/drive|apps/simulator))(?:/|$)',
              message: 'Console app cannot import server, infra, CLI, or other apps.',
            },
          ],
          paths: [
            ...banPaths(ALL_NODE_BUILTINS, 'Console browser code cannot import Node built-ins.'),
            ...banPaths(
              ['aedes', 'ws', 'aws-cdk-lib'],
              'Console app cannot import Node-only or infra packages.',
            ),
          ],
        },
      ],
    },
  },
  {
    files: ['services/{incident,iot-attach,visibility}/src/**/*.ts'],
    ignores: ['**/*.test.*'],
    rules: {
      ...STRICT_TS_RULES,
      'no-restricted-imports': [
        'error',
        { patterns: SERVICE_BASE_PATTERNS, paths: SERVICE_BASE_PATHS },
      ],
      'no-restricted-globals': [
        'error',
        ...banGlobals(SERVICE_BROWSER_GLOBALS, 'Backend services cannot use browser globals.'),
      ],
    },
  },
  {
    files: ['services/{incident,iot-attach,visibility}/src/domain/**/*.ts'],
    ignores: ['**/*.test.*'],
    rules: {
      ...STRICT_TS_RULES,
      'no-console': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...SERVICE_BASE_PATTERNS,
            { regex: '^@aws-sdk/', message: 'Service domain logic must stay AWS-SDK-free.' },
            { regex: '^node:', message: 'Service domain logic must stay platform-free.' },
          ],
          paths: [
            ...SERVICE_BASE_PATHS,
            ...banPaths(ALL_NODE_BUILTINS, 'Service domain logic must stay platform-free.'),
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...banGlobals(
          [...SERVICE_BROWSER_GLOBALS, 'process', 'Buffer', 'setTimeout', 'setInterval'],
          'Service domain logic must stay pure and platform-free.',
        ),
      ],
    },
  },
  {
    files: ['apps/drive/test/verify-drive.mjs', 'apps/drive/test/verify-yamuna.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  prettier,
);

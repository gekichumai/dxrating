import type { UserConfig } from 'vite-plus'

// The `lint` block of vite.config.ts. It has its own file so that oxlint-plugins/workspace-deps.mts, which oxlint loads
// while it reads the config, can check the jsPlugins below without loading Vite.
export const lint = {
  rules: {
    'no-non-null-assertion': 'off',
    'no-shadow': 'off',
    'react-hooks/exhaustive-deps': 'off',
    'react/react-in-jsx-scope': 'off',
    'jsx-a11y/alt-text': 'off',
    'jsx-a11y/click-events-have-key-events': 'off',
    'import/no-named-as-default': 'off',
    'import/no-named-as-default-member': 'off',
    'import/no-unassigned-import': 'off',
    // React Compiler diagnostics: the apps do not use the compiler
    'react/exhaustive-effect-dependencies': 'off',
    'react/globals': 'off',
    'react/hooks': 'off',
    'react/immutability': 'off',
    'react/incompatible-library': 'off',
    'react/preserve-manual-memoization': 'off',
    'react/purity': 'off',
    'react/refs': 'off',
    'react/set-state-in-effect': 'off',
    'no-restricted-properties': [
      'error',
      {
        property: 'ratingEligibility',
        message:
          "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
      },
    ],
    'workspace/declared-dependency': 'error',
    'vite-plus/prefer-vite-plus-imports': 'error',
  },
  categories: {
    correctness: 'warn',
    suspicious: 'warn',
  },
  plugins: ['react', 'typescript', 'jsx-a11y', 'import'],
  ignorePatterns: [
    'apps/web/src/paraglide',
    'dist',
    'node_modules',
    'scripts/annotator/*.json',
    'apps/web/ios',
    'apps/web/android',
    'apps/server',
    'apps/web/src/routeTree.gen.ts',
  ],
  overrides: [
    {
      files: ['packages/maimai-domain/src/rating-entries.ts'],
      rules: {
        'no-restricted-properties': 'off',
      },
    },
    {
      files: ['apps/web/src/**', 'apps/admin/src/**'],
      rules: {
        'react/rules-of-hooks': 'error',
        'react/exhaustive-deps': [
          'error',
          {
            additionalHooks: '^(useAsync|useAsyncFn)$',
          },
        ],
        'dxrating/no-nested-component': 'error',
        'dxrating/no-void': 'error',
        'dxrating/webauthn-request-owner': 'error',
        'typescript/no-floating-promises': [
          'error',
          {
            allowForKnownSafeCalls: [
              {
                from: 'package',
                package: '@tanstack/router-core',
                name: ['NavigateFn', 'UseNavigateResult'],
              },
              {
                from: 'package',
                package: '@tanstack/query-core',
                name: ['invalidateQueries'],
              },
              {
                from: 'package',
                package: 'web-haptics',
                name: ['trigger'],
              },
              {
                from: 'package',
                package: 'react-hot-toast',
                name: ['promise'],
              },
            ],
          },
        ],
        'typescript/no-misused-promises': 'error',
      },
    },
    {
      files: ['apps/web/src/**'],
      rules: {
        'dxrating/internal-href': 'error',
      },
    },
    {
      files: ['apps/web/src/setup/**', 'apps/web/src/routes/-chart-og-meta.ts'],
      rules: {
        'dxrating/internal-href': 'off',
      },
    },
    {
      files: ['apps/backend/src/**/*.ts', 'apps/admin-api/src/**/*.ts'],
      rules: {
        'dxrating/cleanup-in-finalizer': 'error',
      },
    },
    {
      files: ['apps/web/src/hooks/useConditionalPasskey.ts'],
      rules: {
        'dxrating/webauthn-request-owner': 'off',
      },
    },
    {
      files: ['**/__tests__/**', '**/*.test.ts', '**/*.test.tsx'],
      rules: {
        'dxrating/internal-href': 'off',
        'dxrating/cleanup-in-finalizer': 'off',
        'dxrating/no-void': 'off',
        'typescript/no-floating-promises': 'off',
        'typescript/no-misused-promises': 'off',
      },
    },
    {
      files: ['**/*.ts', '**/*.tsx'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['packages/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^\\.{1,2}/(.*/)?([^/.]+|[^/]*\\.js)$',
                allowTypeImports: true,
                message: 'Node loads this package from source: write the .ts extension.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['packages/oneshot-renderer/**/*.ts', 'packages/**/__tests__/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/**/*.ts', 'apps/**/*.tsx'],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
          {
            property: 'multiverInternalLevelValue',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) from @gekichumai/maimai-domain, or read it from getSongCatalog(document, version, region): one rule for every version and server.",
          },
          {
            property: 'serverOverrides',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) and its version with sheetVersionOn(sheet, region) from @gekichumai/maimai-domain: one rule for every version and server.",
          },
        ],
      },
    },
    {
      files: ['apps/web/**/*.ts', 'apps/web/**/*.tsx'],
      rules: {
        'dxrating/derived-query-keys': 'error',
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '^swr(/|$)',
                message:
                  'Use useQuery(orpc.<route>.queryOptions({ input })) or requestQuery from @/lib/query: the key is derived from the request.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/web/src/**/*.ts', 'apps/web/src/**/*.tsx'],
      rules: {
        'no-restricted-globals': [
          'error',
          {
            name: 'localStorage',
            message:
              'Use persisted(key, schema, fallback) from @/utils/persisted; a module that keeps its own stored format takes browserStorage(area) from there.',
          },
          {
            name: 'sessionStorage',
            message:
              'Use persisted(key, schema, fallback) from @/utils/persisted; a module that keeps its own stored format takes browserStorage(area) from there.',
          },
          {
            name: 'fetch',
            message:
              'Call the API through @/lib/orpc (orpc.<route>.queryOptions() with TanStack Query, apiClient.<route>() otherwise): it sets credentials and the derived query key.',
          },
        ],
        'no-restricted-properties': [
          'error',
          {
            object: 'window',
            property: 'localStorage',
            message:
              'Use persisted(key, schema, fallback) from @/utils/persisted; a module that keeps its own stored format takes browserStorage(area) from there.',
          },
          {
            object: 'window',
            property: 'sessionStorage',
            message:
              'Use persisted(key, schema, fallback) from @/utils/persisted; a module that keeps its own stored format takes browserStorage(area) from there.',
          },
          {
            object: 'globalThis',
            property: 'localStorage',
            message:
              'Use persisted(key, schema, fallback) from @/utils/persisted; a module that keeps its own stored format takes browserStorage(area) from there.',
          },
          {
            object: 'globalThis',
            property: 'sessionStorage',
            message:
              'Use persisted(key, schema, fallback) from @/utils/persisted; a module that keeps its own stored format takes browserStorage(area) from there.',
          },
          {
            object: 'window',
            property: 'fetch',
            message:
              'Call the API through @/lib/orpc (orpc.<route>.queryOptions() with TanStack Query, apiClient.<route>() otherwise): it sets credentials and the derived query key.',
          },
          {
            object: 'globalThis',
            property: 'fetch',
            message:
              'Call the API through @/lib/orpc (orpc.<route>.queryOptions() with TanStack Query, apiClient.<route>() otherwise): it sets credentials and the derived query key.',
          },
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
          {
            property: 'multiverInternalLevelValue',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) from @gekichumai/maimai-domain, or read it from getSongCatalog(document, version, region): one rule for every version and server.",
          },
          {
            property: 'serverOverrides',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) and its version with sheetVersionOn(sheet, region) from @gekichumai/maimai-domain: one rule for every version and server.",
          },
        ],
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'react-use',
                importNames: ['useLocalStorage', 'useSessionStorage'],
                message:
                  'Use usePersisted(persisted(key, schema, fallback)) from @/utils/persisted: react-use casts the stored JSON without checking it.',
              },
            ],
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '^swr(/|$)',
                message:
                  'Use useQuery(orpc.<route>.queryOptions({ input })) or requestQuery from @/lib/query: the key is derived from the request.',
              },
              {
                regex: '^@gekichumai/api-contract$',
                importNamePattern:
                  'DTO$|^(UserFeatures|PublicAnnouncement|AnnouncementsListResponse|MaimaiNetStatus|AppUpdatePolicy|DeviceSession|NetImportPlayerProfile|NetImportDoneEvent)$',
                message:
                  'Read API responses with the types of @/lib/serverTypes (apps/web/src/lib/serverTypes.ts), where every enum is open (OpenServerValue): the backend deploys and rolls back separately, so a response may hold a value this build does not know. Look one up with knownServerValue or isKnownServerValue; add the alias there if it is missing.',
              },
            ],
          },
        ],
      },
    },
    {
      files: [
        'apps/web/src/lib/serverTypes.ts',
        'apps/web/src/**/__tests__/**',
        'apps/web/src/**/*.test.ts',
        'apps/web/src/**/*.test.tsx',
      ],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'react-use',
                importNames: ['useLocalStorage', 'useSessionStorage'],
                message:
                  'Use usePersisted(persisted(key, schema, fallback)) from @/utils/persisted: react-use casts the stored JSON without checking it.',
              },
            ],
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '^swr(/|$)',
                message:
                  'Use useQuery(orpc.<route>.queryOptions({ input })) or requestQuery from @/lib/query: the key is derived from the request.',
              },
            ],
          },
        ],
      },
    },
    {
      files: [
        'apps/web/src/lib/orpc.ts',
        'apps/web/src/lib/privateApi.ts',
        'apps/web/src/lib/dailyPuzzleApi.ts',
        'apps/web/src/catalog/clientCatalog.ts',
        'apps/web/src/catalog/communityOverlay.ts',
        'apps/web/src/components/rating/io/export/RenderToOneShotImageButton.tsx',
        'apps/web/src/components/rating/io/import/divingFishImport.ts',
      ],
      rules: {
        'no-restricted-globals': [
          'error',
          {
            name: 'localStorage',
            message:
              'Use persisted(key, schema, fallback) from @/utils/persisted; a module that keeps its own stored format takes browserStorage(area) from there.',
          },
          {
            name: 'sessionStorage',
            message:
              'Use persisted(key, schema, fallback) from @/utils/persisted; a module that keeps its own stored format takes browserStorage(area) from there.',
          },
        ],
      },
    },
    {
      files: [
        'apps/web/src/utils/persisted.ts',
        'apps/web/src/**/__tests__/**',
        'apps/web/src/**/*.test.ts',
        'apps/web/src/**/*.test.tsx',
      ],
      rules: {
        'no-restricted-globals': 'off',
        'no-restricted-properties': [
          'error',
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
          {
            property: 'multiverInternalLevelValue',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) from @gekichumai/maimai-domain, or read it from getSongCatalog(document, version, region): one rule for every version and server.",
          },
          {
            property: 'serverOverrides',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) and its version with sheetVersionOn(sheet, region) from @gekichumai/maimai-domain: one rule for every version and server.",
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/**/*.ts', 'apps/backend/src/**/*.tsx'],
      rules: {
        'gdp-ts/no-define-proof': 'error',
        'gdp-ts/no-proof-assertion': 'error',
        'no-restricted-properties': [
          'error',
          {
            property: 'captureException',
            message:
              'Use reportFailure(error) from lib/functions/sentry: it alone decides which failures reach Sentry (client aborts, expected errors) and tags wrapped database and NET failures.',
          },
          {
            property: 'captureEvent',
            message:
              'Use reportFailure(error) from lib/functions/sentry: it alone decides which failures reach Sentry (client aborts, expected errors) and tags wrapped database and NET failures.',
          },
          {
            property: 'runPromise',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runPromiseExit',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runPromiseWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runPromiseExitWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runFork',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runForkWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runCallback',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runCallbackWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runSync',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runSyncExit',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runSyncWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runSyncExitWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
          {
            property: 'multiverInternalLevelValue',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) from @gekichumai/maimai-domain, or read it from getSongCatalog(document, version, region): one rule for every version and server.",
          },
          {
            property: 'serverOverrides',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) and its version with sheetVersionOn(sheet, region) from @gekichumai/maimai-domain: one rule for every version and server.",
          },
        ],
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@sentry/node',
                message:
                  'Import Sentry from lib/functions/sentry and report failures with reportFailure(error): it alone decides which failures reach Sentry.',
              },
            ],
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '(^|/)lxns(/index)?(\\.ts)?$',
                message: 'Use services/lxns/viewer: its functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)maishift(/index)?(\\.ts)?$',
                message: 'Use services/maishift/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)diving-fish(/index)?(\\.ts)?$',
                message: 'Use services/diving-fish/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)kamaitachi(/index)?(\\.ts)?$',
                message: 'Use services/kamaitachi/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)proofs/viewer-is(\\.ts)?$',
                importNames: ['viewerFromSession', 'viewerFromAgent'],
                message:
                  "Only app.ts turns the request's session into a SessionViewer, and only services/agent-io/auth.ts wraps a verified agent token (gdp-ts).",
              },
              {
                regex: '^effect/Effect$',
                importNames: [
                  'runPromise',
                  'runPromiseExit',
                  'runPromiseWith',
                  'runPromiseExitWith',
                  'runFork',
                  'runForkWith',
                  'runCallback',
                  'runCallbackWith',
                  'runSync',
                  'runSyncExit',
                  'runSyncWith',
                  'runSyncExitWith',
                ],
                message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
              },
              {
                regex: '^hono/cors$',
                message:
                  'CORS comes from the HTTP surface: give a path its policy in CORS_GROUP_PATHS, or a policy its headers and methods in CORS_POLICIES (packages/api-contract/src/http-surface.ts), and apply it with the cors middleware of apps/backend/src/cors.ts.',
              },
              {
                regex: '(^|/)lib/functions/client(\\.ts)?$',
                importNames: ['withMaimaiNETClient'],
                message:
                  "Run a maimai NET import with runNetImport (services/functions/fetch-net-records/run.ts): it alone logs in, reads the pages and the player profile, records the telemetry and words maimai NET's failures (answer.ts), the same for every NET import route.",
              },
              {
                regex: '(^|/)net-assets/player-profile(\\.ts)?$',
                importNames: ['playerProfileWithReportEffect', 'playerProfileEffect'],
                message:
                  "Run a maimai NET import with runNetImport (services/functions/fetch-net-records/run.ts): it alone logs in, reads the pages and the player profile, records the telemetry and words maimai NET's failures (answer.ts), the same for every NET import route.",
              },
              {
                regex: '(^|/)telemetry(\\.ts)?$',
                importNames: ['recordNetSuccess', 'recordNetFailure', 'recordPlayerProfile', 'recordPlaylogDetails'],
                message:
                  "Run a maimai NET import with runNetImport (services/functions/fetch-net-records/run.ts): it alone logs in, reads the pages and the player profile, records the telemetry and words maimai NET's failures (answer.ts), the same for every NET import route.",
              },
              {
                regex: '(^|/)playlog-details(\\.ts)?$',
                importNames: ['attachPlaylogDetailsEffect'],
                message:
                  "Run a maimai NET import with runNetImport (services/functions/fetch-net-records/run.ts): it alone logs in, reads the pages and the player profile, records the telemetry and words maimai NET's failures (answer.ts), the same for every NET import route.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/services/functions/fetch-net-records/run.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@sentry/node',
                message:
                  'Import Sentry from lib/functions/sentry and report failures with reportFailure(error): it alone decides which failures reach Sentry.',
              },
            ],
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '(^|/)lxns(/index)?(\\.ts)?$',
                message: 'Use services/lxns/viewer: its functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)maishift(/index)?(\\.ts)?$',
                message: 'Use services/maishift/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)diving-fish(/index)?(\\.ts)?$',
                message: 'Use services/diving-fish/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)kamaitachi(/index)?(\\.ts)?$',
                message: 'Use services/kamaitachi/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)proofs/viewer-is(\\.ts)?$',
                importNames: ['viewerFromSession', 'viewerFromAgent'],
                message:
                  "Only app.ts turns the request's session into a SessionViewer, and only services/agent-io/auth.ts wraps a verified agent token (gdp-ts).",
              },
              {
                regex: '^effect/Effect$',
                importNames: [
                  'runPromise',
                  'runPromiseExit',
                  'runPromiseWith',
                  'runPromiseExitWith',
                  'runFork',
                  'runForkWith',
                  'runCallback',
                  'runCallbackWith',
                  'runSync',
                  'runSyncExit',
                  'runSyncWith',
                  'runSyncExitWith',
                ],
                message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
              },
              {
                regex: '^hono/cors$',
                message:
                  'CORS comes from the HTTP surface: give a path its policy in CORS_GROUP_PATHS, or a policy its headers and methods in CORS_POLICIES (packages/api-contract/src/http-surface.ts), and apply it with the cors middleware of apps/backend/src/cors.ts.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/lib/functions/sentry.ts', 'apps/backend/src/**/*.test.ts'],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            property: 'runPromise',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runPromiseExit',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runPromiseWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runPromiseExitWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runFork',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runForkWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runCallback',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runCallbackWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runSync',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runSyncExit',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runSyncWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'runSyncExitWith',
            message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
          },
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
          {
            property: 'multiverInternalLevelValue',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) from @gekichumai/maimai-domain, or read it from getSongCatalog(document, version, region): one rule for every version and server.",
          },
          {
            property: 'serverOverrides',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) and its version with sheetVersionOn(sheet, region) from @gekichumai/maimai-domain: one rule for every version and server.",
          },
        ],
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '(^|/)lxns(/index)?(\\.ts)?$',
                message: 'Use services/lxns/viewer: its functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)maishift(/index)?(\\.ts)?$',
                message: 'Use services/maishift/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)diving-fish(/index)?(\\.ts)?$',
                message: 'Use services/diving-fish/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)kamaitachi(/index)?(\\.ts)?$',
                message: 'Use services/kamaitachi/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)proofs/viewer-is(\\.ts)?$',
                importNames: ['viewerFromSession', 'viewerFromAgent'],
                message:
                  "Only app.ts turns the request's session into a SessionViewer, and only services/agent-io/auth.ts wraps a verified agent token (gdp-ts).",
              },
              {
                regex: '^effect/Effect$',
                importNames: [
                  'runPromise',
                  'runPromiseExit',
                  'runPromiseWith',
                  'runPromiseExitWith',
                  'runFork',
                  'runForkWith',
                  'runCallback',
                  'runCallbackWith',
                  'runSync',
                  'runSyncExit',
                  'runSyncWith',
                  'runSyncExitWith',
                ],
                message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
              },
              {
                regex: '^hono/cors$',
                message:
                  'CORS comes from the HTTP surface: give a path its policy in CORS_GROUP_PATHS, or a policy its headers and methods in CORS_POLICIES (packages/api-contract/src/http-surface.ts), and apply it with the cors middleware of apps/backend/src/cors.ts.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/proofs/**'],
      rules: {
        'gdp-ts/no-define-proof': 'off',
        'gdp-ts/no-proof-assertion': 'off',
        'gdp-ts/no-exported-prover': 'error',
      },
    },
    {
      files: [
        'apps/backend/src/services/lxns/**',
        'apps/backend/src/services/maishift/**',
        'apps/backend/src/services/diving-fish/**',
        'apps/backend/src/services/kamaitachi/**',
      ],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@sentry/node',
                message:
                  'Import Sentry from lib/functions/sentry and report failures with reportFailure(error): it alone decides which failures reach Sentry.',
              },
            ],
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '(^|/)proofs/viewer-is(\\.ts)?$',
                importNames: ['viewerFromSession', 'viewerFromAgent'],
                message:
                  "Only app.ts turns the request's session into a SessionViewer, and only services/agent-io/auth.ts wraps a verified agent token (gdp-ts).",
              },
              {
                regex: '^effect/Effect$',
                importNames: [
                  'runPromise',
                  'runPromiseExit',
                  'runPromiseWith',
                  'runPromiseExitWith',
                  'runFork',
                  'runForkWith',
                  'runCallback',
                  'runCallbackWith',
                  'runSync',
                  'runSyncExit',
                  'runSyncWith',
                  'runSyncExitWith',
                ],
                message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
              },
              {
                regex: '^hono/cors$',
                message:
                  'CORS comes from the HTTP surface: give a path its policy in CORS_GROUP_PATHS, or a policy its headers and methods in CORS_POLICIES (packages/api-contract/src/http-surface.ts), and apply it with the cors middleware of apps/backend/src/cors.ts.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/app.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@sentry/node',
                message:
                  'Import Sentry from lib/functions/sentry and report failures with reportFailure(error): it alone decides which failures reach Sentry.',
              },
            ],
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '(^|/)lxns(/index)?(\\.ts)?$',
                message: 'Use services/lxns/viewer: its functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)maishift(/index)?(\\.ts)?$',
                message: 'Use services/maishift/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)diving-fish(/index)?(\\.ts)?$',
                message: 'Use services/diving-fish/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)kamaitachi(/index)?(\\.ts)?$',
                message: 'Use services/kamaitachi/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)proofs/viewer-is(\\.ts)?$',
                importNames: ['viewerFromAgent'],
                message: 'Only services/agent-io/auth.ts turns a verified agent token into a SessionViewer (gdp-ts).',
              },
              {
                regex: '^effect/Effect$',
                importNames: [
                  'runPromise',
                  'runPromiseExit',
                  'runPromiseWith',
                  'runPromiseExitWith',
                  'runFork',
                  'runForkWith',
                  'runCallback',
                  'runCallbackWith',
                  'runSync',
                  'runSyncExit',
                  'runSyncWith',
                  'runSyncExitWith',
                ],
                message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
              },
              {
                regex: '^hono/cors$',
                message:
                  'CORS comes from the HTTP surface: give a path its policy in CORS_GROUP_PATHS, or a policy its headers and methods in CORS_POLICIES (packages/api-contract/src/http-surface.ts), and apply it with the cors middleware of apps/backend/src/cors.ts.',
              },
              {
                regex: '(^|/)lib/functions/client(\\.ts)?$',
                importNames: ['withMaimaiNETClient'],
                message:
                  "Run a maimai NET import with runNetImport (services/functions/fetch-net-records/run.ts): it alone logs in, reads the pages and the player profile, records the telemetry and words maimai NET's failures (answer.ts), the same for every NET import route.",
              },
              {
                regex: '(^|/)net-assets/player-profile(\\.ts)?$',
                importNames: ['playerProfileWithReportEffect', 'playerProfileEffect'],
                message:
                  "Run a maimai NET import with runNetImport (services/functions/fetch-net-records/run.ts): it alone logs in, reads the pages and the player profile, records the telemetry and words maimai NET's failures (answer.ts), the same for every NET import route.",
              },
              {
                regex: '(^|/)telemetry(\\.ts)?$',
                importNames: ['recordNetSuccess', 'recordNetFailure', 'recordPlayerProfile', 'recordPlaylogDetails'],
                message:
                  "Run a maimai NET import with runNetImport (services/functions/fetch-net-records/run.ts): it alone logs in, reads the pages and the player profile, records the telemetry and words maimai NET's failures (answer.ts), the same for every NET import route.",
              },
              {
                regex: '(^|/)playlog-details(\\.ts)?$',
                importNames: ['attachPlaylogDetailsEffect'],
                message:
                  "Run a maimai NET import with runNetImport (services/functions/fetch-net-records/run.ts): it alone logs in, reads the pages and the player profile, records the telemetry and words maimai NET's failures (answer.ts), the same for every NET import route.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/services/agent-io/auth.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@sentry/node',
                message:
                  'Import Sentry from lib/functions/sentry and report failures with reportFailure(error): it alone decides which failures reach Sentry.',
              },
            ],
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '(^|/)lxns(/index)?(\\.ts)?$',
                message: 'Use services/lxns/viewer: its functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)maishift(/index)?(\\.ts)?$',
                message: 'Use services/maishift/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)diving-fish(/index)?(\\.ts)?$',
                message: 'Use services/diving-fish/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)kamaitachi(/index)?(\\.ts)?$',
                message: 'Use services/kamaitachi/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)proofs/viewer-is(\\.ts)?$',
                importNames: ['viewerFromSession'],
                message: "Only app.ts turns the request's session into a SessionViewer (gdp-ts).",
              },
              {
                regex: '^effect/Effect$',
                importNames: [
                  'runPromise',
                  'runPromiseExit',
                  'runPromiseWith',
                  'runPromiseExitWith',
                  'runFork',
                  'runForkWith',
                  'runCallback',
                  'runCallbackWith',
                  'runSync',
                  'runSyncExit',
                  'runSyncWith',
                  'runSyncExitWith',
                ],
                message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
              },
              {
                regex: '^hono/cors$',
                message:
                  'CORS comes from the HTTP surface: give a path its policy in CORS_GROUP_PATHS, or a policy its headers and methods in CORS_POLICIES (packages/api-contract/src/http-surface.ts), and apply it with the cors middleware of apps/backend/src/cors.ts.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/test/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '^hono/cors$',
                message:
                  'CORS comes from the HTTP surface: give a path its policy in CORS_GROUP_PATHS, or a policy its headers and methods in CORS_POLICIES (packages/api-contract/src/http-surface.ts), and apply it with the cors middleware of apps/backend/src/cors.ts.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/cors.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@sentry/node',
                message:
                  'Import Sentry from lib/functions/sentry and report failures with reportFailure(error): it alone decides which failures reach Sentry.',
              },
            ],
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                regex: '(^|/)lxns(/index)?(\\.ts)?$',
                message: 'Use services/lxns/viewer: its functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)maishift(/index)?(\\.ts)?$',
                message: 'Use services/maishift/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)diving-fish(/index)?(\\.ts)?$',
                message: 'Use services/diving-fish/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)kamaitachi(/index)?(\\.ts)?$',
                message: 'Use services/kamaitachi/viewer: its user-scoped functions demand a ViewerIs proof (gdp-ts).',
              },
              {
                regex: '(^|/)proofs/viewer-is(\\.ts)?$',
                importNames: ['viewerFromSession', 'viewerFromAgent'],
                message:
                  "Only app.ts turns the request's session into a SessionViewer, and only services/agent-io/auth.ts wraps a verified agent token (gdp-ts).",
              },
              {
                regex: '^effect/Effect$',
                importNames: [
                  'runPromise',
                  'runPromiseExit',
                  'runPromiseWith',
                  'runPromiseExitWith',
                  'runFork',
                  'runForkWith',
                  'runCallback',
                  'runCallbackWith',
                  'runSync',
                  'runSyncExit',
                  'runSyncWith',
                  'runSyncExitWith',
                ],
                message: 'Run Effects through runApp (src/runtime.ts): the request runner joins its work on shutdown.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/admin-api/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^\\.{1,2}/.*\\.js$',
                message: 'Use extensionless relative imports in TypeScript source.',
              },
              {
                group: [
                  '@gekichumai/backend/**',
                  '!@gekichumai/backend/db-schema',
                  '!@gekichumai/backend/edge-cache',
                  '!@gekichumai/backend/http-client',
                ],
                message:
                  'admin-api may import only @gekichumai/backend/db-schema, /edge-cache and /http-client (gekichumai/meta#50 R2.2).',
              },
              {
                regex: '^@gekichumai/backend$',
                message:
                  'admin-api may import only @gekichumai/backend/db-schema, /edge-cache and /http-client (gekichumai/meta#50 R2.2).',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['packages/api-contract/src/private/**'],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            object: 'z',
            property: 'string',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'number',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'int',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'int32',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'uint32',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'int64',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'uint64',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'float32',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'float64',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'bigint',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'coerce',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'iso',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            object: 'z',
            property: 'date',
            message:
              'Build private contract schemas from ./storable (PgText, PgInteger, PgBigint, PgTimestamp, fromQuery): PostgreSQL rejects U+0000, lone surrogates, integers beyond the column and years outside 1 to 9999, so a bare primitive lets them through to a 500.',
          },
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
        ],
      },
    },
    {
      files: ['packages/api-contract/src/private/storable.ts'],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/request-runner.ts', 'apps/backend/src/net-login-probe.ts', 'apps/backend/src/test/**'],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            property: 'captureException',
            message:
              'Use reportFailure(error) from lib/functions/sentry: it alone decides which failures reach Sentry (client aborts, expected errors) and tags wrapped database and NET failures.',
          },
          {
            property: 'captureEvent',
            message:
              'Use reportFailure(error) from lib/functions/sentry: it alone decides which failures reach Sentry (client aborts, expected errors) and tags wrapped database and NET failures.',
          },
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
          {
            property: 'multiverInternalLevelValue',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) from @gekichumai/maimai-domain, or read it from getSongCatalog(document, version, region): one rule for every version and server.",
          },
          {
            property: 'serverOverrides',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) and its version with sheetVersionOn(sheet, region) from @gekichumai/maimai-domain: one rule for every version and server.",
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/**/*.test.ts', 'apps/backend/src/**/*.test.tsx'],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
          {
            property: 'multiverInternalLevelValue',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) from @gekichumai/maimai-domain, or read it from getSongCatalog(document, version, region): one rule for every version and server.",
          },
          {
            property: 'serverOverrides',
            message:
              "Resolve a sheet's level with sheetLevelOn(sheet, { version, region }) and its version with sheetVersionOn(sheet, region) from @gekichumai/maimai-domain: one rule for every version and server.",
          },
        ],
      },
    },
    {
      files: ['apps/backend/src/services/dxdata-openapi.test.ts', 'apps/backend/src/services/mcp/server.test.ts'],
      rules: {
        'no-restricted-properties': [
          'error',
          {
            property: 'ratingEligibility',
            message:
              "Read a stored play's best 50 hint with best50HintOf from @gekichumai/maimai-domain: it also reads a Diving-Fish source.",
          },
        ],
      },
    },
    {
      files: ['apps/web/src/lib/query.ts'],
      rules: {
        'dxrating/derived-query-keys': 'off',
      },
    },
    {
      files: ['apps/backend/**/*.ts', 'apps/backend/**/*.tsx', 'apps/backend/**/*.mjs'],
      rules: {
        'dxrating/single-env-loader': 'error',
      },
    },
    {
      files: ['apps/backend/src/**/*.ts', 'apps/backend/src/**/*.tsx'],
      rules: {
        'dxrating/settings-from-config': 'error',
      },
    },
    {
      files: ['apps/backend/src/config.ts', 'apps/backend/src/test/env.ts'],
      rules: {
        'dxrating/single-env-loader': 'off',
      },
    },
    {
      files: ['apps/backend/src/config.ts', 'apps/backend/src/test/**', 'apps/backend/src/**/*.test.ts'],
      rules: {
        'dxrating/settings-from-config': 'off',
      },
    },
    {
      files: [
        '**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
        '**/__tests__/**',
        'apps/backend/src/test/**',
        'apps/web/src/test-utils/**',
      ],
      rules: {
        'test-boundaries/no-own-module-mock': 'error',
        'test-boundaries/shared-test-double': 'error',
        'test-boundaries/no-conditional-expect': 'error',
        'test-boundaries/scratch-database': 'error',
      },
    },
    {
      files: [
        'apps/backend/src/test/account-deletion.test.ts',
        'apps/backend/src/test/auth-mail.test.ts',
        'apps/backend/src/test/chart-og-image.test.ts',
        'apps/backend/src/test/cloud-save-server-imports.test.ts',
        'apps/backend/src/test/credential-hygiene-sentry-http.test.ts',
        'apps/backend/src/test/email-verification-protocol.test.ts',
        'apps/backend/src/test/maimai-net-status.test.ts',
        'apps/backend/src/test/net-import-http.test.ts',
        'apps/backend/src/test/oneshot-renderer-http.test.ts',
        'apps/web/src/__tests__/sheets-loading.test.tsx',
        'apps/web/src/components/auth/__tests__/LoginForm.test.tsx',
        'apps/web/src/components/auth/__tests__/LoginForm.turnstile.test.tsx',
        'apps/web/src/components/global/__tests__/CatalogUnverifiedHint.test.tsx',
        'apps/web/src/components/global/__tests__/ResponsiveDialog.test.tsx',
        'apps/web/src/components/global/__tests__/SideEffector.test.tsx',
        'apps/web/src/components/global/backgrounds/__tests__/VersionBackground.test.tsx',
        'apps/web/src/components/global/preferences/__tests__/LocaleSelector.test.tsx',
        'apps/web/src/components/global/preferences/__tests__/SecuritySection.test.tsx',
        'apps/web/src/components/global/preferences/__tests__/ThemeSelector.test.tsx',
        'apps/web/src/components/global/preferences/__tests__/UserProfileModal.test.tsx',
        'apps/web/src/components/global/site-meta/__tests__/About.test.tsx',
        'apps/web/src/components/home/__tests__/HomeHub.test.tsx',
        'apps/web/src/components/layout/__tests__/AppTabs.test.tsx',
        'apps/web/src/components/layout/__tests__/ThemedBody.test.tsx',
        'apps/web/src/components/layout/__tests__/TopBar.test.tsx',
        'apps/web/src/components/rating/__tests__/RatingCalculatorAddEntryForm.test.tsx',
        'apps/web/src/components/rating/io/import/NetImportProgress.test.tsx',
        'apps/web/src/components/rating/io/import/__tests__/ImportFromLxnsButtonListItem.cloud.test.tsx',
        'apps/web/src/components/rating/io/import/__tests__/ImportFromLxnsButtonListItem.test.tsx',
        'apps/web/src/components/sheet/tags/__tests__/SheetTags.test.tsx',
        'apps/web/src/components/song/__tests__/SongHeaderAliases.test.tsx',
        'apps/web/src/components/song/hub/__tests__/songHubCatalog.test.tsx',
        'apps/web/src/hooks/__tests__/useAuth.test.tsx',
        'apps/web/src/models/__tests__/useUserRecords.test.tsx',
        'apps/web/src/models/scores/__tests__/cloudSaveActions.test.ts',
        'apps/web/src/models/scores/__tests__/fetchFeaturesSession.test.ts',
        'apps/web/src/pages/__tests__/LxnsOauthCallback.test.tsx',
        'apps/web/src/pages/__tests__/ProgressSummaryPage.test.tsx',
        'apps/web/src/pages/__tests__/RecentPage.test.tsx',
        'apps/web/src/pages/__tests__/SheetList.test.tsx',
        'apps/web/src/pages/__tests__/SongHubPage.test.tsx',
        'apps/web/src/pages/__tests__/SongPage.test.tsx',
        'apps/web/src/pages/__tests__/TrendingPage.test.tsx',
        'apps/web/src/pages/__tests__/platesFollowSiteRegion.test.tsx',
        'apps/web/src/routes/__tests__/-account-reset-password.test.tsx',
        'apps/web/src/routes/__tests__/-account-security.test.tsx',
        'apps/web/src/routes/__tests__/-account-verify-email.test.tsx',
        'apps/web/src/routes/__tests__/-charts-trending.test.tsx',
        'apps/web/src/routes/__tests__/-index.test.ts',
        'apps/web/src/routes/__tests__/-song-hub-route.test.ts',
        'apps/web/src/test-utils/setup-auth.ts',
      ],
      rules: {
        'test-boundaries/no-own-module-mock': 'off',
      },
    },
  ],
  jsPlugins: [
    './oxlint-plugins/workspace-deps.mts',
    {
      name: 'gdp-ts',
      specifier: '@gdp-ts/core/lint/plugin',
    },
    {
      name: 'dxrating',
      specifier: './packages/oxlint-plugin/index.ts',
    },
    {
      name: 'test-boundaries',
      specifier: './scripts/lint/test-boundaries.mjs',
    },
    {
      name: 'vite-plus',
      specifier: 'vite-plus/oxlint-plugin',
    },
  ],
} satisfies UserConfig['lint']
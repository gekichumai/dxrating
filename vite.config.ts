import { defineConfig } from 'vite-plus'
import { lint } from './lint.config.mts'

export default defineConfig({
  fmt: {
    printWidth: 120,
    tabWidth: 2,
    useTabs: false,
    semi: false,
    singleQuote: true,
    trailingComma: 'all',
    ignorePatterns: [
      'apps/web/src/paraglide',
      'dist',
      'node_modules',
      'packages/dxdata/dxdata.json',
      'packages/dxdata/dxdata.field-rules.json',
      'packages/dxdata/snapshot.json',
      'packages/dxdata/legacy-song-ids.json',
      'scripts/annotator/*.json',
      'packages/maimai-domain/test-vectors/*.json',
      'apps/web/src/search-eval/*.json',
      'apps/backend/drizzle',
      '.github',
      '.superset',
      '*.md',
      '*.yaml',
      '*.yml',
      'apps/web/src/routeTree.gen.ts',
    ],
  },
  lint,
})
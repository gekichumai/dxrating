// A node:test file (Playwright runs only *.spec.ts), so `pnpm test:completeness` runs it in a second.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PAGES, pageRouteFiles } from './hydration-pages.ts'

test('every page route is in the hydration matrix', () => {
  const routes = pageRouteFiles()
  const missing = routes.filter((file) => !(file in PAGES))
  const gone = Object.keys(PAGES).filter((file) => !routes.includes(file))
  assert.deepEqual(
    { missing, gone },
    { missing: [], gone: [] },
    `${missing.map((file) => `src/routes/${file} renders on the server but is not in the hydration matrix.`).join('\n')}` +
      `${gone.map((file) => `\nPAGES names src/routes/${file}, which is not a server-rendered page route.`).join('')}\n` +
      'Add each page route to PAGES in apps/web/e2e/hydration-pages.ts with a URL that renders it, or remove the entry.',
  )
})
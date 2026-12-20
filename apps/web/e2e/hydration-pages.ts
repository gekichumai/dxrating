// The pages the hydration matrix (hydration-matrix.spec.ts) loads. Plain Node can import this file, so
// hydration-pages.test.mts checks that every page route is listed without starting Playwright.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

type CatalogSong = { id: string; sheets: { id: string; type: string; difficulty: string }[] }
export const { songs } = JSON.parse(
  readFileSync(fileURLToPath(import.meta.resolve('@gekichumai/dxdata/snapshot.json')), 'utf8'),
) as { songs: CatalogSong[] }

const song = songs.find((candidate) => candidate.sheets.some((s) => s.type === 'dx' && s.difficulty === 'master'))!
const sheetPath = `/songs/${song.id}/dx/master`

/** Every server-rendered page route file under src/routes, with the URL the hydration matrix loads for it. */
export const PAGES: Record<string, string> = {
  'index.tsx': '/',
  'search.tsx': '/search?q=oshama',
  'songs_.$songId.tsx': `/songs/${song.id}`,
  'songs/$songId/$type/$difficulty.tsx': sheetPath,
  'songs/$songId/$type/$difficulty_.tolerance.tsx': `${sheetPath}/tolerance`,
  '$songId/$type/$difficulty.tsx': `/${song.id}/dx/master`,
  'charts/recent.tsx': '/charts/recent',
  'charts/trending.tsx': '/charts/trending',
  'constants/index.tsx': '/constants',
  'constants/$level.tsx': '/constants/14p',
  'versions/index.tsx': '/versions',
  'versions/$version.tsx': '/versions/magical',
  'plates/index.tsx': '/plates',
  'plates/$plate.tsx': '/plates/geki-kiwami',
  'rating.tsx': '/rating',
  'tools/rating.tsx': '/tools/rating',
  'tools/tolerance.tsx': '/tools/tolerance',
  'random.tsx': '/random',
  'daily.tsx': '/daily',
  'me/history.tsx': '/me/history',
  'me/progress.tsx': '/me/progress',
  'me/records.tsx': '/me/records',
  'me/recommend.tsx': '/me/recommend',
  'account/index.tsx': '/account',
  'account/security.tsx': '/account/security',
  'developers.tsx': '/developers',
  'privacy-policy.tsx': '/privacy-policy',
  'terms-of-service.tsx': '/terms-of-service',
  'io/import/maishift.oauth_callback.tsx': '/io/import/maishift/oauth_callback?status=error&error=access_denied',
  'io/import/diving-fish.oauth_callback.tsx': '/io/import/diving-fish/oauth_callback?status=error&error=access_denied',
  'io/import/kamaitachi.oauth_callback.tsx': '/io/import/kamaitachi/oauth_callback?status=error&error=access_denied',
  'daily_.chart.tsx': '/daily/chart',
}

const routesDirectory = fileURLToPath(new URL('../src/routes', import.meta.url))

/** Route files that render on the server: every .tsx under src/routes except `-` and `__` files and `ssr: false` routes. */
export const pageRouteFiles = () =>
  readdirSync(routesDirectory, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx') && !/(^|\/)(-|__)/.test(file))
    .filter((file) => !/ssr:\s*false/.test(readFileSync(`${routesDirectory}/${file}`, 'utf8')))
    .sort()
import { expect, test } from '@playwright/test'
import { localizePath } from '../src/setup/locale'
import { collectPageErrors, waitForHydration } from './hydration'
import { PAGES, songs } from './hydration-pages'

// The server renders in UTC and en-US. The skewed clock stands for HTML the edge cache rendered earlier: a first render
// that reads the clock instead of the rendered-at time then differs in any time zone. The browser locales are ones the
// site doesn't offer, so the unprefixed URLs still serve English.

const PROFILES = [
  {
    name: 'phone',
    use: {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      timezoneId: 'Pacific/Kiritimati',
      locale: 'de-DE',
    },
    layout: 'grid',
  },
  {
    name: 'desktop',
    use: { viewport: { width: 1280, height: 800 }, timezoneId: 'Pacific/Pago_Pago', locale: 'fr-FR' },
    layout: 'list',
  },
] as const

const LOCALES = ['en', 'ja'] as const
const CLOCK_SKEW_MS = 36 * 60 * 60 * 1000

const sheetIds = songs.flatMap((s) => s.sheets.map((sheet) => sheet.id))
const savedState = (layout: string): Record<string, string> => ({
  'app-context': JSON.stringify({ version: 'circle', region: 'intl' }),
  'rating-calculator-entries': JSON.stringify(
    sheetIds.map((sheetId, index) => ({
      sheetId,
      achievementRate: [100.5, 100.8, 99.5, 97.2][index % 4],
      comboFlag: ['fc', 'ap', 'fcp', null][index % 4],
      syncFlag: ['fs', null, 'fsd', 'sync'][index % 4],
    })),
  ),
  'favorite-sheets': JSON.stringify(sheetIds.slice(0, 20)),
  'sheet-list-layout': layout,
  'dxrating-theme': 'dark',
})

for (const profile of PROFILES) {
  test.describe(profile.name, () => {
    test.describe.configure({ mode: 'parallel' })
    test.use(profile.use)

    for (const locale of LOCALES) {
      for (const path of Object.values(PAGES)) {
        test(`${locale} ${path}`, async ({ page, baseURL }) => {
          const origin = new URL(baseURL!).origin
          await page.route(
            (url) => url.origin !== origin,
            (route) => route.abort('blockedbyclient'),
          )
          await page.route('**/monitoring/tunnel**', (route) => route.fulfill({ status: 200, body: '' }))
          await page.clock.setSystemTime(Date.now() + CLOCK_SKEW_MS)
          await page.addInitScript((state) => {
            for (const [key, value] of Object.entries(state)) localStorage.setItem(key, value)
          }, savedState(profile.layout))
          const errors = collectPageErrors(page)

          await page.goto(localizePath(path, locale))
          await waitForHydration(page)

          expect(errors, `${profile.name} ${locale} ${path}`).toEqual([])
        })
      }
    }
  })
}
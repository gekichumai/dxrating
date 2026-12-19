import { expect, type Page } from '@playwright/test'

/** React's hydration errors (minified #418-#425 and their development messages) and any uncaught error */
export function collectPageErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (/Minified React error #(418|419|420|421|422|423|424|425)|hydrat/i.test(text)) errors.push(`console: ${text}`)
  })
  return errors
}

/**
 * Waits until React owns `<main>`, then for an idle period. The probe polls inside the page, as one action:
 * `expect.poll(() => page.evaluate(…))` made every attempt a traced action with its own DOM snapshot, and on a page
 * as long as /me/records (about 40,000 nodes) the snapshots alone used up the poll's five seconds on CI
 */
export async function waitForHydration(page: Page) {
  await page.waitForLoadState('networkidle')
  await page.waitForFunction(
    () => Object.keys(document.querySelector('main') ?? document.body).some((key) => key.startsWith('__reactFiber$')),
    undefined,
    { timeout: 15_000 },
  )
  await page.evaluate(() => new Promise((resolve) => requestIdleCallback(resolve, { timeout: 2_000 })))
}

export async function expectHydrated(page: Page) {
  // The version picker opens only once React has attached its handlers (its label is localized)
  const versionButton = page.locator('button.version-switcher')
  await expect(versionButton).toHaveAttribute('aria-expanded', 'false')
  await versionButton.click()
  await expect(versionButton).toHaveAttribute('aria-expanded', 'true', { timeout: 15_000 })
}
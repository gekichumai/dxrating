import { expect, test } from '@playwright/test'
import { collectPageErrors, waitForHydration } from './hydration'

const path = '/songs/dsng_295323ty92/dx/master'

test('a local score sets a goal and a second browser can accept it without receiving the score', async ({
  browser,
  page,
  baseURL,
}) => {
  test.skip(
    !baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname),
    'Only use disposable local profiles',
  )
  await page.addInitScript(() => localStorage.setItem('chart-entry-experiment:v1', 'entry'))
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const errors = collectPageErrors(page)
  await page.goto(path)
  await waitForHydration(page)
  const input = page.locator('[data-attr="chart-score-achievement"] input').first()
  const save = page.locator('[data-attr="chart-score-save"]').first()
  await input.fill('100.4200')
  await save.click()
  await expect(page.locator('[data-attr="chart-score-undo"]').first()).toBeVisible()
  await page.locator('[data-attr="practice-pin"]').first().click()
  await page.goto('/')
  const plan = page.locator('[data-attr="practice-plan"]')
  await expect(plan).toContainText('100.4200%')
  await expect(plan).toContainText('100.5%')
  await plan.locator('[data-attr="practice-copy"]').click()
  const link = await page.evaluate(() => navigator.clipboard.readText())
  expect(new URL(link).origin).toBe(new URL(page.url()).origin)
  expect(new URL(link).hash).toMatch(/^#practice=v1\/dsht_[a-z0-9]+~100\.5$/i)
  const guest = await browser.newPage()
  const guestErrors = collectPageErrors(guest)
  await guest.goto(link)
  const preview = guest.locator('[data-attr="practice-preview"]')
  await expect(preview).toContainText('Happy Halloween')
  await expect(preview).not.toContainText('100.42')
  const other = guest.locator('[data-attr="practice-plan"]')
  await expect(other).toHaveCount(0)
  await guest.locator('[data-attr="practice-accept"]').click()
  await expect(other).toContainText('100.5%')
  await expect(other).not.toContainText('100.42')
  await expect(preview).toHaveCount(0)
  await guest.reload()
  await expect(other).toContainText('Happy Halloween')
  await guest.close()
  await plan.getByRole('link').first().click()
  await input.fill('100.55')
  await save.click()
  await page.goto('/rating')
  await expect(plan).toContainText('Target reached')
  await expect(plan).toContainText('+0.1300')
  await plan.locator('[data-attr="practice-remove"]').click()
  await expect(plan).toHaveCount(0)
  expect([...errors, ...guestErrors]).toEqual([])
})

test('a plate challenge keeps the actual rank and combo requirements', async ({ page, baseURL }) => {
  test.skip(
    !baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname),
    'Only use disposable local profiles',
  )
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  for (const [plate, goal] of [
    ['akatsuki-sho', '100%'],
    ['geki-kiwami', 'FULL COMBO'],
  ] as const) {
    await page.goto('/plates/' + plate + '?region=jp')
    await page.locator('[data-attr="plate-practice-sheet"]:enabled').first().click()
    const pin = page.locator('[data-attr="practice-pin"]').first()
    await expect(pin).toContainText(goal)
    await pin.click()
  }
  await page.goto('/')
  const plan = page.locator('[data-attr="practice-plan"]')
  await expect(plan.locator('li')).toHaveCount(2)
  await plan.locator('[data-attr="practice-copy"]').click()
  const link = await page.evaluate(() => navigator.clipboard.readText())
  expect(new URL(link).hash).toMatch(/^#practice=v1\/dsht_[a-z0-9]+~100,dsht_[a-z0-9]+~kiwami$/i)
  await page.goto(link)
  const preview = page.locator('[data-attr="practice-preview"]')
  await expect(preview).toContainText('FULL COMBO')
  await expect(preview).toContainText('100%')
  await expect(preview.locator('[data-attr="practice-accept"]')).toHaveCount(0)
})
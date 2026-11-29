import { expect, test } from '@playwright/test'
import { testId } from './support'

// This file starts from a fresh context so the pre-use gate is visible.
test.use({ storageState: { cookies: [], origins: [] } })

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('the pre-use disclaimer blocks until accepted and is remembered', async ({ page }) => {
  await page.goto('/')
  await expect(testId(page, 'disclaimer-dialog')).toBeVisible()

  // Esc must not dismiss the gate; only the explicit accept button unlocks the app.
  await page.keyboard.press('Escape')
  await expect(testId(page, 'disclaimer-dialog')).toBeVisible()

  await testId(page, 'disclaimer-accept').click()
  await expect(testId(page, 'disclaimer-dialog')).toHaveCount(0)

  await page.reload()
  await expect(testId(page, 'disclaimer-dialog')).toHaveCount(0)
  await expect(testId(page, 'import-character-primary')).toBeVisible()
})
import { expect, test } from '@playwright/test'
import { testId } from './support'

test('token lengths accept k/M shorthand and commit after editing', async ({ page, browserName }) => {
  test.skip(
    browserName === 'webkit',
    'Playwright WebKit has no working OPFS (microsoft/playwright#18235); the settings ids need the loaded workspace'
  )
  await page.goto('/')
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-defaults').click()

  const context = testId(page, 'setting-context-tokens')
  const response = testId(page, 'setting-response-tokens')

  // Intermediate typing is a local draft; the old value is not restored mid-edit.
  await context.fill('1')
  await expect(context).toHaveValue('1')
  await context.blur()
  await expect(context).toHaveAttribute('aria-invalid', 'true')
  await expect(context).toHaveValue('1')
  await expect(page.getByText(/256/)).toBeVisible()

  // k and M expand to integers, and the committed value replaces the draft.
  await context.fill('1K')
  await context.press('Enter')
  await expect(context).toHaveValue('1000')
  await expect(context).not.toHaveAttribute('aria-invalid', 'true')

  await response.fill('128k')
  await response.press('Enter')
  await expect(response).toHaveValue('128000')

  await context.fill('1M')
  await context.press('Enter')
  await expect(context).toHaveValue('1000000')

  // A reopened dialog reads the stored settings, so this proves the edits persisted.
  await page.keyboard.press('Escape')
  await page.reload()
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-defaults').click()
  await expect(testId(page, 'setting-context-tokens')).toHaveValue('1000000')
  await expect(testId(page, 'setting-response-tokens')).toHaveValue('128000')
})

test('an invalid token draft blocks saving a model service', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-models').click()
  await testId(page, 'model-add').click()

  const maxTokens = testId(page, 'model-max-tokens')
  const save = testId(page, 'model-profile-form').locator('button[type="submit"]')

  await maxTokens.fill('0')
  await maxTokens.blur()
  await expect(maxTokens).toHaveValue('0')
  await expect(save).toBeDisabled()

  await maxTokens.fill('2k')
  await maxTokens.press('Enter')
  await expect(maxTokens).toHaveValue('2000')
  await expect(save).toBeEnabled()
})
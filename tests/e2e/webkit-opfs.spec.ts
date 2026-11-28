import { expect, test } from '@playwright/test'

test.skip(({ browserName }) => browserName !== 'webkit', 'WebKit-only capability fallback')

test('WebKit surfaces an explicit OPFS capability error', async ({ page }) => {
  await page.goto('/spike.html')

  await page.getByTestId('storage-probe').click()
  await expect
    .poll(() => page.getByTestId('probe-status').getAttribute('data-status'))
    .toBe('failed')
  await expect(page.getByTestId('probe-error')).toContainText('OPFS')

  await page.getByTestId('provider-kind').selectOption('faux-tools')
  await page.getByTestId('run-agent').click()
  await expect
    .poll(() => page.getByTestId('agent-status').getAttribute('data-status'))
    .toBe('error')
  await expect(page.getByText(/OPFS/).first()).toBeVisible()
})
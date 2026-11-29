import { expect, test } from '@playwright/test'

test('the shell mounts without runtime errors', async ({ page, browserName }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => {
    pageErrors.push(error.message)
  })

  await page.goto('/')

  await expect(page).toHaveTitle('SoulMojito')
  if (browserName === 'webkit') {
    // Playwright WebKit has no working OPFS (microsoft/playwright#18235). The shell must then say
    // so and offer a retry, never pass an unreadable workspace off as an empty one.
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByTestId('workspace-retry')).toBeVisible()
  } else {
    // The empty workspace offers the first action: importing a character card.
    await expect(page.getByTestId('import-character-primary')).toBeVisible()
  }
  await expect.poll(() => pageErrors).toEqual([])
})

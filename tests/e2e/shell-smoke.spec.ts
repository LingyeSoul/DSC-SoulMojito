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

test('a collapsed sider occupies a rail and never covers the stage', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('chat-demo:sider-collapsed', 'true'))
  await page.goto('/')
  const rail = page.getByTestId('collapsed-sider')
  await expect(rail).toBeVisible()
  const railBox = await rail.boundingBox()
  const mainBox = await page.locator('main').boundingBox()
  expect(railBox).not.toBeNull()
  expect(mainBox).not.toBeNull()
  if (railBox === null || mainBox === null) {
    return
  }
  expect(mainBox.x).toBeGreaterThan(railBox.x + railBox.width)
})

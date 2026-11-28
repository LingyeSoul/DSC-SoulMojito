import { expect, test } from '@playwright/test'

test.skip(({ browserName }) => browserName === 'webkit', 'Playwright WebKit has no working OPFS (microsoft/playwright#18235)')

const TARGET = 'startup-recovery.txt'

test('worker restores an interrupted write before the first run', async ({ page }) => {
  await page.goto('/spike.html')

  const expectedHash = await page.evaluate(async (target) => {
    const root = await navigator.storage.getDirectory()
    const directory = await root.getDirectoryHandle('dsc', { create: true })
    const bytes = new TextEncoder().encode('restored-by-startup')
    const temp = `${target}.tmp.seed.1`
    const tempHandle = await directory.getFileHandle(temp, { create: true })
    const tempWriter = await tempHandle.createWritable()
    await tempWriter.write(bytes)
    await tempWriter.close()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const hash = Array.from(new Uint8Array(digest))
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
    const journal = { target, temp, expectedHash: hash }
    const journalHandle = await directory.getFileHandle(`${target}.journal`, { create: true })
    const journalWriter = await journalHandle.createWritable()
    await journalWriter.write(new TextEncoder().encode(JSON.stringify(journal)))
    await journalWriter.close()
    return hash
  }, TARGET)

  await page.getByTestId('storage-probe').click()
  await expect
    .poll(() => page.getByTestId('probe-status').getAttribute('data-status'))
    .toBe('passed')

  const restored = await page.evaluate(async (target) => {
    const root = await navigator.storage.getDirectory()
    const directory = await root.getDirectoryHandle('dsc')
    const handle = await directory.getFileHandle(target)
    return (await handle.getFile()).text()
  }, TARGET)

  expect(restored).toBe('restored-by-startup')
  expect(expectedHash).toMatch(/^[0-9a-f]{64}$/)
})
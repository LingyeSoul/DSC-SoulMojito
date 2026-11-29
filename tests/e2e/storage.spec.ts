import { expect, test } from '@playwright/test'
import { expectState, probeRow, probeRows, testId } from './support'

test.skip(({ browserName }) => browserName === 'webkit', 'Playwright WebKit has no working OPFS (microsoft/playwright#18235)')

const CHECKS = [
  'atomic-write',
  'cas-create',
  'cas-update',
  'cas-conflict',
  'branch-copy',
  'png-roundtrip',
  'crash-recovery',
] as const

test('the storage probe reports every check passing', async ({ page }) => {
  await page.goto('/spike.html')

  await testId(page, 'storage-probe').click()

  await expectState(page, 'probe-status', 'passed', 15_000)

  const rows = probeRows(page)
  await expect(rows).toHaveCount(CHECKS.length)

  await expect
    .poll(() =>
      rows.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-check')).sort()
      )
    )
    .toEqual([...CHECKS].sort())

  for (const check of CHECKS) {
    const row = probeRow(page, check)
    await expect(row).toHaveCount(1)
    await expect(row).toHaveAttribute('data-passed', 'true')
  }

  await testId(page, 'storage-probe').click()
  await expectState(page, 'probe-status', 'passed', 15_000)
  await expect(probeRows(page)).toHaveCount(CHECKS.length)
})

test('a browser without storage.persist still loads the workspace', async ({ page }) => {
  await page.addInitScript(() => {
    // Some embedded browsers expose OPFS and estimate/persisted but not persist.
    Object.defineProperty(navigator.storage, 'persist', {
      configurable: true,
      value: undefined,
    })
  })
  await page.goto('/')

  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-storage').click()
  await expect(testId(page, 'storage-persist')).toHaveCount(0)
  await expect(testId(page, 'storage-persist-unsupported')).toBeVisible()
})
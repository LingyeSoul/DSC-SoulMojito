import { expect, test } from '@playwright/test'
import { expectState, readState, testId } from './support'

test.skip(({ browserName }) => browserName === 'webkit', 'Playwright WebKit has no working OPFS (microsoft/playwright#18235)')

test('aborting a slow faux run settles on aborted', async ({ page }) => {
  await page.goto('/spike.html')

  await testId(page, 'provider-kind').selectOption('faux-slow')
  await testId(page, 'run-agent').click()

  await expectState(page, 'agent-status', 'running', 15_000)

  await testId(page, 'abort-agent').click()

  await expectState(page, 'agent-status', 'aborted', 10_000)

  const status = testId(page, 'agent-status')
  await expect.poll(() => readState(status)).not.toBe('finished')
})

test('aborting immediately after run does not hang', async ({ page }) => {
  await page.goto('/spike.html')

  await page.getByTestId('provider-kind').selectOption('faux-slow')
  await page.getByTestId('run-agent').click()
  await page.getByTestId('abort-agent').click()

  await expectState(page, 'agent-status', 'aborted', 10_000)
})
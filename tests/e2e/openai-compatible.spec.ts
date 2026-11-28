import { expect, test } from '@playwright/test'
import {
  configureOpenAiCompatibleProvider,
  expectState,
  readTextValue,
  testId,
} from './support'

test.skip(({ browserName }) => browserName === 'webkit', 'Playwright WebKit has no working OPFS (microsoft/playwright#18235)')

test('OpenAI-compatible provider streams tool calls and final text', async ({ page }) => {
  await page.goto('/spike.html')
  await configureOpenAiCompatibleProvider(page)

  await testId(page, 'run-agent').click()

  await expectState(page, 'agent-status', 'finished', 15_000)

  const steps = testId(page, 'tool-step')
  await expect(steps).toHaveCount(3)

  for (const toolName of ['store_write', 'store_read', 'store_hash']) {
    const step = page.locator(`[data-testid="tool-step"][data-tool-name="${toolName}"]`)
    await expect(step).toHaveCount(1)
    await expect(step).toHaveAttribute('data-phase', 'end')
    await expect(step).toHaveAttribute('data-error', 'false')
  }

  await expect
    .poll(() => readTextValue(testId(page, 'agent-output')))
    .toContain('OpenAI 兼容链路 验证通过')

  const canonicalPrompt = testId(page, 'canonical-prompt')
  for (const marker of [
    '<!-- dsc:persona -->',
    '<!-- dsc:world -->',
    '<!-- dsc:instructions -->',
  ]) {
    await expect.poll(() => readTextValue(canonicalPrompt)).toContain(marker)
  }
})
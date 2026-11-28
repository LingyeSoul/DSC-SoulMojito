import { expect, test } from '@playwright/test'
import { testId } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Bard',
    description: 'A test character for the Tavern chat shell.',
    personality: 'Cheerful',
    scenario: 'A candle-lit tavern.',
    first_mes: 'Welcome to the tavern!',
    alternate_greetings: [],
    tags: [],
    creator: 'e2e',
  },
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('root chat-demo imports a card, streams through Tavern, and reloads', async ({ page }) => {
  await page.goto('/')

  // Configure the OpenAI-compatible provider behind the Tavern AgentProvider form.
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-data').click()
  await testId(page, 'provider-base-url').fill('http://127.0.0.1:8791/v1')
  await testId(page, 'provider-model').fill('test-model')
  await testId(page, 'provider-key').fill('test-key')
  await page.keyboard.press('Escape')

  // Import a Tavern character card through the root shell.
  await testId(page, 'import-character').first().setInputFiles({
    name: 'e2e-bard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await expect(testId(page, 'character-select')).toHaveValue('E2E Bard')
  await expect(testId(page, 'active-character')).toContainText('E2E Bard')

  // Sending from the welcome view creates the Tavern chat and streams the reply.
  const input = testId(page, 'chat-input')
  await input.fill('Hello from the root shell')
  await testId(page, 'send-message').click()
  await expect(page.getByText('Hello from the root shell')).toBeVisible()
  await expect(page.getByText('OpenAI 兼容链路 验证通过')).toBeVisible({ timeout: 30_000 })
  // Wait for the finished event to append the assistant turn to OPFS before reloading.
  await expect(testId(page, 'stop-message')).toHaveCount(0, { timeout: 30_000 })

  // Reloading reads the chat back from OPFS through the Tavern RPC layer.
  await page.reload()
  await expect(page.getByText('OpenAI 兼容链路 验证通过')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Hello from the root shell')).toBeVisible()
  await expect(testId(page, 'character-select')).toHaveValue('E2E Bard')
})
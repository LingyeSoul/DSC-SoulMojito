import { Buffer } from 'node:buffer'
import { expect, test, type Page } from '@playwright/test'
import { addModelService, messageBodies, testId, waitForReply } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Agent Bard',
    description: 'A test character for managed Agent mode.',
    personality: 'Cheerful',
    scenario: 'A candle-lit tavern.',
    first_mes: 'The managed bard is ready.',
    alternate_greetings: [],
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['e2e'],
    creator: 'e2e',
    character_version: '1',
    extensions: {},
  },
}

const MOCK_REPLY = 'OpenAI 兼容链路 验证通过'

const openPanel = async (page: Page): Promise<void> => {
  await testId(page, 'chat-menu').click()
  await page.getByRole('menuitem', { name: /Open side panel|打开侧面板/ }).click()
  await expect(testId(page, 'side-panel')).toBeVisible()
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('a chat toggles managed Agent mode and keeps it across reload', async ({ page }) => {
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-agent-bard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  await openPanel(page)
  await testId(page, 'panel-tab-session').click()
  const toggle = testId(page, 'session-agent-mode').getByRole('switch')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')

  await testId(page, 'chat-input').fill('Say hello through the managed loop')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  // The mock endpoint only emits tool calls when the request carries tools, so
  // this proves the toggle actually reaches the managed Agent path.
  await expect(testId(page, 'agent-trace')).toBeVisible()
  await expect(testId(page, 'session-agent-tools')).toContainText('3')
  await expect(messageBodies(page)).toHaveText([
    'The managed bard is ready.',
    'Say hello through the managed loop',
    MOCK_REPLY,
  ])

  await page.reload()
  await expect(messageBodies(page)).toHaveCount(3, { timeout: 30_000 })
  await openPanel(page)
  await testId(page, 'panel-tab-session').click()
  await expect(testId(page, 'session-agent-mode').getByRole('switch')).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await expect(testId(page, 'session-agent-tools')).toContainText('3')
  // The stored reply keeps its tool steps: the folded control is visible after reload.
  await expect(testId(page, 'agent-trace')).toHaveCount(1)

  await testId(page, 'chat-input').fill('Say hello again through the managed loop')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(testId(page, 'agent-trace')).toHaveCount(2)
  await expect(messageBodies(page)).toHaveText([
    'The managed bard is ready.',
    'Say hello through the managed loop',
    MOCK_REPLY,
    'Say hello again through the managed loop',
    MOCK_REPLY,
  ])
})

test('the settings dialog persists the managed load-rounds window', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-defaults').click()

  const rounds = testId(page, 'setting-agent-history-rounds')
  await expect(rounds).toHaveValue('0')
  await rounds.fill('12')
  await page.keyboard.press('Escape')

  // Reopening reads the store, which only changes after the settings RPC lands.
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-defaults').click()
  await expect(testId(page, 'setting-agent-history-rounds')).toHaveValue('12')

  await page.reload()
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-defaults').click()
  await expect(testId(page, 'setting-agent-history-rounds')).toHaveValue('12')
})

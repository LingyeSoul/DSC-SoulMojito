import { expect, test } from '@playwright/test'
import { addModelService, messageBodies, testId, waitForReply } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Preview Bard',
    description: 'A test character for preview and rewrite.',
    personality: 'Cheerful',
    scenario: 'A candle-lit tavern.',
    first_mes: 'Welcome to the tavern!',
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

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('preview runs without a floor and rewrite opens from the last reply', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'preview-bard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()
  await expect(messageBodies(page)).toHaveText(['Welcome to the tavern!'])

  await testId(page, 'chat-menu').click()
  await testId(page, 'chat-menu-preview').click()
  await testId(page, 'preview-text').fill('A line that must not be stored.')
  await testId(page, 'preview-submit').click()
  await expect(testId(page, 'preview-result')).toContainText(MOCK_REPLY, { timeout: 60_000 })
  await page.getByRole('button', { name: /close/i }).last().click()
  await expect(messageBodies(page)).toHaveText(['Welcome to the tavern!'])

  const last = messageBodies(page).last()
  await last.hover()
  const actions = page.getByTestId('message-actions').last()
  await expect(actions).toHaveCSS('opacity', '1')
  await actions.getByTestId('message-actions-menu').click()
  await testId(page, 'message-rewrite').click()
  await testId(page, 'rewrite-feedback').fill('Keep the welcome, but make it shorter.')
  await testId(page, 'rewrite-submit').click()
  await waitForReply(page)
  await expect(messageBodies(page).last()).toHaveText(MOCK_REPLY)
  await expect(page.getByTestId('stop-message')).toHaveCount(0)
  expect(errors).toEqual([])
})
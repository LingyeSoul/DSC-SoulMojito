import { expect, test, type Page } from '@playwright/test'
import { addModelService, startEndpoint, testId } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Draft',
    description: 'A character used by the draft retention spec.',
    personality: 'Bright',
    scenario: 'A quiet study.',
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

const TYPED_DURING_SUBMIT = 'Second message typed as the run starts'

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

const openChat = async (page: Page): Promise<void> => {
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-draft.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()
  await testId(page, 'greeting-0').click()
}

test('a typed draft survives a reload', async ({ page }) => {
  await page.goto('/')
  await openChat(page)

  await testId(page, 'chat-input').fill('Survives reload')
  await page.reload()

  await expect(testId(page, 'chat-input')).toHaveValue('Survives reload')
})

test('text typed while a message is submitted survives the run', async ({ page }) => {
  const endpoint = await startEndpoint()
  try {
    await page.goto('/')
    await addModelService(page, `${endpoint.origin}/v1`, 'model-at-the-other-host', 'test-key')
    await openChat(page)

    await testId(page, 'chat-input').fill('First message')
    // Submitting yields before the worker accepts the message; the next message is typed in that gap.
    await page.evaluate((text) => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid="send-message"]')
      const input = document.querySelector<HTMLTextAreaElement>('[data-testid="chat-input"]')
      if (button === null || input === null) {
        throw new Error('the composer is missing')
      }
      button.click()
      // Bypass React's value tracker so the input event reads as a keystroke.
      const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
      if (descriptor === undefined || descriptor.set === undefined) {
        throw new Error('the textarea value setter is missing')
      }
      descriptor.set.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, TYPED_DURING_SUBMIT)

    await expect(testId(page, 'stop-message')).toHaveCount(1)
    await expect(testId(page, 'stop-message')).toHaveCount(0, { timeout: 60_000 })
    await expect(testId(page, 'chat-input')).toHaveValue(TYPED_DURING_SUBMIT)
  } finally {
    await endpoint.close()
  }
})

test('a send that cannot start puts the message back', async ({ page }) => {
  await page.goto('/')
  await openChat(page)

  await testId(page, 'chat-input').fill('Kept after a failed send')
  await testId(page, 'send-message').click()

  await expect(testId(page, 'chat-input')).toHaveValue('Kept after a failed send')
})

test('a mistyped command puts the line back', async ({ page }) => {
  await page.goto('/')
  await openChat(page)

  await testId(page, 'chat-input').fill('/no-such-command')
  await testId(page, 'send-message').click()

  await expect(testId(page, 'chat-input')).toHaveValue('/no-such-command')
})
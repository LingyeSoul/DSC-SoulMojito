import { expect, test } from '@playwright/test'
import { addModelService, messageBodies, testId, waitForReply } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Bard',
    description: 'A test character for the Tavern chat shell.',
    personality: 'Cheerful',
    scenario: 'A candle-lit tavern.',
    first_mes: 'Welcome to the tavern!',
    alternate_greetings: ['The bard looks up from a worn lute.'],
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

/** The reply the repo's OpenAI-compatible mock streams for every completion. */
const MOCK_REPLY = 'OpenAI 兼容链路 验证通过'

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('the shell configures a model service, imports a card, chats, triggers, and reloads from OPFS', async ({
  page,
}) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.goto('/')

  // The model service is configured in settings; its fields live behind stable test ids.
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()

  // Import a Tavern character card through the empty workspace.
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-bard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()
  await expect(testId(page, 'active-character')).toHaveText('E2E Bard')
  // Both greetings of the card are offered as openings.
  await expect(testId(page, 'greeting-0')).toBeVisible()
  await expect(testId(page, 'greeting-1')).toBeVisible()

  // Opening the second greeting creates the chat with that message.
  await testId(page, 'greeting-1').click()
  await expect(testId(page, 'chat-input')).toBeVisible()
  await expect(messageBodies(page)).toHaveText(['The bard looks up from a worn lute.'])

  // Sending appends the user message and streams the reply.
  await testId(page, 'chat-input').fill('Hello from the root shell')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(messageBodies(page)).toHaveText(['The bard looks up from a worn lute.', 'Hello from the root shell', MOCK_REPLY])

  // STscript /trigger appends one reply and leaves every stored message as it was.
  await testId(page, 'chat-input').fill('/trigger')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(messageBodies(page)).toHaveText([
    'The bard looks up from a worn lute.',
    'Hello from the root shell',
    MOCK_REPLY,
    MOCK_REPLY,
  ])

  // Reloading reads the chat back from OPFS through the Tavern RPC layer and reopens it.
  await page.reload()
  await expect(messageBodies(page)).toHaveCount(4, { timeout: 30_000 })
  await expect(testId(page, 'active-character')).toHaveText('E2E Bard')

  // Provider usage is stored with the reply, so the breakdown survives the reload.
  // Hovering an older reply reveals its action row and usage pill.
  await testId(page, 'message-2').hover()
  await expect(testId(page, 'message-2').getByTestId('message-actions')).toHaveCSS('opacity', '1')
  await expect(testId(page, 'message-2').getByTestId('message-usage')).toContainText('1.1k token')

  await testId(page, 'message-3').hover()
  const usage = page.getByTestId('message-usage').last()
  await expect(usage).toContainText('1.1k token')
  await usage.hover()
  await expect(testId(page, 'message-usage-card')).toContainText('87.5%')
  await expect(testId(page, 'message-usage-card')).toContainText('1,056 token')
  await page.keyboard.press('Escape')
  await expect(testId(page, 'message-usage-card')).toHaveCount(0)

  // The pill still opens the card for touch and keyboard users.
  await usage.click()
  await expect(testId(page, 'message-usage-card')).toContainText('1,056 token')
  await page.keyboard.press('Escape')

  await expect(pageErrors).toEqual([])
})

test('the library creates a world info file with an entry and keeps it across a reload', async ({ page }) => {
  await page.goto('/')

  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-worlds').click()
  await testId(page, 'world-new').click()
  await testId(page, 'world-new-name').fill('Harbor')
  await testId(page, 'world-create-confirm').click()
  await testId(page, 'world-editor').waitFor()
  await testId(page, 'world-entry-add').click()
  await testId(page, 'world-entry-title').fill('The dock')
  await testId(page, 'world-entry-keywords').fill('harbor, dock')
  await testId(page, 'world-entry-content').fill('The dock is empty at night.')
  await testId(page, 'world-save').click()
  // The entry is in the editor list before saving too (it is the local copy) and the button greys out
  // as soon as saving starts, so neither proves the write landed. The editor reports both facts:
  // not saving any more, and no longer different from what is stored.
  const editor = testId(page, 'world-editor')
  await expect(editor).toHaveAttribute('data-dirty', 'false', { timeout: 15_000 })
  await expect(editor).toHaveAttribute('data-saving', 'false')
  await expect(testId(page, 'world-entry-item')).toHaveText('The dock')

  // The entry is read back from storage after a reload, not from the editor's memory.
  await page.reload()
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-worlds').click()
  await testId(page, 'world-open').click()
  await expect(testId(page, 'world-entry-item')).toHaveText('The dock')
  await expect(testId(page, 'world-entry-content')).toHaveValue('The dock is empty at night.')
})

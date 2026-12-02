import { expect, test } from '@playwright/test'
import { addModelService, messageBodies, testId, waitForReply } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Controls',
    description: 'A character used by the chat session controls spec.',
    personality: 'Bright',
    scenario: 'A quiet study.',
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

const OPENINGS = ['Welcome to the tavern!', 'The bard looks up from a worn lute.'] as const

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('the chat menu switches the opening line and compacts the context', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.goto('/')

  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-controls.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()

  // The first opening is the one the chat starts with; the second stays available as a swipe.
  await testId(page, 'greeting-0').click()
  await expect(messageBodies(page)).toHaveText([OPENINGS[0]])

  await testId(page, 'chat-input').fill('Hello from the session controls spec')
  await testId(page, 'send-message').click()
  await expect(messageBodies(page)).toHaveCount(3, { timeout: 60_000 })

  // The menu carries all nine actions: the existing menu plus switch-opening and compact.
  await testId(page, 'chat-menu').click()
  await expect(page.getByRole('menuitem')).toHaveCount(9)
  await testId(page, 'chat-menu-switch-opening').click()

  const greetingDialog = testId(page, 'switch-greeting-dialog')
  await expect(greetingDialog).toBeVisible()
  const openingOptions = page.locator('[data-testid^="greeting-option-"]')
  await expect(openingOptions).toHaveCount(2)
  await expect(testId(page, 'greeting-option-0')).toHaveAttribute('data-current', 'true')

  await testId(page, 'greeting-option-1').click()
  await expect(greetingDialog).toHaveCount(0)
  await expect(messageBodies(page).first()).toHaveText(OPENINGS[1])
  await expect(messageBodies(page)).toHaveCount(3)

  // Compaction only succeeds with older messages outside the latest-20 window:
  // the runtime refuses a chat it has nothing to compact. /trigger appends one
  // reply per call, so 18 of them bring the chat from 3 to 21 messages.
  const TRIGGERS = 18
  for (let index = 0; index < TRIGGERS; index += 1) {
    await testId(page, 'chat-input').fill('/trigger')
    await testId(page, 'send-message').click()
    await expect(messageBodies(page)).toHaveCount(4 + index, { timeout: 60_000 })
  }
  await expect(messageBodies(page)).toHaveCount(21)

  await testId(page, 'chat-menu').click()
  const compact = testId(page, 'chat-menu-compact')
  await expect(compact).not.toHaveAttribute('aria-disabled', 'true')
  await compact.click()
  await expect(testId(page, 'compact-context-description')).toContainText('latest 20')
  await testId(page, 'confirm-accept').click()

  // The runtime stores the summary beside the log instead of deleting messages,
  // so the transcript stays intact. Success is observable as the info toast; a
  // failure would arrive as an error toast from compactChat itself.
  const toast = testId(page, 'toast')
  await expect(toast).toHaveText('Context compacted')
  await expect(toast).toHaveAttribute('data-type', 'info')
  await expect(testId(page, 'confirm-accept')).toHaveCount(0)
  await expect(messageBodies(page)).toHaveCount(21)
  await expect(messageBodies(page).first()).toHaveText(OPENINGS[1])

  await expect(pageErrors).toEqual([])
})
test('editing a non-last message hides its action row so the editor saves cleanly', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.goto('/')

  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-controls.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(messageBodies(page)).toHaveText([OPENINGS[0]])

  await testId(page, 'chat-input').fill('first question')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(messageBodies(page)).toHaveCount(3)
  await testId(page, 'chat-input').fill('second question')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(messageBodies(page)).toHaveCount(5)

  // The first user message is not the last row: while its editor is open, the floating
  // action chip must not render at all, so it can never cover the editor's Save/Cancel.
  const firstUser = testId(page, 'message-1')
  await firstUser.hover()
  const actionsBox = await firstUser.getByTestId('message-actions').boundingBox()
  const bubbleBox = await firstUser.getByTestId('message-body-1').boundingBox()
  if (actionsBox === null || bubbleBox === null) {
    throw new Error('the user action row and bubble must both be laid out')
  }
  // The floating chip belongs under the bubble: overlaying it hides the user's words.
  expect(actionsBox.y).toBeGreaterThanOrEqual(bubbleBox.y + bubbleBox.height)
  await firstUser.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
  const editor = firstUser.getByTestId('edit-message-input')
  await expect(editor).toBeVisible()
  await expect(firstUser.getByTestId('message-actions')).toHaveCount(0)
  await editor.fill('edited first question')
  await firstUser.getByTestId('save-message-edit').click()
  await expect(editor).toHaveCount(0)
  await expect(messageBodies(page).nth(1)).toHaveText('edited first question')

  await expect(pageErrors).toEqual([])
})

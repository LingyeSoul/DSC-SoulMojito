import { expect, test } from '@playwright/test'
import { messageBodies, testId } from './support'

const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Quick Reply',
    description: 'A character used to open a chat for the quick reply launcher.',
    personality: '',
    scenario: '',
    first_mes: 'Ready for a quick reply.',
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
})

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('a saved quick reply set runs from the composer launcher', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-quick-reply.json',
    mimeType: 'application/json',
    buffer: Buffer.from(CARD),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  // Create the set in the library while the chat and its composer stay mounted.
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-quickReplies').click()
  await testId(page, 'quick-reply-add').click()
  await testId(page, 'quick-reply-name').fill('Sentence starter')
  await testId(page, 'quick-reply-commands').fill('/send Quick reply fired')
  await testId(page, 'quick-reply-save').click()
  await expect(testId(page, 'quick-replies')).toHaveAttribute('data-saving', 'false')

  await page.keyboard.press('Escape')
  const launcher = testId(page, 'quick-replies-toggle')
  await expect(launcher).toBeVisible()
  await launcher.click()

  // The menu lists the set and the commands it runs.
  const option = page.locator('[data-testid^="quick-reply-run-"]')
  await expect(option).toHaveCount(1)
  await expect(option).toContainText('Sentence starter')
  await expect(option).toContainText('/send Quick reply fired')
  await option.click()

  // /send proves the stored command ran; the set name never becomes a chat message.
  await expect(messageBodies(page)).toHaveText(['Ready for a quick reply.', 'Quick reply fired'])
  await expect(testId(page, 'chat-input')).toHaveValue('')
})
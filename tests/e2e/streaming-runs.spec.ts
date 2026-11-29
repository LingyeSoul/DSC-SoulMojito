import { expect, test } from '@playwright/test'
import { addModelService, messageBodies, startEndpoint, testId, waitForReply } from './support'

/** A valid character card with one opening line, as a file to import. */
const cardFile = (name: string): { name: string; mimeType: string; buffer: Buffer } => ({
  name: `${name}.json`,
  mimeType: 'application/json',
  buffer: Buffer.from(
    JSON.stringify({
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name,
        description: '',
        personality: '',
        scenario: '',
        first_mes: 'A quiet room.',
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
  ),
})

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('a reply still streaming is shown again on returning to its chat', async ({ page }) => {
  const other = await startEndpoint()
  try {
    await page.goto('/')
    await addModelService(page, `${other.origin}/v1`, 'test-model', 'test-key')
    await testId(page, 'import-character-primary-input').setInputFiles(cardFile('E2E Slow A'))
    await testId(page, 'greeting-0').click()
    await testId(page, 'chat-input').fill('Hello')
    await testId(page, 'send-message').click()
    await expect(testId(page, 'stop-message')).toHaveCount(1)

    // Leaving for another character takes the run out of view; the worker keeps generating.
    await testId(page, 'import-character').setInputFiles(cardFile('E2E Slow B'))
    await expect(testId(page, 'start-screen')).toBeVisible()
    await expect(testId(page, 'stop-message')).toHaveCount(0)

    // Coming back shows the run where it was: still streaming, and not open to a second one.
    await testId(page, 'character-item').first().click()
    await expect(testId(page, 'stop-message')).toHaveCount(1)
    await expect(testId(page, 'send-message')).toHaveCount(0)
    await waitForReply(page)
    await expect(messageBodies(page)).toHaveCount(3)
  } finally {
    await other.close()
  }
})

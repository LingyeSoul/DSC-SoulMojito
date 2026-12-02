import { expect, test } from '@playwright/test'
import { addModelService, messageBodies, startEndpointWithModels, testId, waitForReply } from './support'

const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E User Floor',
    description: '',
    personality: '',
    scenario: '',
    first_mes: 'The floor is open.',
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

test('the sent floor appears before the reply finishes', async ({ page }) => {
  const endpoint = await startEndpointWithModels(['test-model'])
  try {
    await page.goto('/')
    await addModelService(page, `${endpoint.origin}/v1`, 'test-model', 'test-key')
    await testId(page, 'import-character-primary-input').setInputFiles({
      name: 'e2e-user-floor.json',
      mimeType: 'application/json',
      buffer: Buffer.from(CARD),
    })
    await testId(page, 'greeting-0').click()
    await expect(testId(page, 'chat-input')).toBeVisible()

    await testId(page, 'chat-input').fill('Pending floor')
    await testId(page, 'send-message').click()

    // The stored user message is projected before the reply stream ends. Its
    // real floor index proves the event landed; the transient outgoing row is
    // message--1 and is not enough.
    await expect(messageBodies(page)).toHaveCount(3, { timeout: 5_000 })
    await expect(testId(page, 'message-1')).toContainText('Pending floor')
    await expect(testId(page, 'message--1')).toHaveCount(1)
    await expect(testId(page, 'stop-message')).toHaveCount(1)

    await waitForReply(page)
    await expect(messageBodies(page)).toHaveCount(3)
  } finally {
    await endpoint.close()
  }
})

const USER_LAST_CHAT = [
  JSON.stringify({
    user_name: 'Tester',
    character_name: 'E2E User Floor',
    chat_metadata: {},
  }),
  JSON.stringify({
    name: 'E2E User Floor',
    is_user: false,
    is_system: false,
    send_date: '2026-01-01T00:00:00.000Z',
    mes: 'The floor is open.',
  }),
  JSON.stringify({
    name: 'Tester',
    is_user: true,
    is_system: false,
    send_date: '2026-01-01T00:01:00.000Z',
    mes: 'Answer this again',
  }),
].join('\n')

test('a user floor as the newest message offers regenerate and answers it', async ({ page }) => {
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-user-floor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(CARD),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()
  await testId(page, 'import-chat').setInputFiles({
    name: 'e2e-user-last.jsonl',
    mimeType: 'application/jsonl',
    buffer: Buffer.from(USER_LAST_CHAT),
  })

  await page.locator('button').filter({ hasText: 'Answer this again' }).first().click()
  await expect(messageBodies(page)).toHaveCount(2)
  await expect(testId(page, 'regenerate-message')).toBeVisible()

  await testId(page, 'regenerate-message').click()
  await waitForReply(page)
  await expect(messageBodies(page)).toHaveCount(3)
  await expect(testId(page, 'message-2')).toBeVisible()
  await expect(testId(page, 'regenerate-message')).toHaveCount(0)
})

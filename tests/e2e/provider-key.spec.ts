import { expect, test, type Page } from '@playwright/test'
import { addModelService, startEndpoint, testId, waitForReply } from './support'

/** A valid character card: enough to start a chat from its opening line. */
const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Tabs',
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

/** The storage keys of the chat demo this app was forked from, which the first visit moves into a profile. */
const LEGACY_KEYS = ['chat-demo:provider-base-url', 'chat-demo:provider-model', 'chat-demo:api-key'] as const

/** Opens the editor of the one saved service. */
const openServiceEditor = async (page: Page): Promise<void> => {
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-models').click()
  await testId(page, 'model-edit').click()
  await expect(testId(page, 'model-profile-form')).toBeVisible()
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('a stored key is not sent to another host', async ({ page }) => {
  const other = await startEndpoint()
  try {
    await page.goto('/')
    await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'secret-key')
    await openServiceEditor(page)
    await testId(page, 'model-base-url').fill(`${other.origin}/v1`)

    // With the key field empty, neither fetching the model list nor saving reaches the new host.
    await testId(page, 'model-fetch').click()
    await expect(testId(page, 'model-api-key')).toHaveAttribute('aria-invalid', 'true')
    await testId(page, 'model-profile-form').locator('button[type="submit"]').click()
    await expect(testId(page, 'model-profile-form')).toHaveCount(1)
    expect(other.requests).toEqual([])

    // A key typed for the new host is the only one that goes there, and saving keeps the new address.
    await testId(page, 'model-api-key').fill('key-for-the-other-host')
    await testId(page, 'model-fetch').click()
    await expect(testId(page, 'model-list')).toHaveCount(1)
    expect(
      other.requests.filter((request) => request.method !== 'OPTIONS')
    ).toEqual([
      { method: 'GET', path: '/v1/models', authorization: 'Bearer key-for-the-other-host', body: '' },
    ])
    await testId(page, 'model-profile-form').locator('button[type="submit"]').click()
    await expect(testId(page, 'model-profile-form')).toHaveCount(0)
    await testId(page, 'model-edit').click()
    await expect(testId(page, 'model-base-url')).toHaveValue(`${other.origin}/v1`)
  } finally {
    await other.close()
  }
})

test('a tab that was already open follows a service moved to another host', async ({ page, context }) => {
  const other = await startEndpoint()
  try {
    await page.goto('/')
    await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'secret-key')
    // The second tab loads while the service still points at its first host.
    const second = await context.newPage()
    await second.goto('/')
    await expect(testId(second, 'import-character-primary')).toBeVisible()

    await openServiceEditor(page)
    await testId(page, 'model-base-url').fill(`${other.origin}/v1`)
    await testId(page, 'model-api-key').fill('key-for-the-other-host')
    await testId(page, 'model-profile-form').locator('button[type="submit"]').click()
    await expect(testId(page, 'model-profile-form')).toHaveCount(0)

    // The second tab sends to the address the key was saved for, with that key.
    await testId(second, 'import-character-primary-input').setInputFiles({
      name: 'e2e-tabs.json',
      mimeType: 'application/json',
      buffer: Buffer.from(CARD),
    })
    await testId(second, 'greeting-0').click()
    await testId(second, 'chat-input').fill('Hello from the tab that was already open')
    await testId(second, 'send-message').click()
    await waitForReply(second)
    const posts = other.requests.filter((request) => request.method === 'POST')
    expect(posts.map((request) => request.path)).toEqual(['/v1/chat/completions'])
    expect(posts[0]?.authorization).toBe('Bearer key-for-the-other-host')
  } finally {
    await other.close()
  }
})

test('a service moved over from the chat demo is not rebuilt once deleted', async ({ page }) => {
  // Seeded once per tab: the script runs again on every navigation, and the reload below must not re-seed.
  await page.addInitScript(
    ({ keys }) => {
      if (sessionStorage.getItem('e2e-legacy-seeded') !== null) {
        return
      }
      sessionStorage.setItem('e2e-legacy-seeded', '1')
      localStorage.setItem(keys[0], 'http://127.0.0.1:8791/v1')
      localStorage.setItem(keys[1], 'test-model')
      localStorage.setItem(keys[2], 'legacy-key')
    },
    { keys: [...LEGACY_KEYS] }
  )
  await page.goto('/')
  await expect(testId(page, 'import-character-primary')).toBeVisible()

  // The move took the old entries away; left in place they would rebuild the service later.
  const legacyLeft = await page.evaluate(
    ({ keys }) => keys.map((key) => localStorage.getItem(key)),
    { keys: [...LEGACY_KEYS] }
  )
  expect(legacyLeft).toEqual([null, null, null])

  const openServices = async (): Promise<void> => {
    await testId(page, 'open-settings').click()
    await testId(page, 'settings-tab-models').click()
  }
  await openServices()
  await expect(testId(page, 'model-profile')).toHaveCount(1)
  await testId(page, 'model-delete').click()
  await testId(page, 'confirm-accept').click()
  await expect(testId(page, 'model-profile')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.reload()
  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await openServices()
  await expect(testId(page, 'model-profile')).toHaveCount(0)
})

test('the model list can be fetched before a model or key is chosen', async ({ page }) => {
  const endpoint = await startEndpoint()
  try {
    await page.goto('/')
    await testId(page, 'open-settings').click()
    await testId(page, 'settings-tab-models').click()
    await testId(page, 'model-add').click()

    // Only the address is filled in: name, model and key stay empty.
    await testId(page, 'model-base-url').fill(`${endpoint.origin}/v1`)
    await testId(page, 'model-fetch').click()

    await expect(testId(page, 'model-list')).toHaveCount(1)
    const modelButton = testId(page, 'model-list').getByRole('button', {
      name: 'model-at-the-other-host',
    })
    await expect(modelButton).toBeVisible()
    await expect(testId(page, 'model-model')).not.toHaveAttribute('aria-invalid', 'true')
    expect(endpoint.requests.filter((request) => request.method !== 'OPTIONS')).toEqual([
      { method: 'GET', path: '/v1/models', authorization: '', body: '' },
    ])

    // Picking a fetched model adds it to the multi-select list that blocks the save.
    await modelButton.click()
    await expect(testId(page, 'model-selected-model-at-the-other-host')).toBeVisible()
  } finally {
    await endpoint.close()
  }
})

import { expect, test } from '@playwright/test'
import { addModelService, startEndpoint, testId, waitForReply } from './support'

const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Picker',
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

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('the composer switches model and sends the chosen thinking effort', async ({ page }) => {
  const endpoint = await startEndpoint()
  try {
    await page.goto('/')
    await addModelService(page, `${endpoint.origin}/v1`, 'model-a', 'test-key')
    await addModelService(page, `${endpoint.origin}/v1`, 'model-b', 'test-key')
    await testId(page, 'import-character-primary-input').setInputFiles({
      name: 'e2e-picker.json',
      mimeType: 'application/json',
      buffer: Buffer.from(CARD),
    })
    await testId(page, 'greeting-0').click()

    // The picker filters saved services and switches the active one in place.
    await testId(page, 'model-picker').click()
    await expect(testId(page, 'model-picker-panel')).toBeVisible()
    await expect(testId(page, 'model-picker-option')).toHaveCount(2)
    await testId(page, 'model-picker-search').fill('model-b')
    await expect(testId(page, 'model-picker-option')).toHaveCount(1)
    await testId(page, 'model-picker-option').click()
    await expect(testId(page, 'model-picker-panel')).toHaveCount(0)
    await expect(testId(page, 'model-picker')).toContainText('model-b')

    // End moves the range to its maximum, which is the deepest effort.
    await testId(page, 'model-picker').click()
    const slider = testId(page, 'reasoning-slider').getByRole('slider')
    await slider.focus()
    await page.keyboard.press('End')
    await expect(slider).toHaveValue('3')
    await expect(testId(page, 'reasoning-value')).toHaveText('High')

    // The filled range must animate, not just carry a static gradient.
    const animation = await page.evaluate(() => {
      const range = document.querySelector('[data-slot="slider-range"]')
      return range === null ? null : getComputedStyle(range).animationName
    })
    expect(animation).not.toBe('none')

    await page.keyboard.press('Escape')

    await testId(page, 'chat-input').fill('Hello')
    await testId(page, 'send-message').click()
    await waitForReply(page)

    const posts = endpoint.requests.filter((request) => request.method === 'POST')
    expect(posts).toHaveLength(1)
    const body = JSON.parse(posts[0]?.body ?? '') as { model?: string; reasoning_effort?: string }
    expect(body.model).toBe('model-b')
    expect(body.reasoning_effort).toBe('high')
  } finally {
    await endpoint.close()
  }
})
import { expect, test } from '@playwright/test'
import {
  addModelService,
  startEndpoint,
  startEndpointWithModels,
  testId,
  waitForReply,
} from './support'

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

test('the model form searches, multi-selects and matches model capabilities', async ({ page }) => {
  const endpoint = await startEndpointWithModels(['gpt-4o', 'o3-mini', 'hy4-flash', 'custom-vision-x'])
  try {
    await page.goto('/')
    await testId(page, 'open-settings').click()
    await testId(page, 'settings-tab-models').click()
    await testId(page, 'model-add').click()
    await testId(page, 'model-name').fill('catalog')
    await testId(page, 'model-base-url').fill(`${endpoint.origin}/v1`)
    await testId(page, 'model-fetch').click()

    await expect(testId(page, 'model-list')).toHaveCount(1)
    await testId(page, 'model-catalog-search').fill('gpt')
    await expect(testId(page, 'model-choice')).toHaveCount(1)
    await testId(page, 'model-choice').click()
    await expect(testId(page, 'model-selected-gpt-4o')).toBeVisible()
    await expect(
      testId(page, 'model-image-gpt-4o').getByRole('switch')
    ).toHaveAttribute('aria-checked', 'true')
    await expect(
      testId(page, 'model-reasoning-gpt-4o').getByRole('switch')
    ).toHaveAttribute('aria-checked', 'false')

    await testId(page, 'model-catalog-search').fill('o3')
    await testId(page, 'model-choice').click()
    await expect(testId(page, 'model-selected-o3-mini')).toBeVisible()
    await expect(
      testId(page, 'model-reasoning-o3-mini').getByRole('switch')
    ).toHaveAttribute('aria-checked', 'true')

    // hy4-flash exists in models.dev and its upstream only offers off/high effort levels.
    await testId(page, 'model-catalog-search').fill('hy4')
    await testId(page, 'model-choice').click()
    await expect(testId(page, 'model-selected-hy4-flash')).toBeVisible()
    await expect(testId(page, 'model-selected-hy4-flash')).not.toContainText(
      /Not in the model catalog|未匹配到模型目录/
    )
    await expect(
      testId(page, 'model-reasoning-hy4-flash').getByRole('switch')
    ).toHaveAttribute('aria-checked', 'true')
    await testId(page, 'model-effort-hy4-flash').getByRole('button').click()
    const hy4Options = await page.getByRole('option').allTextContents()
    expect(hy4Options).toHaveLength(2)
    await page.getByRole('option').filter({ hasText: /^(High|高)$/ }).click()

    // A model outside the catalog is added by hand and keeps editable capabilities.
    await testId(page, 'model-model').fill('custom-vision-x')
    await testId(page, 'model-add-custom').click()
    await expect(testId(page, 'model-selected-custom-vision-x')).toBeVisible()
    await testId(page, 'model-image-custom-vision-x').getByRole('switch').click()
    await expect(
      testId(page, 'model-image-custom-vision-x').getByRole('switch')
    ).toHaveAttribute('aria-checked', 'true')

    await testId(page, 'model-api-key').fill('test-key')
    await testId(page, 'model-profile-form').locator('button[type="submit"]').click()
    await expect(testId(page, 'model-profile-form')).toHaveCount(0)
    await expect(testId(page, 'model-profile')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.locator('[role="dialog"]')).toHaveCount(0)

    // Saving all three models survives a reload, and the active model comes back with them.
    await page.reload()
    await expect(testId(page, 'import-character-primary')).toBeVisible()
    await testId(page, 'open-settings').click()
    await testId(page, 'settings-tab-models').click()
    await expect(testId(page, 'model-profile')).toContainText(/4 (?:models|个模型)/)
    await expect(testId(page, 'model-profile')).toContainText('gpt-4o')
    await page.keyboard.press('Escape')
    await expect(page.locator('[role="dialog"]')).toHaveCount(0)

    await testId(page, 'import-character-primary-input').setInputFiles({
      name: 'e2e-catalog.json',
      mimeType: 'application/json',
      buffer: Buffer.from(CARD),
    })
    await testId(page, 'greeting-0').click()
    await testId(page, 'model-picker').click()
    await expect(testId(page, 'model-picker-option')).toHaveCount(4)
    await testId(page, 'model-picker-search').fill('o3')
    await expect(testId(page, 'model-picker-option')).toHaveCount(1)
    await expect(testId(page, 'model-picker-option')).toHaveAttribute('data-model-id', 'o3-mini')
    await testId(page, 'model-picker-option').click()
    await expect(testId(page, 'model-picker')).toContainText('o3-mini')
  } finally {
    await endpoint.close()
  }
})

test('an existing single-model profile migrates into the multi-model form', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'soulmojito:providers',
      JSON.stringify([
        {
          id: 'old-profile',
          name: 'Old service',
          baseUrl: 'http://127.0.0.1:8791/v1',
          model: 'legacy-model',
          temperature: 0.8,
          maxTokens: 1024,
          reasoningEffort: 'high',
        },
      ])
    )
    localStorage.setItem('soulmojito:provider-active', 'old-profile')
    localStorage.setItem('soulmojito:provider-key:old-profile', 'legacy-key')
  })
  await page.goto('/')
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-models').click()
  await expect(testId(page, 'model-profile')).toContainText('legacy-model')
  await testId(page, 'model-edit').click()
  await expect(testId(page, 'model-selected-legacy-model')).toBeVisible()
  await expect(
    testId(page, 'model-reasoning-legacy-model').getByRole('switch')
  ).toHaveAttribute('aria-checked', 'true')
  await expect(
    testId(page, 'model-effort-legacy-model').getByRole('button')
  ).toContainText(/High|高/)
})

test('an unmatched saved model can be matched again from the editor', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'soulmojito:providers',
      JSON.stringify([
        {
          id: 'unmatched',
          name: 'Unmatched',
          baseUrl: 'http://127.0.0.1:8791/v1',
          temperature: 0.8,
          maxTokens: 1024,
          models: [
            {
              id: 'hy4-flash',
              name: 'hy4-flash',
              supportsImages: false,
              supportsReasoning: true,
              reasoningOptions: ['off', 'low', 'medium', 'high'],
              reasoningEffort: 'off',
              contextWindow: null,
              maxOutputTokens: null,
              catalogId: null,
            },
          ],
        },
      ])
    )
    localStorage.setItem('soulmojito:provider-active', 'unmatched')
    localStorage.setItem('soulmojito:provider-active-model', 'hy4-flash')
    localStorage.setItem('soulmojito:provider-key:unmatched', 'key')
  })
  await page.goto('/')
  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-models').click()
  await testId(page, 'model-edit').click()
  await expect(testId(page, 'model-selected-hy4-flash')).toContainText(
    /Not in the model catalog|未匹配到模型目录/
  )
  await testId(page, 'model-rematch-hy4-flash').click()
  await expect(testId(page, 'model-selected-hy4-flash')).toContainText(/models\.dev/)
  await expect(testId(page, 'model-selected-hy4-flash')).not.toContainText(
    /Not in the model catalog|未匹配到模型目录/
  )
  await expect(
    testId(page, 'model-reasoning-hy4-flash').getByRole('switch')
  ).toHaveAttribute('aria-checked', 'true')
  await testId(page, 'model-effort-hy4-flash').getByRole('button').click()
  await expect(page.getByRole('option')).toHaveCount(2)
})

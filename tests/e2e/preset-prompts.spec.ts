import { expect, test, type Page } from '@playwright/test'
import { testId } from './support'

const PRESET = {
  prompts: [
    {
      name: 'Main Prompt',
      identifier: 'main',
      role: 'system',
      content: 'Write the next reply.',
      system_prompt: true,
    },
    {
      name: 'Depth note',
      identifier: 'depth-note',
      role: 'system',
      content: 'Keep the scene moving.',
      system_prompt: true,
      injection_position: 1,
      injection_depth: 4,
      forbid_overrides: false,
    },
  ],
  prompt_order: [
    {
      character_id: 100001,
      order: [
        { identifier: 'main', enabled: true },
        { identifier: 'depth-note', enabled: true },
      ],
    },
  ],
  temperature: 0.8,
  top_p: 0.95,
}

const openPreset = async (page: Page): Promise<void> => {
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-presets').click()
  await testId(page, 'preset-item').filter({ hasText: 'e2e-preset' }).getByTestId('preset-open').click()
  await expect(testId(page, 'preset-editor')).toBeVisible()
}

const importPreset = async (page: Page): Promise<void> => {
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-presets').click()
  await testId(page, 'preset-import-input').setInputFiles({
    name: 'e2e-preset.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(PRESET)),
  })
  await expect(testId(page, 'preset-item').filter({ hasText: 'e2e-preset' })).toHaveCount(1)
  await testId(page, 'preset-item').filter({ hasText: 'e2e-preset' }).getByTestId('preset-open').click()
  await expect(testId(page, 'preset-editor')).toBeVisible()
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('the preset editor keeps a prompt role and injection depth after saving and reloading', async ({
  page,
}) => {
  await page.goto('/')
  await importPreset(page)

  // The depth prompt starts at position 1, so both injection fields are editable.
  await expect(testId(page, 'preset-prompt-depth-depth-note')).toBeEnabled()
  await testId(page, 'preset-prompt-role-depth-note').click()
  await testId(page, 'preset-prompt-role-option-user').click()
  await testId(page, 'preset-prompt-depth-depth-note').fill('2')
  await testId(page, 'preset-save').click()
  await expect(testId(page, 'preset-save')).toBeDisabled()

  // Reopen from OPFS: only a persisted body reads back this way.
  await testId(page, 'preset-back').click()
  await page.keyboard.press('Escape')
  await page.reload()
  await openPreset(page)
  await expect(testId(page, 'preset-prompt-role-depth-note')).toHaveAttribute('data-value', 'user')
  await expect(testId(page, 'preset-prompt-depth-depth-note')).toHaveValue('2')
  await expect(testId(page, 'preset-prompt-identifier-depth-note')).toHaveValue('depth-note')
})

test('the preset editor moves, disables, adds, and deletes prompts before saving', async ({ page }) => {
  await page.goto('/')
  await importPreset(page)

  const rows = testId(page, 'preset-prompt')
  await expect(rows).toHaveCount(2)

  // Move within the prompt_order set; the rows follow that order.
  await testId(page, 'preset-prompt-up-depth-note').click()
  await expect(rows.first()).toContainText('Depth note')

  // The per-prompt switch writes the order entry's enabled flag.
  await testId(page, 'preset-prompt-enabled-main').getByRole('switch').click()
  await expect(testId(page, 'preset-prompt-enabled-main').getByRole('switch')).toHaveAttribute(
    'aria-checked',
    'false'
  )

  // A new prompt gets its own identifier and can be moved and deleted.
  await testId(page, 'preset-prompt-add').click()
  await expect(rows).toHaveCount(3)
  await rows.last().locator('input[type="text"]').first().fill('Added prompt')
  await expect(rows.last()).toContainText('Added prompt')
  await rows.last().locator('[data-testid^="preset-prompt-up-"]').click()
  await expect(rows.nth(1)).toContainText('Added prompt')
  await rows.filter({ hasText: 'Added prompt' }).locator('[data-testid^="preset-prompt-delete-"]').click()
  await expect(rows).toHaveCount(2)

  await testId(page, 'preset-save').click()
  await expect(testId(page, 'preset-save')).toBeDisabled()
  await testId(page, 'preset-back').click()
  await page.keyboard.press('Escape')
  await page.reload()
  await openPreset(page)
  await expect(rows.first()).toContainText('Depth note')
  await expect(testId(page, 'preset-prompt-enabled-main').getByRole('switch')).toHaveAttribute(
    'aria-checked',
    'false'
  )
})

const PREVIEW_CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Preview Bard',
    description: 'A card used to render a preset template preview.',
    personality: 'Helpful.',
    scenario: 'A preview room.',
    first_mes: 'Ready to preview.',
    alternate_greetings: [],
    mes_example: '',
    creator: 'e2e',
    tags: ['e2e'],
  },
}

const EJS_PRESET = {
  prompts: [
    {
      name: 'EJS greeting',
      identifier: 'ejs',
      role: 'system',
      content:
        'Hello <%= char %>, this is a preset preview. origin=<%= self.origin %> idb=<% try { indexedDB.open("probe"); %>open<% } catch (error) { %><%= error.name %><% } %> net=<% try { await fetch("http://127.0.0.1:8090/"); %>open<% } catch (error) { %><%= error.name %><% } %>',
      system_prompt: true,
    },
  ],
  prompt_order: [{ character_id: 100001, order: [{ identifier: 'ejs', enabled: true }] }],
  temperature: 0.8,
}

test('the preset editor previews an EJS prompt against the open chat', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'preview-bard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(PREVIEW_CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-presets').click()
  await testId(page, 'preset-import-input').setInputFiles({
    name: 'e2e-ejs-preset.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(EJS_PRESET)),
  })
  await expect(testId(page, 'preset-item').filter({ hasText: 'e2e-ejs-preset' })).toHaveCount(1)
  await testId(page, 'preset-item')
    .filter({ hasText: 'e2e-ejs-preset' })
    .getByTestId('preset-open')
    .click()
  await expect(testId(page, 'preset-editor')).toBeVisible()

  // Preview renders through the page sandbox: the worker's opaque origin cannot
  // reach IndexedDB, `self.origin` is "null", and CSP connect-src 'none' blocks
  // even a same-host fetch that would otherwise reach the dev server.
  await testId(page, 'preset-prompt-preview-ejs').click()
  await expect(testId(page, 'preset-prompt-preview-result-ejs')).toContainText(
    'Hello Preview Bard, this is a preset preview. origin=null idb=SecurityError net=TypeError',
    { timeout: 15_000 }
  )
  // It is a preview only: the preset is still unsaved and the chat is untouched.
  await expect(testId(page, 'preset-save')).toBeDisabled()

  // A failing template shows the runtime's error inline instead of a rendered result.
  await testId(page, 'preset-prompt-content-ejs').fill("<% throw new Error('preview boom') %>")
  await testId(page, 'preset-prompt-preview-ejs').click()
  await expect(testId(page, 'preset-prompt-preview-result-ejs')).toContainText('preview boom', {
    timeout: 15_000,
  })
})
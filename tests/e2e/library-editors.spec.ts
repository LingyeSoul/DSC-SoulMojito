import { expect, test, type Page } from '@playwright/test'
import { testId } from './support'

const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Editor',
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

/** Opens the editor of the one character of the workspace. */
const openCharacterEditor = async (page: Page): Promise<void> => {
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-characters').click()
  await testId(page, 'character-open').click()
  await expect(testId(page, 'character-editor')).toBeVisible()
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('the character editor keeps what was saved, before and after a reload', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-editor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(CARD),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()
  await openCharacterEditor(page)

  await testId(page, 'character-description').fill('Edited before saving.')
  await testId(page, 'character-save').click()
  // The button is disabled while the save runs and again once the editor is clean: wait for the save itself.
  await expect(testId(page, 'character-editor')).toHaveAttribute('data-saving', 'false')
  await expect(testId(page, 'character-save')).toBeDisabled()
  await expect(testId(page, 'character-description')).toHaveValue('Edited before saving.')

  await page.reload()
  await expect(testId(page, 'start-screen')).toBeVisible()
  await openCharacterEditor(page)
  await expect(testId(page, 'character-description')).toHaveValue('Edited before saving.')
})

test('a saved quick reply set is still listed after a reload', async ({ page }) => {
  const openQuickReplies = async (): Promise<void> => {
    await testId(page, 'open-library').click()
    await testId(page, 'library-tab-quickReplies').click()
  }
  await page.goto('/')
  await openQuickReplies()
  await testId(page, 'quick-reply-add').click()
  await testId(page, 'quick-reply-name').fill('Greetings')
  await testId(page, 'quick-reply-commands').fill('/echo hello')
  await testId(page, 'quick-reply-save').click()
  // The copy shows the set before storage has it: wait for the save itself before leaving the page.
  await expect(testId(page, 'quick-replies')).toHaveAttribute('data-saving', 'false')
  await expect(testId(page, 'quick-reply-set')).toHaveCount(1)
  await expect(testId(page, 'quick-reply-name')).toHaveValue('Greetings')

  await page.reload()
  await openQuickReplies()
  await expect(testId(page, 'quick-reply-set')).toHaveCount(1)
  await expect(testId(page, 'quick-reply-name')).toHaveValue('Greetings')
})

test('the library dialog uses the large desktop frame', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'open-library').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // The dialog springs in; measure after its transform has settled.
  await expect.poll(async () => (await dialog.boundingBox())?.width ?? 0).toBeGreaterThan(900)
  await expect.poll(async () => (await dialog.boundingBox())?.height ?? 0).toBeGreaterThan(600)
})

test('world entry selectors do not overlap at a narrow desktop width', async ({ page }) => {
  await page.setViewportSize({ width: 804, height: 600 })
  await page.goto('/')
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-worlds').click()
  await testId(page, 'world-new').click()
  await testId(page, 'world-new-name').fill('Narrow Harbor')
  await testId(page, 'world-create-confirm').click()
  await testId(page, 'world-editor').waitFor()
  await testId(page, 'world-entry-add').click()

  const position = page.getByRole('radiogroup', { name: 'Position' })
  const role = page.getByRole('radiogroup', { name: 'Role' })
  await expect(position).toBeVisible()
  await expect(role).toBeVisible()
  const [positionBox, roleBox] = await Promise.all([position.boundingBox(), role.boundingBox()])
  expect(positionBox).not.toBeNull()
  expect(roleBox).not.toBeNull()
  if (positionBox === null || roleBox === null) {
    return
  }
  const overlaps =
    positionBox.x < roleBox.x + roleBox.width &&
    roleBox.x < positionBox.x + positionBox.width &&
    positionBox.y < roleBox.y + roleBox.height &&
    roleBox.y < positionBox.y + positionBox.height
  expect(overlaps).toBe(false)

  const optionWidths = await position
    .getByRole('radio')
    .evaluateAll((options) => options.map((option) => Math.round(option.getBoundingClientRect().width)))
  expect(new Set(optionWidths).size).toBe(1)
})

test('a regex import waits for unsaved edits', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-regex').click()
  await expect(testId(page, 'regex-import')).toBeEnabled()

  // An import replaces the stored table, so it must not land under edits that are not saved yet.
  await testId(page, 'regex-add').click()
  await expect(testId(page, 'regex-import')).toBeDisabled()
  await testId(page, 'regex-name').fill('Strip a word')
  await testId(page, 'regex-find').fill('\\bspoiler\\b')
  await testId(page, 'regex-save').click()
  await expect(testId(page, 'regex-import')).toBeEnabled()
  await expect(testId(page, 'regex-name')).toHaveValue('Strip a word')
})

import { expect, test } from '@playwright/test'
import { addModelService, testId } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Data Bank',
    description: 'A character used to open a chat that attaches data bank files.',
    personality: '',
    scenario: '',
    first_mes: 'The archive is open.',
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
}

/** A sentence no other stored text contains; the search assertions pin on it. */
const SENTENCE = 'The lighthouse ledger records a copper key.'
const FILE_NAME = 'lighthouse.md'
const FILE_BODY = `# Lighthouse\n\n${SENTENCE}\n\nThe keeper logs every ship that passes the reef.\n`

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('data bank files import, search in the library and stay attached to one chat', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-data-bank.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  // Import one small markdown file from the library's data bank section.
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-dataBank').click()
  await expect(testId(page, 'data-bank')).toBeVisible()
  await expect(testId(page, 'data-bank-limit')).toContainText('2 MiB')
  // A file type the bank cannot store is refused before its bytes are read.
  await testId(page, 'data-bank-import-input').setInputFiles({
    name: 'notes.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  })
  await expect(page.locator('[data-testid="toast"][data-type="error"]')).toContainText('is not a .txt')
  await testId(page, 'data-bank-import-input').setInputFiles({
    name: FILE_NAME,
    mimeType: 'text/markdown',
    buffer: Buffer.from(FILE_BODY),
  })
  const storedRow = testId(page, 'data-bank-file').filter({ hasText: FILE_NAME })
  await expect(storedRow).toBeVisible()
  await expect(storedRow).toContainText('chunks: 1')

  // Lexical search names the file, the chunk, the score and the matching passage.
  await testId(page, 'data-bank-search').fill('copper key')
  const libraryHit = testId(page, 'data-bank-hit').filter({ hasText: SENTENCE })
  await expect(libraryHit).toHaveCount(1)
  await expect(libraryHit).toContainText(FILE_NAME)
  await expect(libraryHit).toContainText('chunk 1')
  await expect(libraryHit).toContainText('score 1.000')

  await page.keyboard.press('Escape')
  await expect(testId(page, 'data-bank')).toHaveCount(0)

  // Attach the stored file in the chat's side panel and save the full id list.
  await testId(page, 'chat-menu').click()
  await testId(page, 'chat-menu-panel').click()
  await testId(page, 'panel-tab-dataBank').click()
  await expect(testId(page, 'panel-data-bank')).toBeVisible()
  await expect(testId(page, 'data-bank-attach-hint')).toContainText('never as instructions')
  await expect(testId(page, 'data-bank-attach-none')).toBeVisible()
  const attachRow = testId(page, 'data-bank-attach-row').filter({ hasText: FILE_NAME })
  const checkbox = attachRow.getByTestId('data-bank-attach-checkbox')
  await expect(checkbox).not.toBeChecked()
  await checkbox.check()
  await expect(checkbox).toBeChecked()
  await testId(page, 'data-bank-attach-save').click()
  // The save is done when the draft has nothing left to write.
  await expect(testId(page, 'data-bank-attach-save')).toBeDisabled()
  await expect(checkbox).toBeChecked()
  await expect(testId(page, 'data-bank-attach-none')).toHaveCount(0)
  await expect(testId(page, 'data-bank-attach-count')).toContainText('1 attached')

  // A chat-scope search reads only the saved attachments.
  await testId(page, 'data-bank-attach-search').fill(SENTENCE)
  const panelHit = testId(page, 'data-bank-attach-hit').filter({ hasText: SENTENCE })
  await expect(panelHit).toHaveCount(1)
  await expect(panelHit).toContainText(FILE_NAME)

  // Reloading reads the chat back from OPFS; the attachment survives because the chat RPC stored it.
  await page.reload()
  await expect(testId(page, 'chat-input')).toBeVisible({ timeout: 30_000 })
  await expect(testId(page, 'active-character')).toHaveText('E2E Data Bank')
  await testId(page, 'chat-menu').click()
  await testId(page, 'chat-menu-panel').click()
  await testId(page, 'panel-tab-dataBank').click()
  const reloadedRow = testId(page, 'data-bank-attach-row').filter({ hasText: FILE_NAME })
  const reloadedCheckbox = reloadedRow.getByTestId('data-bank-attach-checkbox')
  await expect(reloadedCheckbox).toBeChecked()
  await expect(testId(page, 'data-bank-attach-none')).toHaveCount(0)
  await expect(testId(page, 'data-bank-attach-save')).toBeDisabled()

  // Unticking and saving detaches every file, and the empty state says so.
  await reloadedCheckbox.uncheck()
  await expect(reloadedCheckbox).not.toBeChecked()
  await testId(page, 'data-bank-attach-save').click()
  await expect(testId(page, 'data-bank-attach-save')).toBeDisabled()
  await expect(testId(page, 'data-bank-attach-none')).toBeVisible()
  await expect(reloadedCheckbox).not.toBeChecked()
  await expect(testId(page, 'data-bank-attach-count')).toContainText('0 attached')

  // The chat-scope search now finds nothing: the detach reached the stored chat.
  await testId(page, 'data-bank-attach-search').fill(SENTENCE)
  await expect(testId(page, 'data-bank-attach-hits-empty')).toBeVisible()

  // Deleting from the library asks first, then the row and the bank are empty.
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-dataBank').click()
  const deleteRow = testId(page, 'data-bank-file').filter({ hasText: FILE_NAME })
  await expect(deleteRow).toBeVisible()
  await deleteRow.getByTestId('data-bank-file-delete').click()
  await expect(testId(page, 'confirm-accept')).toBeVisible()
  await testId(page, 'confirm-accept').click()
  await expect(testId(page, 'data-bank-file')).toHaveCount(0)
  await expect(testId(page, 'data-bank')).toContainText('No files are stored yet')

  await expect(pageErrors).toEqual([])
})
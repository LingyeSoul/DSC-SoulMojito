import { expect, test } from '@playwright/test'
import { IMPORT_MAX_BYTES } from '../../packages/web/src/utils/files.js'
import { testId } from './support'

/** A valid character card. Padded past the import limit with spaces, which JSON tolerates, it still imports: only a size check refuses it. */
const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Padded',
    description: '',
    personality: '',
    scenario: '',
    first_mes: 'Hello.',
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

test('a file over the import limit is refused and nothing is imported', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto('/')
  await expect(testId(page, 'import-character-primary-input')).toHaveCount(1)

  // The file is built inside the page: pushing a limit-sized upload through the driver would only slow the run down.
  await page.evaluate(
    ({ json, bytes }: { json: string; bytes: number }) => {
      const input = document.querySelector<HTMLInputElement>('input[data-testid="import-character-primary-input"]')
      if (input === null) {
        throw new Error('The import input is missing')
      }
      const transfer = new DataTransfer()
      transfer.items.add(new File([json + ' '.repeat(bytes - json.length)], 'padded-card.json', { type: 'application/json' }))
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    },
    { json: CARD, bytes: IMPORT_MAX_BYTES + 1 }
  )

  await expect(testId(page, 'toast')).toHaveAttribute('data-type', 'error')
  // The card was valid: had it been read, the workspace would not be empty any more.
  await expect(testId(page, 'import-character-primary')).toHaveCount(1)
  expect(pageErrors).toEqual([])
})

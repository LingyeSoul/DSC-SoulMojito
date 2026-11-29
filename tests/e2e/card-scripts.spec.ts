import { expect, test } from '@playwright/test'
import { testId } from './support'

const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Scripts',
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
    extensions: {
      tavern_helper: {
        scripts: [
          {
            type: 'script',
            id: 'probe',
            name: 'Probe',
            content: 'document.body.innerHTML = \'<div id="jsr-probe">script-ok</div>\'',
          },
        ],
      },
    },
  },
})

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('a card script runs in the scripts dialog and never gets a same-origin frame', async ({ page }) => {
  // The runtime's srcdoc loads helper libraries from a CDN; the probe needs none of
  // them, so the test stays offline-safe instead of waiting on the network.
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-scripts.json',
    mimeType: 'application/json',
    buffer: Buffer.from(CARD),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()

  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-characters').click()
  await testId(page, 'character-scripts').click()
  await expect(testId(page, 'card-scripts-dialog')).toBeVisible()
  await expect(testId(page, 'script-row-probe')).toBeVisible()

  await testId(page, 'script-run-probe').click()
  const frame = testId(page, 'script-frame')
  await expect(frame).toBeVisible()
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-modals allow-forms')
  await expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')

  const sandbox = await frame.getAttribute('sandbox')
  expect(sandbox).not.toContain('allow-same-origin')
  await expect(page.frameLocator('[data-testid="script-frame"]').locator('#jsr-probe')).toHaveText(
    'script-ok'
  )

  await testId(page, 'script-stop').click()
  await expect(frame).toHaveCount(0)

  // Closing the dialog also drops the frame and whatever it was running.
  await testId(page, 'script-run-probe').click()
  await expect(frame).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(testId(page, 'card-scripts-dialog')).toHaveCount(0)
  await expect(frame).toHaveCount(0)
})
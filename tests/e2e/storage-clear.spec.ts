import { expect, test } from '@playwright/test'
import { testId } from './support'

const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Storage Clear',
    description: 'A card whose frontend writes localStorage and IndexedDB.',
    personality: '',
    scenario: '',
    first_mes: [
      '<!doctype html>',
      '<html>',
      '<body>',
      '<div id="storage-probe">pending</div>',
      '<script>',
      "localStorage.setItem('clear-probe', 'kept')",
      "var open = indexedDB.open('clear-db', 1)",
      "open.onupgradeneeded = function () { open.result.createObjectStore('rows') }",
      'open.onerror = function () {',
      "  document.getElementById('storage-probe').textContent = 'open-failed'",
      '}',
      'open.onsuccess = function () {',
      '  var db = open.result',
      "  var write = db.transaction('rows', 'readwrite')",
      '  write.oncomplete = function () {',
      "    document.getElementById('storage-probe').textContent = 'written'",
      '  }',
      "  write.objectStore('rows').put({ value: 'kept' }, 'row-1')",
      '}',
      '</script>',
      '</body>',
      '</html>',
    ].join('\n'),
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

test('settings can clear frontend IndexedDB and localStorage', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-storage-clear.json',
    mimeType: 'application/json',
    buffer: Buffer.from(CARD),
  })
  await expect(testId(page, 'greeting-0')).toBeVisible()
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  const frame = testId(page, 'message-0').getByTestId('frontend-frame')
  await expect(frame).toBeVisible({ timeout: 30_000 })
  const inner = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(inner.locator('#storage-probe')).toHaveText('written')

  await expect
    .poll(async () =>
      page.evaluate(() =>
        Object.keys(localStorage).some((key) => key.startsWith('soulmojito:frontend-storage:'))
      )
    )
    .toBe(true)

  await testId(page, 'open-settings').click()
  await testId(page, 'settings-tab-storage').click()
  await expect(testId(page, 'storage-persist')).toBeVisible()
  await testId(page, 'storage-frontend-clear').click()
  await testId(page, 'confirm-accept').click()

  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const { promise, resolve } = Promise.withResolvers<number>()
        const open = indexedDB.open('soulmojito:frontend-idb')
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('records')) {
            resolve(0)
            return
          }
          const request = db.transaction('records', 'readonly').objectStore('records').count()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => resolve(-1)
        }
        open.onerror = () => resolve(-1)
        return promise
      })
    )
    .toBe(0)

  await expect
    .poll(async () =>
      page.evaluate(() =>
        Object.keys(localStorage).filter((key) =>
          key.startsWith('soulmojito:frontend-storage:')
        )
      )
    )
    .toEqual([])
})

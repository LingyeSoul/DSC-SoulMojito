import { expect, test } from '@playwright/test'
import { testId } from './support'

const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E IDB Persist',
    description: 'A card whose frontend keeps a virtual IndexedDB row.',
    personality: '',
    scenario: '',
    first_mes: [
      '<!doctype html>',
      '<html>',
      '<body>',
      '<div id="idb-probe">pending</div>',
      '<script>',
      "var open = indexedDB.open('persist-db', 1)",
      "open.onupgradeneeded = function () { open.result.createObjectStore('rows') }",
      'open.onerror = function () {',
      "  document.getElementById('idb-probe').textContent = 'open-failed'",
      '}',
      'open.onsuccess = function () {',
      '  var db = open.result',
      "  var read = db.transaction('rows', 'readonly').objectStore('rows').get('row-1')",
      '  read.onerror = function () {',
      "    document.getElementById('idb-probe').textContent = 'read-failed'",
      '  }',
      '  read.onsuccess = function () {',
      '    if (read.result) {',
      "      document.getElementById('idb-probe').textContent = 'persisted:' + read.result.value",
      '    } else {',
      "      var write = db.transaction('rows', 'readwrite')",
      '      write.oncomplete = function () {',
      "        document.getElementById('idb-probe').textContent = 'written'",
      '      }',
      "      write.objectStore('rows').put({ value: 'kept' }, 'row-1')",
      '    }',
      '  }',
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

const BINARY_CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E IDB Binary',
    description: 'A card whose frontend keeps a virtual IndexedDB binary row.',
    personality: '',
    scenario: '',
    first_mes: [
      '<!doctype html>',
      '<html>',
      '<body>',
      '<div id="idb-probe">pending</div>',
      '<script>',
      "var open = indexedDB.open('rii-asset-pack-v2', 1)",
      "open.onupgradeneeded = function () { open.result.createObjectStore('encrypted-packs', { keyPath: 'key' }) }",
      'open.onerror = function () {',
      "  document.getElementById('idb-probe').textContent = 'open-failed'",
      '}',
      'open.onsuccess = function () {',
      '  var db = open.result',
      "  var read = db.transaction('packs', 'readonly').objectStore('encrypted-packs').get('pack-key')",
      '  read.onerror = function () {',
      "    document.getElementById('idb-probe').textContent = 'read-failed'",
      '  }',
      '  read.onsuccess = function () {',
      '    if (read.result) {',
      "      var stored = new Uint8Array(read.result.bytes)",
      "      document.getElementById('idb-probe').textContent = 'persisted:' + String.fromCharCode(stored[0], stored[1], stored[2], stored[3]) + ':' + stored.length + ':' + read.result.sha256 + ':' + (read.result.expiresAt > Date.now())",
      '    } else {',
      "      var storedBytes = new Uint8Array(2 * 1024 * 1024)",
      '      storedBytes[0] = 80; storedBytes[1] = 65; storedBytes[2] = 67; storedBytes[3] = 75',
      '      var bytes = storedBytes.buffer',
      "      var write = db.transaction('packs', 'readwrite')",
      '      write.oncomplete = function () {',
      "        document.getElementById('idb-probe').textContent = 'written'",
      '      }',
      "      write.objectStore('encrypted-packs').put({ key: 'pack-key', bytes: bytes, sha256: 'test', expiresAt: Date.now() + 600000 })",
      '    }',
      '  }',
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

test('virtual IndexedDB rows survive a page reload', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-idb-persist.json',
    mimeType: 'application/json',
    buffer: Buffer.from(CARD),
  })
  await expect(testId(page, 'greeting-0')).toBeVisible()
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  const frame = testId(page, 'message-0').getByTestId('frontend-frame')
  await expect(frame).toBeVisible({ timeout: 30_000 })
  const inner = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(inner.locator('#idb-probe')).toHaveText('written')


  await page.reload()
  await expect(testId(page, 'chat-input')).toBeVisible({ timeout: 30_000 })
  await expect(testId(page, 'message-0').getByTestId('frontend-frame')).toBeVisible({
    timeout: 30_000,
  })
  const reloaded = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(reloaded.locator('#idb-probe')).toHaveText('persisted:kept')
})

test('virtual IndexedDB binary rows keyed by keyPath survive a page reload', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-idb-binary.json',
    mimeType: 'application/json',
    buffer: Buffer.from(BINARY_CARD),
  })
  await expect(testId(page, 'greeting-0')).toBeVisible()
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  const frame = testId(page, 'message-0').getByTestId('frontend-frame')
  await expect(frame).toBeVisible({ timeout: 30_000 })
  const inner = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(inner.locator('#idb-probe')).toHaveText('written')

  const records = await page.evaluate(async () => {
    const { promise, resolve } = Promise.withResolvers<readonly Record<string, unknown>[]>()
    const open = indexedDB.open('soulmojito:frontend-idb')
    open.onsuccess = () => {
      const db = open.result
      if (!db.objectStoreNames.contains('records')) {
        resolve([])
        return
      }
      const request = db.transaction('records', 'readonly').objectStore('records').getAll()
      request.onsuccess = () => {
        const rows = Array.from(request.result, (row: Record<string, unknown>) => ({
          ...row,
          bytes: row['bytes'] instanceof ArrayBuffer ? row['bytes'].byteLength : -1,
        }))
        resolve(rows)
      }
      request.onerror = () => resolve([])
    }
    open.onerror = () => resolve([])
    return promise
  })
  const shared = records.find((record) => record['database'] === 'rii-asset-pack-v2')
  expect(shared?.['character']).toBe('*shared*')
  expect(shared?.['storage']).toBe('opfs')
  expect(shared?.['bytes']).toBe(0)
  expect(typeof shared?.['path']).toBe('string')

  await page.reload()
  await expect(testId(page, 'chat-input')).toBeVisible({ timeout: 30_000 })
  await expect(testId(page, 'message-0').getByTestId('frontend-frame')).toBeVisible({
    timeout: 30_000,
  })
  const reloaded = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(reloaded.locator('#idb-probe')).toHaveText('persisted:PACK:2097152:test:true')
})

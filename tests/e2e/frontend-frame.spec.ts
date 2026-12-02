import { expect, test } from '@playwright/test'
import { addModelService, messageBodies, testId, waitForReply } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Bard',
    description: 'A test character for the frontend frame.',
    personality: 'Cheerful',
    scenario: 'A candle-lit tavern.',
    first_mes: 'Welcome to the tavern!',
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

/** The reply the repo's OpenAI-compatible mock streams for every completion. */
const MOCK_REPLY = 'OpenAI 兼容链路 验证通过'

/**
 * A complete document whose body is exactly 600px tall, so the frame's own
 * height reporter settles on a known value. It also tries to touch the host
 * DOM, which the sandbox must refuse, and posts a forged height the host must
 * not confuse with its own reporter's message.
 */
const HTML_DOC = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Beauty probe</title></head>
<body style="margin:0">
<div style="height:600px;padding:24px;box-sizing:border-box">
<h1 id="beauty-probe">Beautified frontend</h1>
<p id="beauty-body">Rendered inside a sandboxed frame.</p>
</div>
<script>
  try { parent.document.body.setAttribute('data-frontend-pwned', '1') } catch (error) {}
</script>
</body>
</html>`

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('a settled HTML reply renders in a sandboxed frame and markdown stays plain', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  // The runtime loads the pinned JSR libraries from jsdelivr. The probe needs
  // none of them, so the test stays offline-safe instead of waiting on a CDN.
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )

  await page.goto('/')

  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-bard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  // The streamed mock reply is ordinary Markdown, so no frame exists yet.
  await testId(page, 'chat-input').fill('Render something pretty')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(messageBodies(page)).toHaveText(['Welcome to the tavern!', 'Render something pretty', MOCK_REPLY])
  await expect(testId(page, 'frontend-frame')).toHaveCount(0)

  // Editing the settled reply to a complete HTML document frames it.
  const assistant = testId(page, 'message-2')
  await assistant.hover()
  await assistant.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
  await testId(page, 'edit-message-input').fill(HTML_DOC)
  await testId(page, 'save-message-edit').click()

  const frame = assistant.getByTestId('frontend-frame')
  await expect(frame).toBeVisible({ timeout: 30_000 })
  // No same-origin: the document cannot reach host storage or the host DOM.
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-modals allow-forms')
  await expect(frame).not.toHaveAttribute('sandbox', /allow-same-origin/)

  // The document's own content renders inside the frame, not in the host.
  const inner = assistant.frameLocator('[data-testid="frontend-frame"]')
  await expect(inner.locator('#beauty-probe')).toHaveText('Beautified frontend')
  await expect(page.locator('#beauty-probe')).toHaveCount(0)
  await expect(page.locator('[data-frontend-pwned]')).toHaveCount(0)

  // Auto height comes from the frame's reporter: the 600px body settles there.
  await expect(frame).toHaveCSS('height', '600px')

  // A height message from the host window is not the frame's reporter.
  await page.evaluate(() => {
    window.postMessage({ type: 'soulmofrontend:height', height: 1200 }, '*')
  })
  await page.waitForTimeout(150)
  await expect(frame).toHaveCSS('height', '600px')

  // A pointer drag overrides the reported height; double-click restores auto.
  const resize = assistant.getByTestId('frontend-resize')
  await resize.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await resize.hover()
  const beforeResize = (await frame.boundingBox())?.height ?? 0
  const handleBox = await resize.boundingBox()
  expect(handleBox).not.toBeNull()
  if (handleBox !== null) {
    await page.mouse.move(
      handleBox.x + handleBox.width / 2,
      handleBox.y + handleBox.height / 2
    )
    await page.mouse.down()
    await page.mouse.move(
      handleBox.x + handleBox.width / 2,
      handleBox.y + handleBox.height / 2 - 120,
      { steps: 5 }
    )
    await page.mouse.up()
  }
  const afterResize = (await frame.boundingBox())?.height ?? 0
  expect(afterResize).toBeLessThan(beforeResize - 60)
  await resize.dblclick()
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(afterResize)

  // Fullscreen uses the container, so the sandboxed document keeps its origin.
  const fullscreen = assistant.getByTestId('frontend-fullscreen')
  await fullscreen.click()
  await expect
    .poll(async () => page.evaluate(() => document.fullscreenElement !== null))
    .toBe(true)
  await expect(fullscreen).toHaveAttribute('aria-pressed', 'true')
  await expect(fullscreen).toBeHidden()
  // Headless Chromium does not route Escape to the fullscreen controller;
  // the floating exit control is the reliable path in automation.
  const fullscreenExit = assistant.getByTestId('frontend-fullscreen-exit')
  await expect(fullscreenExit).toBeVisible()
  await fullscreenExit.click()
  await expect
    .poll(async () => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true)
  await expect(fullscreen).toHaveAttribute('aria-pressed', 'false')

  // The source toggle still exposes the raw HTML without framing it.
  await assistant.getByTestId('frontend-source-toggle').click()
  await expect(assistant.getByTestId('frontend-source')).toContainText('<h1 id="beauty-probe">')
  await expect(assistant.getByTestId('frontend-frame')).toHaveCount(0)
  await assistant.getByTestId('frontend-source-toggle').click()
  await expect(assistant.getByTestId('frontend-frame')).toBeVisible()

  // A fenced document inside prose keeps the prose and frames the HTML.
  await assistant.hover()
  await assistant.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
  await testId(page, 'edit-message-input').fill(
    `Here is the panel:\n\n\`\`\`html\n${HTML_DOC}\n\`\`\`\n\nEnjoy.`
  )
  await testId(page, 'save-message-edit').click()
  await expect(assistant.getByTestId('frontend-frame')).toBeVisible({ timeout: 30_000 })
  await expect(assistant).toContainText('Here is the panel:')
  await expect(assistant).toContainText('Enjoy.')
  await expect(assistant.locator('pre')).toHaveCount(0)
  await expect(
    assistant.frameLocator('[data-testid="frontend-frame"]').locator('#beauty-probe')
  ).toHaveText('Beautified frontend')

  // The same frame is a TavernHelper client: real card state crosses the bridge
  // and the sandboxed localStorage shim works without same-origin access.
  const HELPER_HTML = `<!doctype html>
<html>
<body>
<div id="helper-probe">pending</div>
<div id="storage-probe">pending</div>
<div id="idb-probe">pending</div>
<script>
  try {
    localStorage.setItem('jsr-probe', 'stored-ok')
    document.getElementById('storage-probe').textContent = localStorage.getItem('jsr-probe') || 'missing'
  } catch (error) {
    document.getElementById('storage-probe').textContent = 'failed:' + error.message
  }
  TavernHelper.getCharacter('current').then(function (character) {
    document.getElementById('helper-probe').textContent = 'char:' + character.name
  }, function (error) {
    document.getElementById('helper-probe').textContent = 'failed:' + error.message
  })
</script>
<script>
  var idbOpen = indexedDB.open('probe-db', 1)
  idbOpen.onupgradeneeded = function () {
    idbOpen.result.createObjectStore('rows')
  }
  idbOpen.onerror = function () {
    document.getElementById('idb-probe').textContent = 'open-failed'
  }
  idbOpen.onsuccess = function () {
    var db = idbOpen.result
    var write = db.transaction('rows', 'readwrite')
    write.oncomplete = function () {
      var read = db.transaction('rows', 'readonly').objectStore('rows').get('row-1')
      read.onsuccess = function () {
        document.getElementById('idb-probe').textContent =
          read.result && read.result.hello ? read.result.hello : 'missing'
      }
      read.onerror = function () {
        document.getElementById('idb-probe').textContent = 'read-failed'
      }
    }
    write.objectStore('rows').put({ hello: 'idb-ok' }, 'row-1')
  }
</script>
</body>
</html>`
  await assistant.hover()
  await assistant.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
  await testId(page, 'edit-message-input').fill(HELPER_HTML)
  await testId(page, 'save-message-edit').click()
  await expect(assistant.getByTestId('frontend-frame')).toBeVisible({ timeout: 30_000 })
  const helperFrame = assistant.frameLocator('[data-testid="frontend-frame"]')
  await expect(helperFrame.locator('#helper-probe')).toHaveText('char:E2E Bard')
  await expect(helperFrame.locator('#storage-probe')).toHaveText('stored-ok')
  await expect(helperFrame.locator('#idb-probe')).toHaveText('idb-ok')

  // A later ordinary reply keeps the Markdown renderer.
  await testId(page, 'chat-input').fill('And a plain reply')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(testId(page, 'message-4')).toContainText(MOCK_REPLY)
  await expect(testId(page, 'message-4').getByTestId('frontend-frame')).toHaveCount(0)

  await expect(pageErrors).toEqual([])
})

/**
 * The first frontend is a persistent UI: it stays mounted, sees the newest
 * floor, and advances through later replies instead of being reloaded.
 */
const FLOOR_CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Floor Scope',
    description: 'A card whose greeting and replies are frontends.',
    personality: '',
    scenario: '',
    first_mes: '',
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

const floorDocument = (marker: string): string =>
  `<!doctype html><html><body><div id="floor-probe" data-floor="${marker}">pending</div><script type="module">
  const render = () => {
    const messages = getChatMessages(-1)
    document.getElementById('floor-probe').textContent = messages[0] ? messages[0].message : 'none'
  }
  eventOn('message_received', render)
  eventOn('character_message_rendered', render)
  eventOn('message_edited', render)
  render()
</script></body></html>`

test('the first frontend stays mounted and advances to the newest floor', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()
  const card = structuredClone(FLOOR_CARD)
  card.data.first_mes = floorDocument('FLOOR-FIRST')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-floor-scope.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(card)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  const first = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(first.locator('#floor-probe')).toContainText('FLOOR-FIRST', { timeout: 30_000 })

  await testId(page, 'chat-input').fill('second floor')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  // Generation itself reaches the persistent host before any edit.
  await expect(first.locator('#floor-probe')).toContainText(MOCK_REPLY, { timeout: 30_000 })
  const assistant = testId(page, 'message-2')
  await assistant.hover()
  await assistant.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
  await testId(page, 'edit-message-input').fill(floorDocument('FLOOR-SECOND'))
  await testId(page, 'save-message-edit').click()

  const second = assistant.frameLocator('[data-testid="frontend-frame"]')
  await expect(second.locator('#floor-probe')).toContainText('FLOOR-SECOND', { timeout: 30_000 })
  // The greeting floor is the persistent host; it must receive the new floor
  // and advance instead of staying on its own text or reloading.
  await expect(first.locator('#floor-probe')).toContainText('FLOOR-SECOND', { timeout: 30_000 })
})

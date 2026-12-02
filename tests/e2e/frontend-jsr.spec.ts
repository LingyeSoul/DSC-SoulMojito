import { expect, test } from '@playwright/test'
import { openManagementSection, addModelService, testId, waitForReply } from './support'

const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E JSR Frontend',
    description: 'A card whose frontend hosts a TavernHelper script.',
    personality: '',
    scenario: '',
    first_mes: [
      '<!doctype html>',
      '<html>',
      '<body>',
      '<div id="auto-probe">pending</div>',
      '<div id="scope-probe">pending</div>',
      '<div id="button-probe">pending</div>',
      '<div id="event-probe">pending</div>',
      '<div id="stream-probe">pending</div>',
      '<div id="generate-probe">pending</div>',
      '</body>',
      '</html>',
    ].join(''),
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
            id: 'auto-probe',
            name: 'Auto probe',
            info: '',
            content: [
              "document.getElementById('auto-probe').textContent = 'auto-ok'",
              "document.getElementById('scope-probe').textContent = getScriptId()",
              "replaceScriptButtons([{ name: 'Probe Button', visible: true }])",
              "eventOn(getButtonEvent('Probe Button'), function () {",
              "  document.getElementById('button-probe').textContent = 'clicked'",
              '})',
              "eventOn('message_received', function (id) {",
              "  document.getElementById('event-probe').textContent = 'message:' + id",
              '})',
              "var streamedText = ''",
              "eventOn('js_stream_token_received_incrementally', function (token) {",
              '  streamedText += token',
              "  document.getElementById('stream-probe').textContent = 'delta:' + streamedText",
              '})',
              "eventOn('js_stream_token_received_fully', function (text) {",
              "  document.getElementById('stream-probe').textContent = 'full:' + text",
              '})',
              'TavernHelper.generate({',
              "  custom_api: { apiurl: 'http://127.0.0.1:8791/v1', model: 'test-model', key: 'test-key' },",
              "  user_input: 'stream probe',",
              '  should_stream: true,',
              "  generation_id: 'probe-generation',",
              '}).then(function (text) {',
              "  document.getElementById('generate-probe').textContent = 'done:' + text",
              '}, function (error) {',
              "  document.getElementById('generate-probe').textContent = 'failed:' + error.message",
              '})',
            ].join('\n'),
          },
        ],
      },
    },
  },
})

const INLINE_SCRIPT_CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Inline Card Script',
    description: '',
    personality: '',
    scenario: '',
    first_mes:
      '<body><div id="inline-probe">pending</div>' +
      '<script>$("#inline-probe").text("jquery-ready")</script></body>',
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

test('an inline card script runs after the deferred helper libraries', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => {
    if (route.request().url().includes('/jquery@')) {
      return route.fulfill({
        contentType: 'application/javascript',
        body:
          'window.$ = window.jQuery = function (selector) {' +
          ' var element = document.querySelector(selector);' +
          ' return { text: function (value) { element.textContent = value } };' +
          '}',
      })
    }
    return route.fulfill({ contentType: 'application/javascript', body: '' })
  })
  await page.route('https://cdnjs.cloudflare.com/**', (route) =>
    route.fulfill({ contentType: 'text/css', body: '' })
  )
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-inline-card-script.json',
    mimeType: 'application/json',
    buffer: Buffer.from(INLINE_SCRIPT_CARD),
  })
  await expect(testId(page, 'greeting-0')).toBeVisible()
  await testId(page, 'greeting-0').click()

  const frame = testId(page, 'message-0').getByTestId('frontend-frame')
  await expect(frame).toBeVisible({ timeout: 30_000 })
  const inner = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(inner.locator('#inline-probe')).toHaveText('jquery-ready')
})

test('enabled card scripts auto-run inside the message frontend', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )
  await page.route('https://cdnjs.cloudflare.com/**', (route) =>
    route.fulfill({ contentType: 'text/css', body: '' })
  )
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-jsr-frontend.json',
    mimeType: 'application/json',
    buffer: Buffer.from(CARD),
  })
  await expect(testId(page, 'greeting-0')).toBeVisible()
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  const frame = testId(page, 'message-0').getByTestId('frontend-frame')
  await expect(frame).toBeVisible({ timeout: 30_000 })
  const inner = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(inner.locator('#auto-probe')).toHaveText('auto-ok')
  await expect(inner.locator('#scope-probe')).toHaveText('auto-probe')
  // A message frontend is a read-only snapshot capability: generate is a
  // write/spend op and is refused until the script is run from the Scripts dialog.
  await expect(inner.locator('#generate-probe')).toContainText('failed:', {
    timeout: 30_000,
  })
  await expect(inner.locator('#generate-probe')).toContainText(
    'not available to a message frontend'
  )
  await expect(inner.locator('#stream-probe')).toHaveText('pending')

  // The script's button is broadcast to the host bar; clicking it dispatches the
  // prelude event the script is listening for.
  const button = testId(page, 'message-0').getByTestId('frontend-buttons').getByRole('button', {
    name: 'Probe Button',
  })
  await expect(button).toBeVisible()
  await button.click()
  await expect(inner.locator('#button-probe')).toHaveText('clicked')

  // A new reply updates the host snapshot; the bridge diffs it and the script
  // receives message_received with the stored floor id.
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await testId(page, 'chat-input').fill('Hello from the user')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(inner.locator('#event-probe')).toHaveText('message:2')

  // The message-frontend write trust switch is off by default; enabling it
  // lets the card UI call generate through the full helper surface.
  await openManagementSection(page, 'settingsDefaults')
  const messageWritesSwitch = testId(page, 'setting-message-frontend-writes').getByRole('switch')
  await expect(messageWritesSwitch).toHaveAttribute('aria-checked', 'false')
  await messageWritesSwitch.click()
  await expect(messageWritesSwitch).toHaveAttribute('aria-checked', 'true')

  // The setting gates auto-run: off rebuilds the frontend without scripts, on
  // injects them again.
  const autoRunSwitch = testId(page, 'setting-card-scripts-auto-run').getByRole('switch')
  await expect(autoRunSwitch).toHaveAttribute('aria-checked', 'true')
  await autoRunSwitch.click()
  await expect(autoRunSwitch).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  await expect(inner.locator('#auto-probe')).toHaveText('pending', { timeout: 30_000 })

  await openManagementSection(page, 'settingsDefaults')
  await testId(page, 'setting-card-scripts-auto-run').getByRole('switch').click()
  await expect(
    testId(page, 'setting-card-scripts-auto-run').getByRole('switch')
  ).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(inner.locator('#auto-probe')).toHaveText('auto-ok', { timeout: 30_000 })
  await expect(inner.locator('#generate-probe')).toContainText('done:', { timeout: 30_000 })
})

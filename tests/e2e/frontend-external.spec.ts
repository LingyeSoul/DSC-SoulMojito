import { expect, test } from '@playwright/test'
import { openManagementSection, addModelService, testId, waitForReply } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E External',
    description: 'A test character for frontend external resources.',
    personality: 'Curious',
    scenario: 'A web page.',
    first_mes: 'Welcome!',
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

const HTML_DOC = `<!doctype html>
<html>
<head>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;600&display=swap">
</head>
<body>
<div id="external-probe">pending</div>
<script src="https://example.com/probe.js"></script>
</body>
</html>`

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('external resources stay blocked until the setting opens HTTPS sources', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ contentType: 'text/css', body: '' })
  )
  await page.route('https://example.com/**', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: "document.getElementById('external-probe').textContent = 'allowed'",
    })
  )
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )

  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-external.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()
  await testId(page, 'chat-input').fill('Render the page')
  await testId(page, 'send-message').click()
  await waitForReply(page)

  const assistant = testId(page, 'message-2')
  await assistant.hover()
  await assistant.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
  await testId(page, 'edit-message-input').fill(HTML_DOC)
  await testId(page, 'save-message-edit').click()

  const frame = assistant.getByTestId('frontend-frame')
  await expect(frame).toBeVisible({ timeout: 30_000 })
  const inner = assistant.frameLocator('[data-testid="frontend-frame"]')
  const blockedNotice = assistant.getByTestId('frontend-csp-blocked')
  await expect(blockedNotice).toContainText('example.com')

  // Google Fonts is part of the fixed stylesheet allowlist.
  await expect
    .poll(async () =>
      inner.locator('link').evaluate((node) => (node as HTMLLinkElement).sheet !== null)
    )
    .toBe(true)

  // The unknown script stays blocked by the default policy.
  await expect(inner.locator('#external-probe')).toHaveText('pending')
  const defaultDoc = await frame.getAttribute('srcdoc')
  expect(defaultDoc).toContain('https://fonts.googleapis.com')
  expect(defaultDoc).not.toContain("script-src 'unsafe-inline' 'unsafe-eval' https:;")

  // Opening the setting rebuilds the document with HTTPS sources.
  await openManagementSection(page, 'settingsDefaults')
  const externalSwitch = testId(page, 'setting-frontend-external-resources').getByRole('switch')
  await expect(externalSwitch).toHaveAttribute('aria-checked', 'false')
  await externalSwitch.click()
  await expect(externalSwitch).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')

  await expect(frame).toBeVisible({ timeout: 30_000 })
  await expect(inner.locator('#external-probe')).toHaveText('allowed', { timeout: 30_000 })
  await expect(blockedNotice).toHaveCount(0)
  const openDoc = await frame.getAttribute('srcdoc')
  expect(openDoc).toContain("script-src 'unsafe-inline' 'unsafe-eval' https:;")
})

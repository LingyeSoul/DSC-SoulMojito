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

  // The source toggle still exposes the raw HTML without framing it.
  await assistant.getByTestId('frontend-source-toggle').click()
  await expect(assistant.getByTestId('frontend-source')).toContainText('<h1 id="beauty-probe">')
  await expect(assistant.getByTestId('frontend-frame')).toHaveCount(0)
  await assistant.getByTestId('frontend-source-toggle').click()
  await expect(assistant.getByTestId('frontend-frame')).toBeVisible()

  // A later ordinary reply keeps the Markdown renderer.
  await testId(page, 'chat-input').fill('And a plain reply')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  await expect(testId(page, 'message-4')).toContainText(MOCK_REPLY)
  await expect(testId(page, 'message-4').getByTestId('frontend-frame')).toHaveCount(0)

  await expect(pageErrors).toEqual([])
})
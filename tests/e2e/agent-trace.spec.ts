import { Buffer } from 'node:buffer'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { expect, test, type Page } from '@playwright/test'
import { addModelService, messageBodies, testId, waitForReply } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Trace Bard',
    description: 'A test character for the agent trace.',
    personality: '',
    scenario: '',
    first_mes: 'The trace bard waits.',
    alternate_greetings: [],
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    tags: [],
    creator: 'e2e',
    character_version: '1',
    extensions: {},
  },
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

const chunk = (delta: Record<string, unknown>, finish: string | null): string =>
  `data: ${JSON.stringify({
    id: 'chatcmpl-trace',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'trace-model',
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`

/** An OpenAI-compatible endpoint that thinks, calls a real tavern tool, then answers. */
const startTraceEndpoint = (): Promise<{ origin: string; close: () => Promise<void> }> => {
  const { promise, resolve, reject } = Promise.withResolvers<{
    origin: string
    close: () => Promise<void>
  }>()
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    if (request.method === 'OPTIONS') {
      const requested = request.headers['access-control-request-headers']
      response.writeHead(204, {
        ...CORS,
        ...(typeof requested === 'string' ? { 'Access-Control-Allow-Headers': requested } : {}),
      })
      response.end()
      return
    }
    if (request.url?.endsWith('/models')) {
      response.writeHead(200, { ...CORS, 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ object: 'list', data: [{ id: 'trace-model', object: 'model' }] }))
      return
    }
    if (!request.url?.endsWith('/chat/completions')) {
      response.writeHead(404, CORS)
      response.end()
      return
    }
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part))
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(parts).toString('utf8')) as {
        messages?: { role?: string }[]
      }
      const hasToolResult = body.messages?.some((message) => message.role === 'tool') === true
      response.writeHead(200, {
        ...CORS,
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
      })
      if (hasToolResult) {
        response.write(chunk({ role: 'assistant', content: 'The card is read.' }, null))
        response.end(`${chunk({}, 'stop')}data: [DONE]\n\n`)
        return
      }
      response.write(
        chunk({ role: 'assistant', reasoning_content: 'Check the card before answering.' }, null)
      )
      response.write(
        chunk(
          {
            tool_calls: [
              {
                index: 0,
                id: 'call_character',
                type: 'function',
                function: { name: 'tavern_character_get', arguments: '{}' },
              },
            ],
          },
          null
        )
      )
      response.end(`${chunk({}, 'tool_calls')}data: [DONE]\n\n`)
    })
  })
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const address = server.address()
    if (address === null || typeof address === 'string') {
      reject(new Error('the trace endpoint reported no port'))
      return
    }
    resolve({
      origin: `http://127.0.0.1:${String(address.port)}`,
      close: () => {
        const closing = Promise.withResolvers<void>()
        server.close((error) => (error === undefined ? closing.resolve() : closing.reject(error)))
        return closing.promise
      },
    })
  })
  return promise
}

const openPanel = async (page: Page): Promise<void> => {
  await testId(page, 'chat-menu').click()
  await page.getByRole('menuitem', { name: /Open side panel|打开侧面板/ }).click()
  await expect(testId(page, 'side-panel')).toBeVisible()
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('an agent turn shows reasoning and tool calls in the order they happened', async ({ page }) => {
  const endpoint = await startTraceEndpoint()
  try {
    await page.goto('/')
    await addModelService(page, `${endpoint.origin}/v1`, 'trace-model', 'trace-key')
    await testId(page, 'import-character-primary-input').setInputFiles({
      name: 'trace-bard.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(CARD)),
    })
    await testId(page, 'greeting-0').click()
    await expect(testId(page, 'chat-input')).toBeVisible()
    await openPanel(page)
    await testId(page, 'panel-tab-session').click()
    await testId(page, 'session-agent-mode').getByRole('switch').click()
    await expect(testId(page, 'session-agent-mode').getByRole('switch')).toHaveAttribute(
      'aria-checked',
      'true'
    )

    await testId(page, 'chat-input').fill('Read the card first')
    await testId(page, 'send-message').click()
    await waitForReply(page)

    const trace = testId(page, 'agent-trace')
    await expect(trace).toBeVisible()
    const order = await trace
      .locator('[data-testid="reasoning"], [data-testid="tool-call"]')
      .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
    expect(order).toEqual(['reasoning', 'tool-call'])
    await expect(trace.getByTestId('reasoning')).toHaveCount(1)
    await expect(trace.getByTestId('tool-call')).toHaveCount(1)
    await expect(trace.getByTestId('tool-call-name')).toHaveText('Read the character card')
    await expect(trace.getByTestId('tool-call-status')).toHaveText(/Done|完成/)
    await expect(testId(page, 'session-agent-tools')).toContainText('1')
    await expect(messageBodies(page).last()).toHaveText('The card is read.')
  } finally {
    await endpoint.close()
  }
})
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { expect, type Locator, type Page } from '@playwright/test'

export const testId = (page: Page, id: string): Locator => page.getByTestId(id)

/** Opens the one management-panel entry and selects one of its sections. */
export const openManagementSection = async (page: Page, section: string): Promise<void> => {
  await testId(page, 'open-management-panel').click()
  await testId(page, `full-panel-tab-${section}`).click()
}

export const readState = async (locator: Locator): Promise<string> => {
  const attribute = await locator.getAttribute('data-status')
  if (attribute !== null) {
    return attribute.trim()
  }
  return (await locator.innerText()).trim()
}

export const expectState = async (
  page: Page,
  id: string,
  expected: string,
  timeout: number
): Promise<void> => {
  await expect.poll(() => readState(testId(page, id)), { timeout }).toBe(expected)
}

export const readTextValue = async (locator: Locator): Promise<string> =>
  locator.evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) {
      return element.value
    }
    if (element instanceof HTMLInputElement) {
      return element.value
    }
    return element.textContent ?? ''
  })

/** The storage spike page's AgentProvider form. */
export const configureOpenAiCompatibleProvider = async (page: Page): Promise<void> => {
  await testId(page, 'provider-kind').selectOption('openai-compatible')
  await testId(page, 'provider-base-url').fill('http://127.0.0.1:8791/v1')
  await testId(page, 'provider-model').fill('test-model')
  await testId(page, 'provider-key').fill('test-key')
  await testId(page, 'save-provider').click()
}

/**
 * Adds an OpenAI-compatible model service through the chat shell's management
 * panel. A freshly created profile becomes the active one.
 */
export const addModelService = async (
  page: Page,
  baseUrl: string,
  model: string,
  apiKey: string
): Promise<void> => {
  await openManagementSection(page, 'settingsModels')
  await testId(page, 'model-add').click()
  await testId(page, 'model-name').fill('e2e')
  await testId(page, 'model-base-url').fill(baseUrl)
  await testId(page, 'model-model').fill(model)
  await testId(page, 'model-api-key').fill(apiKey)
  await testId(page, 'model-profile-form').locator('button[type="submit"]').click()
  await expect(testId(page, 'model-profile').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(testId(page, 'model-profile-form')).toHaveCount(0)
}

/** Message bodies of the open chat's transcript, oldest first. */
export const messageBodies = (page: Page): Locator => page.locator('[data-testid^="message-body-"]')

/** Waits until a reply starts streaming and then until it has landed. */
export const waitForReply = async (page: Page): Promise<void> => {
  await expect(testId(page, 'stop-message')).toHaveCount(1)
  await expect(testId(page, 'stop-message')).toHaveCount(0, { timeout: 60_000 })
}

export const probeRows = (page: Page): Locator =>
  page.locator(
    '[data-testid="probe-result"][data-check], [data-testid="probe-result"] [data-check]'
  )

export const probeRow = (page: Page, check: string): Locator =>
  page.locator(
    `[data-testid="probe-result"][data-check="${check}"], [data-testid="probe-result"] [data-check="${check}"]`
  )

/** A request as the stand-in endpoint saw it. */
export interface SeenRequest {
  readonly method: string
  readonly path: string
  readonly authorization: string
  readonly body: string
}

export interface StandInEndpoint {
  /** The origin to point a service at: another port is another origin. */
  readonly origin: string
  /** Every request so far, preflights included, in order. */
  readonly requests: readonly SeenRequest[]
  readonly close: () => Promise<void>
}

const ENDPOINT_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
} as const

/** A reply streams for this long in total: long enough for a test to act while it is in flight. */
const REPLY_CHUNKS = 60
const REPLY_CHUNK_DELAY_MS = 100

const completionChunk = (delta: Record<string, unknown>, finishReason: string | null): string =>
  `data: ${JSON.stringify({
    id: 'chatcmpl-stand-in',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'model-at-the-other-host',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`

const streamReply = async (response: ServerResponse): Promise<void> => {
  response.writeHead(200, {
    ...ENDPOINT_CORS,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
  })
  response.write(completionChunk({ role: 'assistant', content: '' }, null))
  for (let index = 0; index < REPLY_CHUNKS; index += 1) {
    response.write(completionChunk({ content: 'word ' }, null))
    await new Promise((resolve) => setTimeout(resolve, REPLY_CHUNK_DELAY_MS))
  }
  response.end(`${completionChunk({}, 'stop')}data: [DONE]\n\n`)
}

const readRequestBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * A stand-in for an endpoint on another host. It answers the model list (exactly `modelIds`)
 * and chat completions, streaming the reply slowly, and records every request.
 */
export const startEndpointWithModels = (modelIds: readonly string[]): Promise<StandInEndpoint> => {
  const requests: SeenRequest[] = []
  const server: Server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? ''
    requests.push({
      method: request.method ?? '',
      path,
      authorization: request.headers.authorization ?? '',
      body: await readRequestBody(request),
    })
    if (request.method === 'OPTIONS') {
      // The client asks for its own headers (the model SDK sends several); whatever it asks for is allowed.
      const requested = request.headers['access-control-request-headers']
      response.writeHead(204, {
        ...ENDPOINT_CORS,
        ...(typeof requested === 'string' ? { 'Access-Control-Allow-Headers': requested } : {}),
      })
      response.end()
      return
    }
    if (path.endsWith('/chat/completions')) {
      void streamReply(response)
      return
    }
    response.writeHead(200, { ...ENDPOINT_CORS, 'Content-Type': 'application/json' })
    response.end(
      JSON.stringify({
        object: 'list',
        data: modelIds.map((id) => ({ id, object: 'model' })),
      })
    )
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('The stand-in endpoint reported no port'))
        return
      }
      resolve({
        origin: `http://127.0.0.1:${String(address.port)}`,
        requests,
        close: () =>
          new Promise<void>((done, failed) =>
            server.close((error) => (error === undefined ? done() : failed(error)))
          ),
      })
    })
  })
}

/** The default stand-in endpoint: one model, enough to exercise the form. */
export const startEndpoint = (): Promise<StandInEndpoint> =>
  startEndpointWithModels(['model-at-the-other-host'])

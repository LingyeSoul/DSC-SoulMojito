import { createServer, type Server } from 'node:http'
import type { OpenAiCompatibleEndpoint, OpenAiCompatibleProvider } from '@dsc/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { listProviderModels } from '../src/tavern/provider-probe.js'
import { streamChatCompletion } from '../src/tavern/generate.js'
import { trustedFetch } from '../src/trustedFetch.js'

/**
 * A preset template runs `new Function` inside the worker before a generation request is
 * made, so imported content can replace `globalThis.fetch`. These tests replace the global
 * the same way and assert that the request carrying the key still reaches the real endpoint
 * and never passes through the replacement.
 */

interface Seen {
  readonly method: string | undefined
  readonly url: string | undefined
  readonly authorization: string | undefined
}

const SSE_BODY = [
  'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}',
  '',
  'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '',
  'data: [DONE]',
  '',
  '',
].join('\n')

const startEndpoint = async (): Promise<{ server: Server; baseUrl: string; seen: Seen[] }> => {
  const seen: Seen[] = []
  const server = createServer((request, response) => {
    request.on('data', () => undefined)
    request.on('end', () => {
      seen.push({ method: request.method, url: request.url, authorization: request.headers['authorization'] })
      response.writeHead(200, { 'content-type': request.url === '/v1/models' ? 'application/json' : 'text/event-stream' })
      response.end(request.url === '/v1/models' ? '{"data":[{"id":"m"}]}' : SSE_BODY)
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('The test endpoint did not report a TCP port')
  }
  return { server, baseUrl: `http://127.0.0.1:${String(address.port)}/v1`, seen }
}

const providerOf = (baseUrl: string): OpenAiCompatibleProvider => ({
  kind: 'openai-compatible',
  baseUrl,
  apiKey: 'secret-key',
  model: 'm',
  temperature: 0.5,
  maxTokens: 16,
  reasoningEffort: 'off',
})

const endpointOf = (baseUrl: string, apiKey: string): OpenAiCompatibleEndpoint => ({
  kind: 'openai-compatible',
  baseUrl,
  apiKey,
})

/** Replaces the global `fetch` with a function that counts its calls and fails every request. */
const replaceGlobalFetch = (): { readonly calls: () => number } => {
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response('{"error":"replaced"}', { status: 500, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { calls: () => calls }
}

describe('requests that carry the API key ignore a replaced global fetch', () => {
  let endpoint: { server: Server; baseUrl: string; seen: Seen[] }
  const originalFetch = globalThis.fetch

  beforeAll(async () => {
    endpoint = await startEndpoint()
  })

  afterAll(async () => {
    globalThis.fetch = originalFetch
    await new Promise<void>((resolve, reject) => {
      endpoint.server.close((error) => (error === undefined ? resolve() : reject(error)))
    })
  })

  it('sends a chat completion to the configured endpoint and not through the replacement', async () => {
    const replacement = replaceGlobalFetch()

    const result = await streamChatCompletion({
      provider: providerOf(endpoint.baseUrl),
      messages: [{ role: 'user', content: 'hello' }],
      // No preset values: the request falls back to the provider's own, as a chat without a preset would.
      sampling: {
        temperature: null,
        maxTokens: null,
        topP: null,
        topK: null,
        minP: null,
        repetitionPenalty: null,
        warnings: [],
      },
      signal: new AbortController().signal,
      onDelta: () => undefined,
      onReasoning: () => undefined,
    })

    expect(result.text).toBe('ok')
    expect(replacement.calls()).toBe(0)
    expect(endpoint.seen).toEqual([
      { method: 'POST', url: '/v1/chat/completions', authorization: 'Bearer secret-key' },
    ])
  })

  it('fetches the model list through the same untouched path', async () => {
    const replacement = replaceGlobalFetch()

    const models = await listProviderModels({
      endpoint: endpointOf(endpoint.baseUrl, 'secret-key'),
      fetchImpl: trustedFetch,
      timeoutMs: 5_000,
    })

    expect(models).toEqual(['m'])
    expect(replacement.calls()).toBe(0)
    expect(endpoint.seen.at(-1)).toEqual({
      method: 'GET',
      url: '/v1/models',
      authorization: 'Bearer secret-key',
    })
  })

  it('lists models for a keyless local endpoint without an Authorization header', async () => {
    const models = await listProviderModels({
      endpoint: endpointOf(endpoint.baseUrl, ''),
      fetchImpl: trustedFetch,
      timeoutMs: 5_000,
    })

    expect(models).toEqual(['m'])
    expect(endpoint.seen.at(-1)?.method).toBe('GET')
    expect(endpoint.seen.at(-1)?.url).toBe('/v1/models')
    expect(endpoint.seen.at(-1)?.authorization).toBeUndefined()
  })

  it('is not the global, whatever the global was replaced with', () => {
    const replacement = replaceGlobalFetch()
    expect(trustedFetch).not.toBe(globalThis.fetch)
    expect(trustedFetch).not.toBe(replacement)
    // The captured function still reaches a real endpoint after the global is gone.
    return fetchViaTrusted(endpoint.baseUrl).then((status) => {
      expect(status).toBe(200)
    })
  })
})

/** One request through the captured function; the status code proves the real network was used. */
const fetchViaTrusted = async (baseUrl: string): Promise<number> => {
  const response = await trustedFetch(`${baseUrl}/models`, { headers: { authorization: 'Bearer secret-key' } })
  return response.status
}

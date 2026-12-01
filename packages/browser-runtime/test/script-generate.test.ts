import { createServer } from 'node:http'
import type { OpenAiCompatibleProvider } from '@dsc/contracts'
import { describe, expect, it } from 'vitest'
import type { ProviderRuntime } from '../src/agent/providers.js'
import { streamRuntime } from '../src/tavern/generate.js'
import { CARD, createHarness } from './tavern-harness.js'

const CHARACTER = CARD.data.name
const encoder = new TextEncoder()

const SSE_BODY = [
  'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}',
  '',
  'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '',
  'data: [DONE]',
  '',
  '',
].join('\n')

interface SeenRequest {
  readonly maxTokens: number | null
}

const startServer = async (): Promise<{
  readonly baseUrl: string
  readonly seen: SeenRequest[]
  readonly close: () => Promise<void>
}> => {
  const seen: SeenRequest[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      const raw = body['max_tokens'] ?? body['max_completion_tokens']
      seen.push({ maxTokens: typeof raw === 'number' ? raw : null })
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      response.end(SSE_BODY)
    })
  })
  const listening = Promise.withResolvers<void>()
  server.listen(0, '127.0.0.1', listening.resolve)
  await listening.promise
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('The test endpoint did not report a TCP port')
  }
  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
    seen,
    close: () => {
      const closing = Promise.withResolvers<void>()
      server.close((error) => {
        if (error) {
          closing.reject(error)
          return
        }
        closing.resolve()
      })
      return closing.promise
    },
  }
}

const providerOf = (baseUrl: string): OpenAiCompatibleProvider => ({
  kind: 'openai-compatible',
  baseUrl,
  apiKey: 'test-key',
  model: 'test-model',
  temperature: 0.7,
  maxTokens: 1024,
  reasoningEffort: 'off',
})

const setup = async () => {
  const harness = await createHarness()
  await harness.rpc('bootstrap', null)
  await harness.rpc('preset.import', {
    name: 'Anti Truncation',
    json: {
      prompts: [{ name: 'Main', identifier: 'main', role: 'system', content: 'Stay in character.' }],
      prompt_order: [],
      openai_max_tokens: 4096,
    },
  })
  await harness.rpc('character.import', { bytes: encoder.encode(JSON.stringify(CARD)) })
  const chat = await harness.rpc('chat.create', {
    character: CHARACTER,
    greetingIndex: 0,
    preset: 'Anti Truncation',
    worlds: [],
  })
  return { harness, chatId: chat.chatId }
}

describe('card script generation', () => {
  it('uses the active preset response cap when the card passes no max tokens', async () => {
    const server = await startServer()
    try {
      const { harness, chatId } = await setup()
      const preset = await harness.rpc('preset.read', { name: 'Anti Truncation' })
      expect(preset.sampler.maxResponseTokens).toBe(4096)
      const chat = await harness.rpc('chat.read', { character: CHARACTER, chatId })
      expect(chat.preset).toBe('Anti Truncation')
      const result = await harness.rpc('script.generate', {
        generationId: 'preset-cap',
        provider: providerOf(server.baseUrl),
        config: { user_input: 'hello' },
        character: CHARACTER,
        chatId,
      })
      expect(result).toEqual({ text: 'ok' })
      expect(server.seen[0]?.maxTokens).toBe(4096)
    } finally {
      await server.close()
    }
  })

  it('lets an explicit card max_tokens win over the preset cap', async () => {
    const server = await startServer()
    try {
      const { harness, chatId } = await setup()
      await harness.rpc('script.generate', {
        generationId: 'config-cap',
        provider: providerOf(server.baseUrl),
        config: { user_input: 'hello', max_tokens: 777 },
        character: CHARACTER,
        chatId,
      })
      expect(server.seen[0]?.maxTokens).toBe(777)
    } finally {
      await server.close()
    }
  })

  it('keeps streamed text and reasoning when the done message is empty', async () => {
    const runtime = {
      model: { id: 'fake-model' },
      streamFn: (() =>
        (async function* () {
          yield { type: 'thinking_delta', contentIndex: 0, delta: 'reasoned', partial: {} }
          yield { type: 'text_delta', contentIndex: 1, delta: 'streamed', partial: {} }
          yield {
            type: 'done',
            reason: 'stop',
            message: {
              role: 'assistant',
              content: [],
              stopReason: 'stop',
              usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
            },
          }
        })()) as unknown as ProviderRuntime['streamFn'],
    } as ProviderRuntime
    const result = await streamRuntime(runtime, {
      messages: [{ role: 'user', content: 'hello' }],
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
    expect(result.text).toBe('streamed')
    expect(result.reasoning).toBe('reasoned')
  })
})

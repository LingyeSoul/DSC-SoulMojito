import { describe, expect, it } from 'vitest'
import { parseAgentProvider } from '../src/protocol/provider.js'

const provider = (reasoningEffort: unknown): Record<string, unknown> => ({
  kind: 'openai-compatible',
  baseUrl: 'https://example.test/v1',
  apiKey: 'key',
  model: 'model',
  temperature: 0.8,
  maxTokens: 128,
  reasoningEffort,
})

describe('parseAgentProvider', () => {
  it('keeps a valid reasoning effort', () => {
    expect(parseAgentProvider(provider('high'))).toMatchObject({ reasoningEffort: 'high' })
  })

  it('rejects an unknown reasoning effort', () => {
    expect(() => parseAgentProvider(provider('max'))).toThrow(
      'provider: unknown reasoningEffort "max"'
    )
  })

  it('requires a reasoning effort on the wire', () => {
    expect(() => parseAgentProvider(provider(undefined))).toThrow(
      'provider: field "reasoningEffort" must be a string'
    )
  })
})
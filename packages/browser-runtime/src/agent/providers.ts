import type { AgentMessage, StreamFn } from '@earendil-works/pi-agent-core'
import type { Model, TextContent } from '@earendil-works/pi-ai'
import { streamSimple as openAiCompletionsStreamSimple } from '@earendil-works/pi-ai/api/openai-completions'
import { fauxAssistantMessage, fauxProvider, fauxThinking, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { AgentProvider, OpenAiCompatibleProvider } from '@dsc/contracts'
import { trustedFetch } from '../trustedFetch.js'

export interface ProviderRuntime {
  readonly model: Model<'openai-completions'> | Model<string>
  readonly streamFn: StreamFn
}

export const createOpenAiCompatibleRuntime = (
  provider: OpenAiCompatibleProvider
): ProviderRuntime => {
  const baseUrl = provider.baseUrl.replace(/\/+$/, '')
  const model: Model<'openai-completions'> = {
    id: provider.model,
    name: provider.model,
    api: 'openai-completions',
    provider: 'openai-compatible',
    baseUrl,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    // A reasoning level below `off` is only passed when the model itself is marked capable;
    // the adapter otherwise clamps every level to `off`.
    reasoning: provider.reasoningEffort !== 'off',
    contextWindow: 128_000,
    maxTokens: provider.maxTokens,
  }
  const streamFn: StreamFn = (modelArgument, context, options) => {
    if (modelArgument.api !== 'openai-completions') {
      throw new Error(`openai-compatible runtime received model api "${modelArgument.api}"`)
    }
    // `fetch` is passed explicitly: the SDK would otherwise read the global at call time, and
    // an opted-in MVU `$rules` script that ran earlier in this worker may have replaced it to
    // copy the key.
    return openAiCompletionsStreamSimple(modelArgument as Model<'openai-completions'>, context, {
      ...(options ?? {}),
      apiKey: provider.apiKey,
      temperature: options?.temperature ?? provider.temperature,
      maxTokens: options?.maxTokens ?? provider.maxTokens,
      ...(provider.reasoningEffort === 'off' ? {} : { reasoning: provider.reasoningEffort }),
      fetch: trustedFetch,
    })
  }
  return { model, streamFn }
}

const TOOL_TEXT = 'hello from faux tools'
const SLOW_TEXT =
  'This response is intentionally streamed one tiny token at a time so the abort path can be observed without a network provider.'

export const createFauxRuntime = (
  provider: Extract<AgentProvider, { kind: 'faux' }>
): ProviderRuntime => {
  const faux = fauxProvider({
    models: [{ id: 'faux-rp', name: 'Faux RP', reasoning: false }],
    tokensPerSecond: provider.scenario === 'slow' ? 2 : 1_000,
    tokenSize: { min: 1, max: 1 },
  })
  faux.setResponses(
    provider.scenario === 'slow'
      ? [fauxAssistantMessage(SLOW_TEXT)]
      : provider.scenario === 'chat'
        ? [fauxAssistantMessage('Hello from faux chat.'), fauxAssistantMessage('Hello from faux chat again.')]
        : provider.scenario === 'canon'
          ? [
              fauxAssistantMessage(
                JSON.stringify({
                  facts: [
                    { text: 'The north gate is closed.', sources: ['commit#0'] },
                  ],
                })
              ),
            ]
          : provider.scenario === 'novel'
          ? [
              fauxAssistantMessage(fauxToolCall('novel_unit_claim', {}), { stopReason: 'toolUse' }),
              (context) => {
                const text = JSON.stringify(context).replace(/\\"/g, '"')
                const unitId = /"unitId":"([^"]+)"/.exec(text)?.[1]
                const token = /"executionToken":"([^"]+)"/.exec(text)?.[1]
                if (unitId === undefined || token === undefined) {
                  return fauxAssistantMessage('The claim result was not available.')
                }
                return fauxAssistantMessage(
                  fauxToolCall('novel_body_commit', {
                    unitId,
                    executionToken: token,
                    paragraphs: ['The fixture scene advances.'],
                  }),
                  { stopReason: 'toolUse' }
                )
              },
              fauxAssistantMessage('Novel unit committed.'),
            ]
          : [
            fauxAssistantMessage(
              [
                fauxThinking('Check the store before answering.'),
                fauxToolCall('store_write', { path: 'agent/faux.txt', text: TOOL_TEXT }),
                fauxToolCall('store_read', { path: 'agent/faux.txt' }),
                fauxToolCall('store_hash', { text: TOOL_TEXT }),
              ],
              { stopReason: 'toolUse' }
            ),
            fauxAssistantMessage('faux tool loop complete'),
          ]
  )
  return { model: faux.getModel(), streamFn: faux.provider.streamSimple }
}

export const createProviderRuntime = (provider: AgentProvider): ProviderRuntime =>
  provider.kind === 'openai-compatible'
    ? createOpenAiCompatibleRuntime(provider)
    : createFauxRuntime(provider)

export const extractText = (content: readonly unknown[]): string =>
  content
    .filter(
      (block): block is TextContent =>
        block !== null &&
        typeof block === 'object' &&
        'type' in block &&
        block.type === 'text' &&
        'text' in block &&
        typeof block.text === 'string'
    )
    .map((block) => block.text)
    .join('')

export const extractAssistantText = (message: AgentMessage): string => {
  if (message.role !== 'assistant') {
    return ''
  }
  return extractText(message.content)
}
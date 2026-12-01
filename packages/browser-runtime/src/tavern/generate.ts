/**
 * One non-tool ST completion through a provider runtime: maps the assembled
 * messages onto the provider's message shape, streams, and reports text and
 * reasoning as they arrive.
 */

import type { AgentProvider, TokenUsage } from '@dsc/contracts'
import type { LlmMessage } from '@dsh-soulmojito/pipeline'
import type {
  AssistantMessage,
  Message,
  SimpleStreamOptions,
  TextContent,
  ThinkingContent,
} from '@earendil-works/pi-ai'
import { normalizeContext } from '@earendil-works/pi-ai'
import { createProviderRuntime } from '../agent/providers.js'
import type { ProviderRuntime } from '../agent/providers.js'
import type { SamplingConfig } from './prompt.js'

const EMPTY_USAGE: AssistantMessage['usage'] = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

export class ChatGenerationAborted extends Error {
  constructor() {
    super('Chat generation aborted')
    this.name = 'ChatGenerationAborted'
  }
}

const toPiMessage = (message: LlmMessage, model: string): Message => {
  const timestamp = Date.now()
  if (message.role === 'system') {
    return { role: 'system', content: message.content, timestamp }
  }
  if (message.role === 'user') {
    return { role: 'user', content: message.content, timestamp }
  }
  return {
    role: 'assistant',
    content: [{ type: 'text', text: message.content }],
    api: 'openai-completions',
    provider: 'openai-compatible',
    model,
    usage: EMPTY_USAGE,
    stopReason: 'stop',
    timestamp,
  }
}

const textOf = (message: AssistantMessage): string =>
  message.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('')

const reasoningOf = (message: AssistantMessage): string =>
  message.content
    .filter((block): block is ThinkingContent => block.type === 'thinking')
    .map((block) => block.thinking)
    .join('')

export interface StreamRuntimeOptions {
  readonly messages: readonly LlmMessage[]
  readonly sampling: SamplingConfig
  readonly signal: AbortSignal
  readonly onDelta: (delta: string) => void
  /** Receives the reasoning text as the provider streams it. */
  readonly onReasoning: (delta: string) => void
}

export interface StreamChatOptions extends StreamRuntimeOptions {
  readonly provider: AgentProvider
}

export interface StreamChatResult {
  readonly text: string
  /** The reasoning the provider streamed; empty when it sent none. */
  readonly reasoning: string
  /** Model id the request was streamed with. */
  readonly model: string
  readonly usage: TokenUsage | null
}

/**
 * Streams one completion through a prepared runtime. The OpenAI-compatible
 * adapter of pi-ai surfaces `reasoning_content` deltas as `thinking_delta`
 * events and keeps the text in the `thinking` blocks of the final message.
 */
export const streamRuntime = async (
  runtime: ProviderRuntime,
  options: StreamRuntimeOptions
): Promise<StreamChatResult> => {
  const model = runtime.model
  const context = normalizeContext({
    messages: options.messages.map((message) => toPiMessage(message, model.id)),
  })
  const samplingParams: Record<string, number> = {}
  if (options.sampling.topP !== null) samplingParams['top_p'] = options.sampling.topP
  if (options.sampling.topK !== null) samplingParams['top_k'] = options.sampling.topK
  if (options.sampling.minP !== null) samplingParams['min_p'] = options.sampling.minP
  if (options.sampling.repetitionPenalty !== null) {
    samplingParams['repetition_penalty'] = options.sampling.repetitionPenalty
  }
  const streamOptions: SimpleStreamOptions = {
    signal: options.signal,
    ...(options.sampling.temperature === null ? {} : { temperature: options.sampling.temperature }),
    ...(options.sampling.maxTokens === null ? {} : { maxTokens: options.sampling.maxTokens }),
    ...(Object.keys(samplingParams).length === 0 ? {} : { samplingParams }),
  }
  const stream = await runtime.streamFn(model, context, streamOptions)
  let streamed = ''
  let streamedReasoning = ''
  for await (const event of stream) {
    if (options.signal.aborted) {
      throw new ChatGenerationAborted()
    }
    if (event.type === 'text_delta') {
      streamed += event.delta
      options.onDelta(event.delta)
      continue
    }
    if (event.type === 'thinking_delta') {
      streamedReasoning += event.delta
      options.onReasoning(event.delta)
      continue
    }
    if (event.type === 'error') {
      throw new Error(event.error.errorMessage ?? 'Provider returned an error')
    }
    if (event.type === 'done') {
      const usage = event.message.usage
      const reported = usage.input + usage.output + usage.cacheRead + usage.cacheWrite
      // Some providers streamed the answer but end with a message whose content
      // lost the text/reasoning blocks; keep the deltas instead of an empty reply.
      return {
        text: textOf(event.message) || streamed,
        reasoning: reasoningOf(event.message) || streamedReasoning,
        model: model.id,
        usage:
          reported === 0
            ? null
            : {
                input: usage.input,
                output: usage.output,
                cacheRead: usage.cacheRead,
                cacheWrite: usage.cacheWrite,
                total: usage.totalTokens > 0 ? usage.totalTokens : reported,
              },
      }
    }
  }
  if (options.signal.aborted) {
    throw new ChatGenerationAborted()
  }
  return { text: streamed, reasoning: streamedReasoning, model: model.id, usage: null }
}

/** Streams one non-tool ST completion with the runtime of `provider` and returns the final assistant text. */
export const streamChatCompletion = async (options: StreamChatOptions): Promise<StreamChatResult> =>
  streamRuntime(createProviderRuntime(options.provider), options)

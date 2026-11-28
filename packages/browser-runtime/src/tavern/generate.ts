import type { AgentProvider, TokenUsage } from '@dsc/contracts'
import type { LlmMessage } from '@dsh-soulmojito/pipeline'
import type { AssistantMessage, Message, SimpleStreamOptions, TextContent } from '@earendil-works/pi-ai'
import { normalizeContext } from '@earendil-works/pi-ai'
import { createProviderRuntime } from '../agent/providers.js'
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

export interface StreamChatOptions {
  readonly provider: AgentProvider
  readonly messages: readonly LlmMessage[]
  readonly sampling: SamplingConfig
  readonly signal: AbortSignal
  readonly onDelta: (delta: string) => void
}

export interface StreamChatResult {
  readonly text: string
  readonly usage: TokenUsage | null
}

/** Streams one non-tool ST completion and returns the final assistant text. */
export const streamChatCompletion = async (
  options: StreamChatOptions
): Promise<StreamChatResult> => {
  const { model, streamFn } = createProviderRuntime(options.provider)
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
  const stream = await streamFn(model, context, streamOptions)
  let streamed = ''
  for await (const event of stream) {
    if (options.signal.aborted) {
      throw new ChatGenerationAborted()
    }
    if (event.type === 'text_delta') {
      streamed += event.delta
      options.onDelta(event.delta)
      continue
    }
    if (event.type === 'error') {
      throw new Error(event.error.errorMessage ?? 'Provider returned an error')
    }
    if (event.type === 'done') {
      const usage = event.message.usage
      return {
        text: textOf(event.message),
        usage: {
          input: usage.input,
          output: usage.output,
          total: usage.totalTokens,
        },
      }
    }
  }
  if (options.signal.aborted) {
    throw new ChatGenerationAborted()
  }
  return { text: streamed, usage: null }
}
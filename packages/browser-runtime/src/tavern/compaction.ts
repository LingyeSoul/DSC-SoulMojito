import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import type { AgentProvider } from '@dsc/contracts'
import { streamChatCompletion } from './generate.js'
import { mutateChatMetadata } from './metadata.js'
import type { TavernContext } from './store.js'
import { readChat } from './store.js'

const SUMMARY_INSTRUCTION =
  'Summarize the earlier roleplay history below. Keep character names, established facts, unresolved goals, and recent emotional beats. Output only the summary, in at most 220 words.'

const transcriptOf = (messages: readonly ChatMessage[]): string =>
  messages
    .map((message) => `${message.name}${message.is_user ? ' (user)' : ''}: ${message.mes}`)
    .join('\n')
    .slice(0, 24_000)

export interface CompactionOptions {
  readonly ctx: TavernContext
  readonly character: string
  readonly chatId: string
  readonly provider: AgentProvider
  readonly keepRecent: number
  readonly maxTokens: number
}

export interface CompactionResult {
  readonly summary: string
  readonly dropped: number
  readonly log: ChatLogIR
}

export const compactChat = async (options: CompactionOptions): Promise<CompactionResult> => {
  if (!Number.isInteger(options.keepRecent) || options.keepRecent < 1) {
    throw new Error('keepRecent must be a positive integer')
  }
  if (!Number.isInteger(options.maxTokens) || options.maxTokens < 1) {
    throw new Error('maxTokens must be a positive integer')
  }
  const log = await readChat(options.ctx, options.character, options.chatId)
  const older = log.messages.slice(0, Math.max(0, log.messages.length - options.keepRecent))
  if (older.length === 0) {
    throw new Error('nothing to compact: the chat has no messages before the recent window')
  }
  const controller = new AbortController()
  const generated = await streamChatCompletion({
    provider: options.provider,
    messages: [
      { role: 'system', content: SUMMARY_INSTRUCTION },
      { role: 'user', content: transcriptOf(older) },
    ],
    sampling: {
      temperature: 0.3,
      maxTokens: options.maxTokens,
      topP: null,
      topK: null,
      minP: null,
      repetitionPenalty: null,
      warnings: [],
    },
    signal: controller.signal,
    onDelta: () => undefined,
    onReasoning: () => undefined,
  })
  const summary = generated.text.trim()
  if (summary === '') {
    throw new Error('provider returned an empty summary')
  }
  const updated = await mutateChatMetadata(
    options.ctx,
    options.character,
    options.chatId,
    (metadata) => ({
      ...metadata,
      summary,
      summaryKeepRecent: options.keepRecent,
      summaryThrough: older.length,
      summaryUpdatedAt: new Date().toISOString(),
    })
  )
  return { summary, dropped: older.length, log: updated }
}
/**
 * Prompt viewer: what the worker sent to the provider, kept in memory so the
 * shell can show the exact request and how world info was activated. The buffer
 * is a ring on the worker global (ten records per chat, fifty in all, the oldest
 * evicted first) and is gone when the worker stops.
 */

import type {
  PromptLoreTraceEntry,
  PromptParamValue,
  PromptViewRecord,
  PromptViewSummary,
} from '@dsc/contracts'
import type { ActivatedEntry } from '@dsh-soulmojito/lore'
import type { LlmMessage } from '@dsh-soulmojito/pipeline'
import type { HostLogger } from './host-context.js'

export const PROMPT_VIEWS_PER_CHAT = 10
export const PROMPT_VIEWS_TOTAL = 50

/** Parameter names that never reach a record, whatever a caller hands over. */
const SECRETISH_KEY = /secret|password|authorization|credential|api[-_]?key/i

const STATE_KEY = Symbol.for('dsc.browser-runtime:prompt-views')

interface PromptViewState {
  records: PromptViewRecord[]
  nextSeq: number
}

type PromptViewHolder = {
  readonly [key: symbol]: PromptViewState | undefined
}

const viewerState = (): PromptViewState => {
  const holder = globalThis as unknown as PromptViewHolder
  const existing = holder[STATE_KEY]
  if (existing !== undefined) {
    return existing
  }
  const created: PromptViewState = { records: [], nextSeq: 1 }
  Reflect.set(holder, STATE_KEY, created)
  return created
}

const chatKey = (character: string, chatId: string): string => `${character}\u0000${chatId}`

/** Drops parameters whose name looks like a credential and reduces any other value to a primitive. */
export const sanitizePromptParams = (
  params: Readonly<Record<string, PromptParamValue>>
): Readonly<Record<string, PromptParamValue>> => {
  const kept: Record<string, PromptParamValue> = {}
  for (const [key, value] of Object.entries(params)) {
    if (SECRETISH_KEY.test(key)) {
      continue
    }
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      kept[key] = value
    } else {
      kept[key] = JSON.stringify(value)
    }
  }
  return kept
}

/** The activated entries of one request as the viewer lists them; entries that did not activate are not traced. */
export const buildLoreTrace = (activated: readonly ActivatedEntry[]): PromptLoreTraceEntry[] =>
  activated.map((entry) => ({
    world: entry.book,
    uid: entry.uid,
    name: typeof entry.entry.comment === 'string' ? entry.entry.comment : '',
    matchedKeys: [...entry.matchedKeys],
    position: entry.position,
    depth: entry.depth,
    order: entry.order,
    reason: entry.activationReason,
    constant: entry.entry.constant === true,
  }))

export interface PromptViewInput {
  readonly character: string
  readonly chatId: string
  readonly mode: string
  readonly messages: readonly LlmMessage[]
  readonly system: string | null
  readonly params: Readonly<Record<string, PromptParamValue>>
  readonly promptTokens: number
  readonly activated: readonly ActivatedEntry[]
  readonly warnings: readonly string[]
}

/**
 * Records one request and evicts what no longer fits. It never throws: a
 * viewer that fails must not fail the generation, so any error is logged and
 * the generation goes on without the record.
 */
export const recordPromptView = (input: PromptViewInput, logger: HostLogger): void => {
  try {
    const state = viewerState()
    const key = chatKey(input.character, input.chatId)
    const record: PromptViewRecord = {
      seq: state.nextSeq,
      at: new Date().toISOString(),
      mode: input.mode,
      character: input.character,
      chatId: input.chatId,
      system: input.system,
      messages: input.messages.map((message) => ({ role: message.role, content: message.content })),
      params: sanitizePromptParams(input.params),
      promptTokens: input.promptTokens,
      loreTrace: buildLoreTrace(input.activated),
      warnings: [...input.warnings],
    }
    state.nextSeq += 1
    state.records.push(record)
    const ofChat = state.records.filter((entry) => chatKey(entry.character, entry.chatId) === key)
    if (ofChat.length > PROMPT_VIEWS_PER_CHAT) {
      const oldest = ofChat[0]
      state.records = state.records.filter((entry) => entry !== oldest)
    }
    if (state.records.length > PROMPT_VIEWS_TOTAL) {
      state.records = state.records.slice(state.records.length - PROMPT_VIEWS_TOTAL)
    }
  } catch (error) {
    logger.warn('prompt_view.record_failed', {
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

const toSummary = (record: PromptViewRecord): PromptViewSummary => ({
  seq: record.seq,
  at: record.at,
  mode: record.mode,
  promptTokens: record.promptTokens,
  messageCount: record.messages.length,
})

/** The recorded requests of one chat, newest first. */
export const listPromptViews = (character: string, chatId: string): PromptViewSummary[] =>
  viewerState()
    .records.filter((record) => chatKey(record.character, record.chatId) === chatKey(character, chatId))
    .map(toSummary)
    .reverse()

/** One recorded request by its sequence number; null once it was evicted or never existed. */
export const readPromptView = (seq: number): PromptViewRecord | null =>
  viewerState().records.find((record) => record.seq === seq) ?? null

/** Forgets every record; tests use it to start from an empty viewer. */
export const resetPromptViews = (): void => {
  const state = viewerState()
  state.records = []
  state.nextSeq = 1
}

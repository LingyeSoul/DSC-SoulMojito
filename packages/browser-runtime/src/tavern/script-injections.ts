/**
 * `/inject` blocks: chat-scoped text a script places in the next provider
 * request without touching the message history. Unlike SillyTavern's persistent
 * prompt-manager injections, these are one-shot: building a request takes the
 * stored list and clears it, so a block is sent exactly once.
 */

import type { DepthInjection } from '@dsh-soulmojito/pipeline'
import type { TavernContext } from './store.js'
import { mutateChatMetadata } from './metadata.js'

/** Where `/inject` places its text. */
export type ScriptInjectionPosition = 'in_chat' | 'before_prompt'

/**
 * One `/inject` block as stored in `chat_metadata.stscriptInjections`:
 * `in_chat` becomes a depth injection at the history position, `before_prompt`
 * a system block that opens the chat history.
 */
export interface ScriptInjection {
  readonly position: ScriptInjectionPosition
  readonly depth: number
  readonly role: DepthInjection['role']
  readonly text: string
}

/** The chat_metadata key the queue lives under. */
const SCRIPT_INJECTIONS_KEY = 'stscriptInjections'

const isPosition = (value: unknown): value is ScriptInjectionPosition =>
  value === 'in_chat' || value === 'before_prompt'

const isRole = (value: unknown): value is DepthInjection['role'] =>
  value === 'system' || value === 'user' || value === 'assistant'

/**
 * The injections a chat has queued. Entries a newer file wrote that this build
 * cannot read are skipped; they are still cleared with the queue when a request
 * consumes it.
 */
export const scriptInjectionsOf = (
  metadata: Readonly<Record<string, unknown>>
): readonly ScriptInjection[] => {
  const raw = metadata[SCRIPT_INJECTIONS_KEY]
  if (!Array.isArray(raw)) {
    return []
  }
  const injections: ScriptInjection[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      continue
    }
    const { position, depth, role, text } = entry as Readonly<Record<string, unknown>>
    if (
      isPosition(position) &&
      typeof depth === 'number' &&
      Number.isInteger(depth) &&
      depth >= 0 &&
      isRole(role) &&
      typeof text === 'string' &&
      text.trim() !== ''
    ) {
      injections.push({ position, depth, role, text })
    }
  }
  return injections
}

/** Queues one injection for the chat's next request. */
export const addScriptInjection = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  injection: ScriptInjection
): Promise<void> => {
  await mutateChatMetadata(ctx, character, chatId, (metadata) => ({
    ...metadata,
    [SCRIPT_INJECTIONS_KEY]: [...scriptInjectionsOf(metadata), injection],
  }))
}

/** Takes the queue a request was built from, so the next request does not send it again. */
export const clearScriptInjections = async (
  ctx: TavernContext,
  character: string,
  chatId: string
): Promise<void> => {
  await mutateChatMetadata(ctx, character, chatId, (metadata) => {
    const next = { ...metadata }
    Reflect.deleteProperty(next, SCRIPT_INJECTIONS_KEY)
    return next
  })
}
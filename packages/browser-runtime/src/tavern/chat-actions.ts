/**
 * ST-compatible chat mutations on top of the tavern store.
 *
 * Every write is a compare-and-swap against the revision that was read:
 * the revision is the hash of the exact bytes parsed into the mutation input,
 * and `AtomicWriter.writeConditional` refuses the write if another writer
 * landed in between. Callers retry a bounded number of times before the
 * conflict escapes.
 */

import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { chatIdOf, parseChatLog, serializeChatLog, toCheckpoint } from '@dsh-soulmojito/format'
import { RevisionConflictError, hashBytes } from '../fs/atomic.js'
import type { TavernFs } from '../fs/types.js'
import { readChat } from './store.js'
import type { TavernContext } from './store.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Same retry budget as the store's `appendMessage`. */
const SAVE_ATTEMPTS = 3

/** Sidecars ST keeps next to `chat.jsonl`; a branch copies them only when alive. */
const CHAT_SIDECARS = ['.worlds.json', '.scripts.json'] as const

export type ChatActionErrorCode =
  | 'message-index-out-of-range'
  | 'swipe-index-out-of-range'
  | 'missing-swipes'
  | 'delete-greeting'

/** Invalid mutation input, raised before any bytes are written. */
export class ChatActionError extends Error {
  readonly code: ChatActionErrorCode

  constructor(code: ChatActionErrorCode, message: string) {
    super(message)
    this.name = 'ChatActionError'
    this.code = code
  }
}

/** Mirror of the store's private segment check: the character name is a path segment. */
const safeCharacter = (value: string): string => {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new Error('character name must not be empty')
  }
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new Error(`character name contains an unsafe path segment: ${value}`)
  }
  return trimmed
}

const chatFilePath = (ctx: TavernContext, character: string, chatId: string): string =>
  [ctx.root, 'chats', safeCharacter(character), chatIdOf(chatId)]
    .filter((part) => part.length > 0)
    .join('/')

const readOptional = async (fs: TavernFs, path: string): Promise<Uint8Array | null> => {
  try {
    return await fs.readFile(path)
  } catch (error) {
    const missing =
      error instanceof Error &&
      (error.name === 'NotFoundError' || error.name === 'ENOENT' || error.name === 'ENOTDIR')
    if (missing) {
      return null
    }
    throw error
  }
}

const requireMessage = (log: ChatLogIR, messageIndex: number): ChatMessage => {
  const message = log.messages[messageIndex]
  if (message === undefined) {
    throw new ChatActionError(
      'message-index-out-of-range',
      `message index ${messageIndex} is out of range (0..${log.messages.length - 1})`
    )
  }
  return message
}

type ChatMutation = (log: ChatLogIR) => ChatLogIR

/**
 * Read, mutate, and CAS-write a chat. The mutation runs again against the fresh
 * log on every attempt, so retries never replay a guess built on stale state.
 */
const mutateChat = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  mutate: ChatMutation
): Promise<ChatLogIR> => {
  const path = chatFilePath(ctx, character, chatId)
  let conflict: RevisionConflictError | null = null
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
    const bytes = await ctx.fs.readFile(path)
    const revision = hashBytes(bytes)
    const log = parseChatLog(decoder.decode(bytes))
    const next = mutate(log)
    try {
      await ctx.writer.writeConditional(path, encoder.encode(serializeChatLog(next)), revision)
      return next
    } catch (error) {
      if (!(error instanceof RevisionConflictError)) {
        throw error
      }
      conflict = error
    }
  }
  throw conflict ?? new Error(`Chat write failed for ${path}`)
}

/**
 * Add a regeneration to the last assistant message, or open a new assistant
 * message when the chat does not end on one. The swipe pool is seeded from the
 * current `mes` when the message has none, so appending never drops the text
 * the reader is looking at.
 */
export const appendAssistantSwipe = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  text: string
): Promise<ChatLogIR> =>
  mutateChat(ctx, character, chatId, (log) => {
    const last = log.messages.at(-1)
    if (last !== undefined && last.is_user !== true && last.is_system !== true) {
      const existing = Array.isArray(last.swipes) && last.swipes.length > 0 ? last.swipes : [last.mes]
      const swipes = [...existing, text]
      const messages = log.messages.map((message, index) =>
        index === log.messages.length - 1
          ? { ...message, mes: text, swipe_id: swipes.length - 1, swipes }
          : message
      )
      return { header: log.header, messages }
    }
    const message: ChatMessage = {
      name: log.header.character_name,
      is_user: false,
      is_system: false,
      send_date: new Date().toISOString(),
      mes: text,
      swipe_id: 0,
      swipes: [text],
    }
    return { header: log.header, messages: [...log.messages, message] }
  })

/** Point a message at one of its swipes; `mes` follows the chosen swipe. */
export const selectSwipe = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number,
  swipeIndex: number
): Promise<ChatLogIR> =>
  mutateChat(ctx, character, chatId, (log) => {
    const message = requireMessage(log, messageIndex)
    const swipes = message.swipes
    if (!Array.isArray(swipes) || swipes.length === 0) {
      throw new ChatActionError('missing-swipes', `message ${messageIndex} has no swipes to select`)
    }
    if (!Number.isSafeInteger(swipeIndex) || swipeIndex < 0 || swipeIndex >= swipes.length) {
      throw new ChatActionError(
        'swipe-index-out-of-range',
        `swipe index ${swipeIndex} is out of range (0..${swipes.length - 1})`
      )
    }
    const mes = swipes[swipeIndex]
    if (mes === undefined) {
      throw new ChatActionError(
        'swipe-index-out-of-range',
        `swipe index ${swipeIndex} is out of range (0..${swipes.length - 1})`
      )
    }
    const messages = log.messages.map((current, index) =>
      index === messageIndex ? { ...current, mes, swipe_id: swipeIndex } : current
    )
    return { header: log.header, messages }
  })

/**
 * Copy messages `0..messageIndex` into a new chat id and record the checkpoint
 * parent in the header. The target is create-only: an existing file is a
 * conflict, never an overwrite.
 */
export const branchChat = async (
  ctx: TavernContext,
  character: string,
  sourceChatId: string,
  targetChatId: string,
  messageIndex: number
): Promise<ChatLogIR> => {
  const sourceId = chatIdOf(sourceChatId)
  const targetId = chatIdOf(targetChatId)
  const sourceLog = await readChat(ctx, character, sourceId)
  requireMessage(sourceLog, messageIndex)
  const { log } = toCheckpoint(sourceLog, { character, chatId: sourceId }, messageIndex)
  const sourcePath = chatFilePath(ctx, character, sourceId)
  const targetPath = chatFilePath(ctx, character, targetId)
  await ctx.writer.writeConditional(targetPath, encoder.encode(serializeChatLog(log)), '')
  for (const sidecar of CHAT_SIDECARS) {
    const bytes = await readOptional(ctx.fs, `${sourcePath}${sidecar}`)
    if (bytes === null) {
      continue
    }
    await ctx.writer.writeConditional(`${targetPath}${sidecar}`, bytes, '')
  }
  return log
}

/**
 * Remove exactly one message. The greeting is the chat's only seed, so deleting
 * it while it is the last message left is refused instead of leaving an empty log.
 */
export const deleteMessage = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number
): Promise<ChatLogIR> =>
  mutateChat(ctx, character, chatId, (log) => {
    if (log.messages.length === 1 && messageIndex === 0) {
      throw new ChatActionError('delete-greeting', 'cannot delete the only message in a chat')
    }
    requireMessage(log, messageIndex)
    return {
      header: log.header,
      messages: log.messages.filter((_message, index) => index !== messageIndex),
    }
  })

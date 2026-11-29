/**
 * ST-compatible chat mutations on top of the tavern store.
 *
 * Every write is a compare-and-swap against the revision that was read:
 * the revision is the hash of the exact bytes parsed into the mutation input,
 * and `AtomicWriter.writeConditional` refuses the write if another writer
 * landed in between. Callers retry a bounded number of times before the
 * conflict escapes.
 */

import type { ScriptVariableTree } from '@dsc/contracts'
import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { chatIdOf, parseChatLog, serializeChatLog, toCheckpoint } from '@dsh-soulmojito/format'
import { RevisionConflictError } from '../fs/atomic.js'
import type { TavernFs } from '../fs/types.js'
import { readRevision } from '../store/chat.js'
import { readChat, readOptional } from './store.js'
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
  | 'move-out-of-range'
  | 'empty-range'
  | 'rotate-out-of-range'
  | 'continue-target-missing'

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A copy of the record without `key`. */
const withoutKey = <T extends object>(record: T, key: PropertyKey): T => {
  const copy = { ...record }
  Reflect.deleteProperty(copy, key)
  return copy
}

/** A copy of the message `extra`; a missing or malformed extra reads as empty. */
const extraOf = (message: ChatMessage): Record<string, unknown> => (isRecord(message.extra) ? { ...message.extra } : {})

/** The message with `patch` merged into its `extra`; an extra that ends up empty is not stored. */
const withExtra = (message: ChatMessage, patch: Readonly<Record<string, unknown>>): ChatMessage => {
  const extra = { ...extraOf(message), ...patch }
  if (Object.keys(extra).length > 0) {
    return { ...message, extra }
  }
  return message.extra === undefined ? message : withoutKey(message, 'extra')
}

/** The swipe pool of a message; null when it stores plain text only. */
const swipePoolOf = (message: ChatMessage): string[] | null =>
  Array.isArray(message.swipes) && message.swipes.length > 0 ? [...message.swipes] : null

/** Index of the selected swipe inside a valid pool; null when the selection is missing or out of range. */
const selectedSwipeOf = (message: ChatMessage, pool: readonly string[]): number | null => {
  const id = message.swipe_id
  return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 && id < pool.length ? id : null
}

/** `swipe_info` as one record per swipe, padded with empty records and without orphans. */
const alignedSwipeInfo = (pool: readonly string[], info: unknown): Record<string, unknown>[] => {
  const existing: Record<string, unknown>[] = Array.isArray(info)
    ? info.map((entry) => (isRecord(entry) ? { ...entry } : {}))
    : []
  return pool.map((_swipe, index) => existing[index] ?? {})
}

/** Hidden as ST's eye toggle writes it: both the top-level flag and the older `extra.is_hidden`. Unhiding removes both. */
const withHidden = (message: ChatMessage, hidden: boolean): ChatMessage => {
  if (hidden) {
    return { ...message, is_hidden: true, extra: { ...extraOf(message), is_hidden: true } }
  }
  const revealed = withoutKey(message, 'is_hidden')
  return isRecord(message.extra) ? { ...revealed, extra: withoutKey(message.extra, 'is_hidden') } : revealed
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

/** The log with the message at `messageIndex` replaced. */
const withMessage = (log: ChatLogIR, messageIndex: number, message: ChatMessage): ChatLogIR => ({
  header: log.header,
  messages: log.messages.map((current, index) => (index === messageIndex ? message : current)),
})

/**
 * Replaces the JSR variable tree of the selected swipe. The per-swipe array is
 * aligned with `swipes`; an older plain-object storage becomes swipe zero.
 */
export const replaceMessageVariables = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number,
  variables: ScriptVariableTree
): Promise<ScriptVariableTree> => {
  const stored = structuredClone(variables)
  await mutateChatLog(ctx, character, chatId, (log) => {
    const message = requireMessage(log, messageIndex)
    const swipes = swipePoolOf(message) ?? [message.mes]
    const selected = selectedSwipeOf(message, swipes) ?? 0
    const existing = Array.isArray(message.variables)
      ? message.variables
      : isRecord(message.variables)
        ? [message.variables]
        : []
    const next = swipes.map((_swipe, index) =>
      isRecord(existing[index]) ? structuredClone(existing[index]) : {}
    )
    next[selected] = stored
    return withMessage(log, messageIndex, { ...message, variables: next })
  })
  return stored
}

/** The log with its header metadata extended; later keys win. */
const withMetadata = (log: ChatLogIR, metadata: Readonly<Record<string, unknown>>): ChatLogIR => ({
  ...log,
  header: { ...log.header, chat_metadata: { ...log.header.chat_metadata, ...metadata } },
})

/** Metadata of the write for this attempt: the log-derived variant wins when supplied. */
const writeMetadata = (
  log: ChatLogIR,
  write: SwipeWrite
): Readonly<Record<string, unknown>> =>
  write.metadataOf === undefined ? write.metadata : write.metadataOf(log)

/** The messages with the one at `from` moved so it lands at `target`; the others keep their order. */
const movedTo = (messages: readonly ChatMessage[], from: number, target: number): ChatMessage[] => {
  const next = [...messages]
  const [moved] = next.splice(from, 1)
  next.splice(target, 0, moved as ChatMessage)
  return next
}

/** Closed range `[from, to]` as a half-open slice; negative indices count from the end. */
const messageRange = (total: number, from: number, to: number): { start: number; end: number } => {
  const start = Math.max(0, from < 0 ? total + from : from)
  const end = Math.min(total, (to < 0 ? total + to : to) + 1)
  if (start >= end) {
    throw new ChatActionError(
      'empty-range',
      `message range ${from}..${to} selects no message (the chat has ${total})`
    )
  }
  return { start, end }
}

type ChatMutation = (log: ChatLogIR) => ChatLogIR

/**
 * Read, mutate, and CAS-write a chat. The mutation runs again against the fresh
 * log on every attempt, so retries never replay a guess built on stale state.
 */
export const mutateChatLog = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  mutate: ChatMutation
): Promise<ChatLogIR> => {
  const path = chatFilePath(ctx, character, chatId)
  let conflict: RevisionConflictError | null = null
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
    const { bytes, revision } = await readRevision(ctx.fs, path)
    if (bytes === null) {
      throw new Error(`Chat not found: ${chatId}`)
    }
    const next = mutate(parseChatLog(decoder.decode(bytes)))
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

const ensureParentDir = async (fs: TavernFs, filePath: string): Promise<void> => {
  const segments = filePath.split('/').filter((part) => part.length > 0)
  let current = ''
  for (const segment of segments.slice(0, -1)) {
    current = current.length === 0 ? segment : `${current}/${segment}`
    await fs.mkdir(current)
  }
}

/** Writes a prepared log under a new chat id. The target is create-only: an existing file is a conflict, never an overwrite. */
export const createChatFrom = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  log: ChatLogIR
): Promise<ChatLogIR> => {
  const path = chatFilePath(ctx, character, chatId)
  await ensureParentDir(ctx.fs, path)
  await ctx.writer.writeConditional(path, encoder.encode(serializeChatLog(log)), '')
  return log
}

/** Copies the sidecars ST keeps next to a chat (`<chat>.jsonl.worlds.json`); a missing sidecar is skipped. */
export const copyChatSidecars = async (
  ctx: TavernContext,
  character: string,
  sourceChatId: string,
  targetChatId: string
): Promise<void> => {
  const sourceBase = chatFilePath(ctx, character, sourceChatId)
  const targetBase = chatFilePath(ctx, character, targetChatId)
  for (const sidecar of CHAT_SIDECARS) {
    const bytes = await readOptional(ctx.fs, `${sourceBase}${sidecar}`)
    if (bytes !== null) {
      await ctx.writer.write(`${targetBase}${sidecar}`, bytes)
    }
  }
}

/** Extras of a written swipe (`swipe_info[i].extra`) and of its message (`extra`). */
export interface SwipeExtras {
  readonly swipe: Readonly<Record<string, unknown>>
  readonly message: Readonly<Record<string, unknown>>
}

/** What a generation writes next to the text it produced. */
export interface SwipeWrite {
  readonly sendDate: string
  /** Extras derived from the text that ends up stored, so a token estimate sees the final text. */
  readonly extrasOf: (storedText: string) => SwipeExtras
  /** Header fields written in the same compare-and-swap as the message. */
  readonly metadata: Readonly<Record<string, unknown>>
  /**
   * Header fields derived from the log the write lands on; when present it wins
   * over `metadata` and runs again on every CAS retry, so a settlement reads the
   * variables a concurrent tool wrote instead of the ones the request started
   * with. It receives the log after the message mutation.
   */
  readonly metadataOf?: (log: ChatLogIR) => Readonly<Record<string, unknown>>
  /**
   * Name of an assistant message this write opens; omitted uses the header's
   * character name. A group reply names the member that produced it. A write
   * that lands as a swipe of an existing message keeps that message's name.
   */
  readonly messageName?: string
}

const NO_EXTRAS: SwipeExtras = { swipe: {}, message: {} }

/** A write that records nothing beyond the text and its date. */
export const plainSwipeWrite = (sendDate: string): SwipeWrite => ({
  sendDate,
  extrasOf: () => NO_EXTRAS,
  metadata: {},
})

/** The message pointing at `swipes[swipeIndex]`, with that swipe's record and the message extra filled in. */
const withSwipe = (
  message: ChatMessage,
  swipes: readonly string[],
  swipeIndex: number,
  write: SwipeWrite
): ChatMessage => {
  const text = swipes[swipeIndex] ?? message.mes
  const extras = write.extrasOf(text)
  const swipeInfo = alignedSwipeInfo(swipes, message.swipe_info)
  swipeInfo[swipeIndex] = {
    ...(swipeInfo[swipeIndex] ?? {}),
    send_date: write.sendDate,
    extra: { ...extras.swipe },
  }
  return withExtra(
    { ...message, mes: text, swipe_id: swipeIndex, swipes: [...swipes], swipe_info: swipeInfo },
    extras.message
  )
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
  text: string,
  write: SwipeWrite
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const last = log.messages.at(-1)
    if (last !== undefined && last.is_user !== true && last.is_system !== true) {
      const swipes = [...(swipePoolOf(last) ?? [last.mes]), text]
      const appended = withSwipe(last, swipes, swipes.length - 1, write)
      const next = withMessage(log, log.messages.length - 1, appended)
      return withMetadata(next, writeMetadata(next, write))
    }
    const message: ChatMessage = {
      name: write.messageName ?? log.header.character_name,
      is_user: false,
      is_system: false,
      send_date: write.sendDate,
      mes: text,
    }
    const next = { ...log, messages: [...log.messages, withSwipe(message, [text], 0, write)] }
    return withMetadata(next, writeMetadata(next, write))
  })

/**
 * Open a new assistant message at the end of the chat, whatever the last
 * message is. A trigger (`/trigger`, `/send`) answers the chat as it stands and
 * must not fold its reply into the swipes of the reply before it.
 */
export const appendAssistantMessage = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  text: string,
  write: SwipeWrite
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const message: ChatMessage = {
      name: write.messageName ?? log.header.character_name,
      is_user: false,
      is_system: false,
      send_date: write.sendDate,
      mes: text,
    }
    const next = { ...log, messages: [...log.messages, withSwipe(message, [text], 0, write)] }
    return withMetadata(next, writeMetadata(next, write))
  })

/** Appends a message written in the user's voice; it carries a swipe pool like an assistant message. */
export const appendUserSwipe = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  userName: string,
  text: string,
  write: SwipeWrite
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const message: ChatMessage = {
      name: userName,
      is_user: true,
      is_system: false,
      send_date: write.sendDate,
      mes: text,
    }
    const next = { ...log, messages: [...log.messages, withSwipe(message, [text], 0, write)] }
    return withMetadata(next, writeMetadata(next, write))
  })

/** Extends the selected swipe of the last assistant message with more of its text. */
export const continueAssistantMessage = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  text: string,
  write: SwipeWrite
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const last = log.messages.at(-1)
    if (last === undefined || last.is_user === true || last.is_system === true) {
      throw new ChatActionError(
        'continue-target-missing',
        'continuing requires the last message to be an assistant message'
      )
    }
    const pool = swipePoolOf(last) ?? []
    const merged = last.mes + text
    const selected = selectedSwipeOf(last, pool)
    const swipes = selected === null ? [...pool, merged] : pool.map((swipe, index) => (index === selected ? merged : swipe))
    const continued = withSwipe({ ...last, swipes }, swipes, selected ?? swipes.length - 1, write)
    const next = withMessage(log, log.messages.length - 1, continued)
    return withMetadata(next, writeMetadata(next, write))
  })

/** Point a message at one of its swipes; `mes` follows the chosen swipe. */
export const selectSwipe = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number,
  swipeIndex: number
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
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
    return withMessage(log, messageIndex, { ...message, mes, swipe_id: swipeIndex })
  })

/** Moves the last message `delta` swipes forward, wrapping around; null when it has fewer than two swipes. */
export const swipeLastMessage = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  delta: number
): Promise<ChatLogIR | null> => {
  const log = await readChat(ctx, character, chatId)
  const last = log.messages.at(-1)
  const pool = last === undefined ? null : swipePoolOf(last)
  if (last === undefined || pool === null || pool.length < 2) {
    return null
  }
  const current = selectedSwipeOf(last, pool) ?? 0
  const next = ((current + delta) % pool.length + pool.length) % pool.length
  return selectSwipe(ctx, character, chatId, log.messages.length - 1, next)
}

/**
 * Replaces the text of one swipe; `swipeIndex: null` edits the selected swipe.
 * `mes` follows the edit when the edited swipe is the selected one.
 */
export const editMessage = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number,
  text: string,
  swipeIndex: number | null
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const message = requireMessage(log, messageIndex)
    const pool = swipePoolOf(message)
    if (pool === null) {
      if (swipeIndex !== null && swipeIndex !== 0) {
        throw new ChatActionError(
          'swipe-index-out-of-range',
          `message ${messageIndex} has a single swipe; swipe index ${swipeIndex} is out of range (0..0)`
        )
      }
      return withMessage(log, messageIndex, { ...message, mes: text })
    }
    const selected = selectedSwipeOf(message, pool) ?? 0
    const target = swipeIndex ?? selected
    if (target < 0 || target >= pool.length) {
      throw new ChatActionError(
        'swipe-index-out-of-range',
        `swipe index ${target} is out of range (0..${pool.length - 1})`
      )
    }
    const swipes = pool.map((swipe, index) => (index === target ? text : swipe))
    return withMessage(log, messageIndex, {
      ...message,
      swipes,
      ...(target === selected ? { mes: text } : {}),
    })
  })

/** Hides or reveals one message. A hidden message stays in the chat but leaves the request. */
export const setMessageHidden = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number,
  hidden: boolean
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const message = requireMessage(log, messageIndex)
    return withMessage(log, messageIndex, withHidden(message, hidden))
  })

/** Hides or reveals the closed range `[from, to]`; negative indices count from the end. */
export const setMessageRangeHidden = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  from: number,
  to: number,
  hidden: boolean
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const { start, end } = messageRange(log.messages.length, from, to)
    return {
      header: log.header,
      messages: log.messages.map((message, index) =>
        index >= start && index < end ? withHidden(message, hidden) : message
      ),
    }
  })

/** Moves one message one step up (-1) or down (1); the ends of the chat are refused. */
export const moveMessage = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number,
  delta: -1 | 1
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    requireMessage(log, messageIndex)
    const target = messageIndex + delta
    if (target < 0 || target >= log.messages.length) {
      throw new ChatActionError(
        'move-out-of-range',
        `message ${messageIndex} cannot move ${delta < 0 ? 'up' : 'down'}: it is already the ${delta < 0 ? 'first' : 'last'} message`
      )
    }
    return { header: log.header, messages: movedTo(log.messages, messageIndex, target) }
  })

/** Moves the message at `from` so it lands at `to`; negative indices count from the end and the target is clamped. */
export const moveMessageTo = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  from: number,
  to: number
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const total = log.messages.length
    const start = from < 0 ? total + from : from
    if (!Number.isSafeInteger(start) || start < 0 || start >= total) {
      throw new ChatActionError(
        'message-index-out-of-range',
        `message index ${from} is out of range (the chat has ${total} messages)`
      )
    }
    const rawTarget = to < 0 ? total + to : to
    const target = Math.min(Math.max(rawTarget, 0), total - 1)
    return { header: log.header, messages: movedTo(log.messages, start, target) }
  })

/**
 * Rotates the closed range `[begin, end]` around `middle`: the slice from
 * `middle` to `end` comes first, then the slice from `begin` to before
 * `middle`. Negative indices count from the end.
 */
export const rotateMessages = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  begin: number,
  middle: number,
  end: number
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const { start, end: stop } = messageRange(log.messages.length, begin, end)
    const split = middle < 0 ? log.messages.length + middle : middle
    if (!Number.isSafeInteger(split) || split < start || split > stop) {
      throw new ChatActionError(
        'rotate-out-of-range',
        `rotation middle ${middle} must be inside the selected range ${begin}..${end}`
      )
    }
    const range = log.messages.slice(start, stop)
    const cut = split - start
    const rotated = [...range.slice(cut), ...range.slice(0, cut)]
    return {
      header: log.header,
      messages: [...log.messages.slice(0, start), ...rotated, ...log.messages.slice(stop)],
    }
  })

/** Removes the closed range `[from, to]`; negative indices count from the end. */
export const cutMessages = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  from: number,
  to: number
): Promise<ChatLogIR> =>
  mutateChatLog(ctx, character, chatId, (log) => {
    const { start, end } = messageRange(log.messages.length, from, to)
    return {
      header: log.header,
      messages: log.messages.filter((_message, index) => index < start || index >= end),
    }
  })

/**
 * Copy messages `0..messageIndex` into a new chat id that links back to this
 * one through `chat_metadata.checkpoint_parent`. The target is create-only: an
 * existing file is a conflict, never an overwrite.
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
  await createChatFrom(ctx, character, targetId, log)
  await copyChatSidecars(ctx, character, sourceId, targetId)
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
  mutateChatLog(ctx, character, chatId, (log) => {
    if (log.messages.length === 1 && messageIndex === 0) {
      throw new ChatActionError('delete-greeting', 'cannot delete the only message in a chat')
    }
    requireMessage(log, messageIndex)
    return {
      header: log.header,
      messages: log.messages.filter((_message, index) => index !== messageIndex),
    }
  })

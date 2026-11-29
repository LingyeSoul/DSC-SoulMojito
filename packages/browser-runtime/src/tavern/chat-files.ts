/**
 * Whole-chat file operations on top of the chat actions: branches, checkpoints,
 * duplicates, imports and the display title.
 */

import type { CharacterCardIR, ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import {
  ChatFormatError,
  chatIdOf,
  chatStem,
  freeChatId,
  parseImportedChatLog,
  toCheckpoint,
  toDuplicate,
} from '@dsh-soulmojito/format'
import { readRevision } from '../store/chat.js'
import { chatStoragePath, deleteChat, getGroup, listChatIds, readCharacter, readChat } from './store.js'
import type { TavernContext } from './store.js'
import { branchChat, createChatFrom } from './chat-actions.js'
import { mutateChatMetadata } from './metadata.js'

export const MAX_CHAT_TITLE_LENGTH = 80

/** The title a chat shows above its messages: trimmed and at most 80 characters. Empty returns it to its date title. */
export const normalizeChatTitle = (title: string): string => {
  const trimmed = title.trim()
  if (trimmed.length > MAX_CHAT_TITLE_LENGTH) {
    throw new Error(
      `The chat title is ${String(trimmed.length)} characters long; at most ${String(MAX_CHAT_TITLE_LENGTH)} are allowed`
    )
  }
  return trimmed
}

/** Sets the display title stored in `chat_metadata.chat_title`; an empty title deletes the key. */
export const renameChatTitle = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  title: string
): Promise<ChatLogIR> => {
  const normalized = normalizeChatTitle(title)
  return mutateChatMetadata(ctx, character, chatId, (metadata) => {
    const next: Record<string, unknown> = { ...metadata }
    if (normalized === '') {
      Reflect.deleteProperty(next, 'chat_title')
    } else {
      next['chat_title'] = normalized
    }
    return next
  })
}

/** Removes a chat and its sidecars; a chat that does not exist is an error, not a silent success. */
export const removeChat = async (ctx: TavernContext, character: string, chatId: string): Promise<void> => {
  const { bytes } = await readRevision(ctx.fs, chatStoragePath(ctx, character, chatId))
  if (bytes === null) {
    throw new Error(`Chat not found: ${chatId}`)
  }
  await deleteChat(ctx, character, chatId)
}

/** The first free `${stem} - ${label} N` id under a character. */
const nextChatId = async (ctx: TavernContext, character: string, stem: string, label: string): Promise<string> =>
  freeChatId(await listChatIds(ctx, character), stem, label)

/**
 * The chat with its opening message carrying every greeting of the card as a
 * swipe, the one the chat was created with selected. Switching the greeting
 * later only moves `swipe_id`.
 */
export const withGreetingPool = (
  log: ChatLogIR,
  card: CharacterCardIR,
  greetingIndex: number
): ChatLogIR => {
  const opening = log.messages[0]
  if (opening === undefined) {
    throw new Error('The chat has no opening message')
  }
  const swipes = [card.data.firstMes, ...card.data.alternateGreetings]
  const selected = swipes[greetingIndex]
  if (selected === undefined) {
    throw new Error(`Greeting index ${String(greetingIndex)} is out of range for ${card.data.name}`)
  }
  const message: ChatMessage = {
    ...opening,
    mes: selected,
    swipe_id: greetingIndex,
    swipes,
    swipe_info: swipes.map(() => ({})),
  }
  return { ...log, messages: [message, ...log.messages.slice(1)] }
}

export interface NewChat {
  readonly chatId: string
  readonly log: ChatLogIR
}

/** Copies `0..messageIndex` into a new `${stem} - branch N` chat that links back to this one. */
export const branchLatestChat = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number,
  stem: string
): Promise<NewChat> => {
  const target = await nextChatId(ctx, character, stem, 'branch')
  const log = await branchChat(ctx, character, chatId, target, messageIndex)
  return { chatId: target, log }
}

/** Copies `0..messageIndex` (the whole chat for null) into a new `${stem} - checkpoint N` chat that records its parent. */
export const checkpointChat = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  messageIndex: number | null
): Promise<NewChat> => {
  const source = await readChat(ctx, character, chatId)
  const parentId = chatIdOf(chatId)
  const target = await nextChatId(ctx, character, chatStem(parentId), 'checkpoint')
  const parent = { character, chatId: parentId }
  const { log } =
    messageIndex === null ? toCheckpoint(source, parent) : toCheckpoint(source, parent, messageIndex)
  await createChatFrom(ctx, character, target, log)
  return { chatId: target, log }
}

/** Copies the whole chat into a new `${stem} - copy N` chat; the copy is not a branch and carries no branch link. */
export const duplicateChat = async (
  ctx: TavernContext,
  character: string,
  chatId: string
): Promise<NewChat> => {
  const source = await readChat(ctx, character, chatId)
  const target = await nextChatId(ctx, character, chatStem(chatIdOf(chatId)), 'copy')
  const log = toDuplicate(source)
  await createChatFrom(ctx, character, target, log)
  return { chatId: target, log }
}

const parseImported = (text: string): ChatLogIR => {
  try {
    return parseImportedChatLog(text)
  } catch (error) {
    if (error instanceof ChatFormatError) {
      throw new Error(`chat.import: the file is not a valid chat log: ${error.message}`, { cause: error })
    }
    throw error
  }
}

/**
 * Stores an exported chat log under the character it belongs to. The header
 * must name that character: a log written for another character is refused, and
 * so is one that names none, instead of being filed under the wrong card.
 */
export const importChat = async (
  ctx: TavernContext,
  character: string,
  text: string
): Promise<NewChat> => {
  // A group owns chats under its own name and has no card; only a plain
  // character target has to exist as one.
  if ((await getGroup(ctx, character)) === null) {
    await readCharacter(ctx, character)
  }
  const log = parseImported(text)
  const headerName = log.header.character_name
  if (headerName === undefined) {
    throw new Error(`chat.import: the chat header names no character; it cannot be filed under "${character}"`)
  }
  if (headerName !== character) {
    throw new Error(
      `chat.import: the chat is for character "${headerName}" but was imported into "${character}"`
    )
  }
  const target = await nextChatId(ctx, character, chatStem(character), 'imported')
  await createChatFrom(ctx, character, target, log)
  return { chatId: target, log }
}

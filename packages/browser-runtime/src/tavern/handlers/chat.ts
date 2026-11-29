/**
 * Chat handlers that do not generate: creating, listing, reading and mutating
 * chats. Message mutations live in `message.ts`; generation in `generation.ts`.
 */

import { serializeChatLog } from '@dsh-soulmojito/format'
import { applyGreetingSwipe, chatStem } from '@dsh-soulmojito/format'
import type { ChatSummaryView, TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { array, bytes, decode, integer, nonEmptyString, object, string } from '../../protocol/decode.js'
import { readRevision } from '../../store/chat.js'
import { mutateChatLog, selectSwipe } from '../chat-actions.js'
import {
  branchLatestChat,
  checkpointChat,
  duplicateChat,
  importChat,
  removeChat,
  renameChatTitle,
  withGreetingPool,
} from '../chat-files.js'
import { compactChat } from '../compaction.js'
import { DEFAULT_PRESET_NAME } from '../default-preset.js'
import { abortGeneration } from '../generation-runs.js'
import { mutateChatMetadata } from '../metadata.js'
import { applyChatNotes, chatNotesSchema, validateChatNotes } from '../notes.js'
import {
  chatStoragePath,
  createChat,
  createChatId,
  isMissing,
  listChatIds,
  readChat,
  readCharacter,
  readPreset,
  saveChat,
} from '../store.js'
import type { TavernContext } from '../store.js'
import { readTavernState } from '../state.js'
import type { TavernHandlerTable } from './context.js'
import { storedChatSummary, storedChatView } from './project.js'
import { characterChatSchema, chatListSchema, messageSchema, providerSchema } from './schemas.js'

const chatCreateSchema: Decoder<TavernParams<'chat.create'>> = object({
  character: nonEmptyString,
  greetingIndex: integer(0, null),
  preset: string,
  worlds: array(string),
})

const swipeSchema: Decoder<TavernParams<'chat.swipe'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  messageIndex: integer(0, null),
  swipeIndex: integer(0, null),
})

const renameSchema: Decoder<TavernParams<'chat.rename'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  title: string,
})

const importSchema: Decoder<TavernParams<'chat.import'>> = object({
  character: nonEmptyString,
  bytes,
})

const greetingSchema: Decoder<TavernParams<'chat.greeting'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  swipeIndex: integer(0, null),
})

const notesSchema: Decoder<TavernParams<'chat.notes'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  notes: chatNotesSchema,
})

const worldsSchema: Decoder<TavernParams<'chat.worlds'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  worlds: array(string),
})

const presetSchema: Decoder<TavernParams<'chat.preset'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  preset: string,
})

const compactSchema: Decoder<TavernParams<'chat.compact'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  provider: providerSchema,
  keepRecent: integer(1, null),
  maxTokens: integer(1, null),
})

const abortSchema: Decoder<TavernParams<'chat.abort'>> = object({ runId: nonEmptyString })

const encoder = new TextEncoder()
const utf8 = new TextDecoder('utf-8', { fatal: true })

/** The chat log a client uploaded, as text; bytes that are not UTF-8 are refused before anything is parsed. */
const decodeChatBytes = (uploaded: Uint8Array): string => {
  try {
    return utf8.decode(uploaded)
  } catch (error) {
    throw new Error('chat.import: the file is not UTF-8 text', { cause: error })
  }
}

/** The metadata with the pinned world list replaced; an empty list removes the pin so the chat follows the workspace selection. */
const withChatWorlds = (metadata: Readonly<Record<string, unknown>>, worlds: readonly string[]): Record<string, unknown> => {
  const next: Record<string, unknown> = { ...metadata }
  // The single-world key of older builds must not speak for the chat once a list is set.
  Reflect.deleteProperty(next, 'world')
  if (worlds.length === 0) {
    Reflect.deleteProperty(next, 'worlds')
  } else {
    next['worlds'] = [...worlds]
  }
  return next
}

/** Checks that a preset exists before a chat is pointed at it; a missing one is named, not left to fail at generation. */
const requirePreset = async (ctx: TavernContext, name: string): Promise<void> => {
  try {
    await readPreset(ctx, name)
  } catch (error) {
    if (isMissing(error)) {
      throw new Error(`Preset not found: ${name}`)
    }
    throw error
  }
}

export const chatHandlers: TavernHandlerTable = {
  'chat.create': async (ctx, params, deps) => {
    const { character, greetingIndex, preset, worlds } = decode(params, chatCreateSchema, 'chat.create.params')
    const state = await readTavernState(ctx)
    const { card } = await readCharacter(ctx, character)
    const chatId = createChatId(character, new Date())
    const created = await createChat(ctx, {
      character,
      chatId,
      userName: state.userName,
      preset: preset === '' ? DEFAULT_PRESET_NAME : preset,
      worlds,
      greetingIndex,
    })
    // The store seeds the opening message with the chosen greeting alone; the
    // chat keeps every greeting of the card so the transcript can switch.
    const { revision } = await readRevision(ctx.fs, chatStoragePath(ctx, character, chatId))
    const log = withGreetingPool(created, card, greetingIndex)
    await saveChat(ctx, character, chatId, log, revision)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.list': async (ctx, params) => {
    const { character } = decode(params, chatListSchema, 'chat.list.params')
    const summaries: ChatSummaryView[] = []
    for (const chatId of await listChatIds(ctx, character)) {
      summaries.push(await storedChatSummary(ctx, character, chatId, await readChat(ctx, character, chatId)))
    }
    return summaries
  },
  'chat.read': async (ctx, params, deps) => {
    const { character, chatId } = decode(params, characterChatSchema, 'chat.read.params')
    return storedChatView(deps.logger, ctx, character, chatId, await readChat(ctx, character, chatId))
  },
  'chat.rename': async (ctx, params) => {
    const { character, chatId, title } = decode(params, renameSchema, 'chat.rename.params')
    const log = await renameChatTitle(ctx, character, chatId, title)
    return storedChatSummary(ctx, character, chatId, log)
  },
  'chat.delete': async (ctx, params) => {
    const { character, chatId } = decode(params, characterChatSchema, 'chat.delete.params')
    await removeChat(ctx, character, chatId)
    return null
  },
  'chat.duplicate': async (ctx, params) => {
    const { character, chatId } = decode(params, characterChatSchema, 'chat.duplicate.params')
    const copy = await duplicateChat(ctx, character, chatId)
    return storedChatSummary(ctx, character, copy.chatId, copy.log)
  },
  'chat.branch': async (ctx, params) => {
    const { character, chatId, messageIndex } = decode(params, messageSchema, 'chat.branch.params')
    const branch = await branchLatestChat(ctx, character, chatId, messageIndex, chatStem(chatId))
    return storedChatSummary(ctx, character, branch.chatId, branch.log)
  },
  'chat.checkpoint': async (ctx, params) => {
    const { character, chatId } = decode(params, characterChatSchema, 'chat.checkpoint.params')
    const checkpoint = await checkpointChat(ctx, character, chatId, null)
    return storedChatSummary(ctx, character, checkpoint.chatId, checkpoint.log)
  },
  'chat.export': async (ctx, params) => {
    const { character, chatId } = decode(params, characterChatSchema, 'chat.export.params')
    const log = await readChat(ctx, character, chatId)
    return { fileName: chatId, bytes: encoder.encode(serializeChatLog(log)) }
  },
  'chat.import': async (ctx, params) => {
    const { character, bytes: uploaded } = decode(params, importSchema, 'chat.import.params')
    const imported = await importChat(ctx, character, decodeChatBytes(uploaded))
    return storedChatSummary(ctx, character, imported.chatId, imported.log)
  },
  'chat.greeting': async (ctx, params, deps) => {
    const { character, chatId, swipeIndex } = decode(params, greetingSchema, 'chat.greeting.params')
    const log = await mutateChatLog(ctx, character, chatId, (current) => applyGreetingSwipe(current, swipeIndex).log)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.notes': async (ctx, params, deps) => {
    const { character, chatId, notes } = decode(params, notesSchema, 'chat.notes.params')
    const validated = validateChatNotes(notes)
    const log = await mutateChatMetadata(ctx, character, chatId, (metadata) => applyChatNotes(metadata, validated))
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.worlds': async (ctx, params, deps) => {
    const { character, chatId, worlds } = decode(params, worldsSchema, 'chat.worlds.params')
    const log = await mutateChatMetadata(ctx, character, chatId, (metadata) => withChatWorlds(metadata, worlds))
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.preset': async (ctx, params, deps) => {
    const { character, chatId, preset } = decode(params, presetSchema, 'chat.preset.params')
    // An empty name releases the pin: the chat then follows the global selection again.
    if (preset !== '') {
      await requirePreset(ctx, preset)
    }
    const log = await mutateChatMetadata(ctx, character, chatId, (metadata) => ({ ...metadata, preset }))
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.compact': async (ctx, params, deps) => {
    const { character, chatId, provider, keepRecent, maxTokens } = decode(
      params,
      compactSchema,
      'chat.compact.params'
    )
    const result = await compactChat({ ctx, character, chatId, provider, keepRecent, maxTokens })
    return {
      summary: result.summary,
      dropped: result.dropped,
      chat: await storedChatView(deps.logger, ctx, character, chatId, result.log),
    }
  },
  'chat.swipe': async (ctx, params, deps) => {
    const { character, chatId, messageIndex, swipeIndex } = decode(params, swipeSchema, 'chat.swipe.params')
    const log = await selectSwipe(ctx, character, chatId, messageIndex, swipeIndex)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.abort': async (_ctx, params) => {
    abortGeneration(decode(params, abortSchema, 'chat.abort.params').runId)
    return null
  },
}

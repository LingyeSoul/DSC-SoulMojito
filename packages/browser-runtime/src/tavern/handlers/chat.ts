/**
 * Chat handlers that do not generate: creating, listing, reading and mutating
 * chats. Message mutations live in `message.ts`; generation in `generation.ts`.
 */

import { serializeChatLog } from '@dsh-soulmojito/format'
import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { applyGreetingSwipe, chatStem, freeChatId } from '@dsh-soulmojito/format'
import type { ChatMemoryView, ChatSummaryView, MvuJsonValue, TavernParams } from '@dsc/contracts'
import { isMvuJsonValue, isRecord } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import {
  array,
  boolean,
  bytes,
  decode,
  integer,
  nonEmptyString,
  number,
  object,
  record,
  string,
} from '../../protocol/decode.js'
import { DecodeError } from '../../protocol/decode.js'
import { readRevision } from '../../store/chat.js'
import { createChatFrom, mutateChatLog, selectSwipe } from '../chat-actions.js'
import { withChatVariables } from '../chat-variables.js'
import { cardDeclaresMvu, seedMvuVariables } from '../mvu.js'
import { renderSandboxedTemplate } from '../../template/runtime.js'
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
import { DATA_BANK_CHAT_ATTACH_MAX } from '../data-bank-core.js'
import { listDataBank } from '../data-bank-store.js'
import { DEFAULT_PRESET_NAME } from '../default-preset.js'
import { abortGeneration } from '../generation-runs.js'
import { mutateChatMetadata } from '../metadata.js'
import { applyChatNotes, chatNotesSchema, validateChatNotes } from '../notes.js'
import {
  chatStoragePath,
  createChat,
  createChatId,
  getGroup,
  isMissing,
  listChatIds,
  putGroup,
  readChat,
  readCharacter,
  readGroup,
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

const groupChatCreateSchema: Decoder<TavernParams<'chat.createGroup'>> = object({
  group: nonEmptyString,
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

const agentModeSchema: Decoder<TavernParams<'chat.agentMode'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  enabled: boolean,
})

const variableValueSchema: Decoder<MvuJsonValue> = {
  read: (input, path) => {
    if (!isMvuJsonValue(input)) {
      throw new DecodeError(path, 'a JSON value')
    }
    return input
  },
}

const variablesSchema: Decoder<TavernParams<'chat.variables'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  variables: record(variableValueSchema),
})

const memorySchema: Decoder<ChatMemoryView> = object({
  id: nonEmptyString,
  text: nonEmptyString,
  createdAt: nonEmptyString,
})

const memoriesSchema: Decoder<TavernParams<'chat.memories'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  memories: array(memorySchema),
})

const dataBankIdsSchema: Decoder<TavernParams<'chat.dataBank'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  ids: array(nonEmptyString),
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

/** Blank names are refused: a variable no macro can address is a typo, not data. */
const validateChatVariables = (
  variables: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const next: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(variables)) {
    if (name.trim() === '') {
      throw new Error('chat.variables: a variable name must not be blank')
    }
    next[name] = value
  }
  return next
}

/** Duplicate ids and unreadable timestamps are refused; the stored shape is what `memory_write` writes. */
const validateChatMemories = (memories: readonly ChatMemoryView[]): readonly ChatMemoryView[] => {
  const seen = new Set<string>()
  return memories.map((memory) => {
    if (seen.has(memory.id)) {
      throw new Error(`chat.memories: duplicate memory id ${memory.id}`)
    }
    seen.add(memory.id)
    if (Number.isNaN(Date.parse(memory.createdAt))) {
      throw new Error(`chat.memories: memory ${memory.id} has an unreadable createdAt`)
    }
    return { id: memory.id, text: memory.text, createdAt: memory.createdAt }
  })
}

/** Every attached id must name a stored file; duplicates collapse and the kept list is capped. */
const validateDataBankIds = async (
  ctx: TavernContext,
  ids: readonly string[]
): Promise<readonly string[]> => {
  const stored = new Set((await listDataBank(ctx)).map((file) => file.id))
  const unique = [...new Set(ids)]
  for (const id of unique) {
    if (!stored.has(id)) {
      throw new Error(`Data bank file not found: ${id}`)
    }
  }
  return unique.slice(0, DATA_BANK_CHAT_ATTACH_MAX)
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
      agentMode: state.defaultAgentMode,
    })
    // The store seeds the opening message with the chosen greeting alone; the
    // chat keeps every greeting of the card so the transcript can switch.
    const { revision } = await readRevision(ctx.fs, chatStoragePath(ctx, character, chatId))
    const withPool = withGreetingPool(created, card, greetingIndex)
    const agentTavern = card.data.extensions['agentTavern']
    const initial = isRecord(agentTavern) && isRecord(agentTavern['initialVariables'])
      ? structuredClone(agentTavern['initialVariables'])
      : {}
    const seeded = cardDeclaresMvu(card) ? seedMvuVariables(initial) : initial
    const log = Object.keys(seeded).length === 0
      ? withPool
      : {
          ...withPool,
          header: {
            ...withPool.header,
            chat_metadata: { ...withPool.header.chat_metadata, variables: seeded },
          },
        }
    await saveChat(ctx, character, chatId, log, revision)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.createGroup': async (ctx, params, deps) => {
    const { group, preset, worlds } = decode(params, groupChatCreateSchema, 'chat.createGroup.params')
    const definition = await readGroup(ctx, group)
    const now = new Date().toISOString()
    const opening: ChatMessage[] = []
    for (const member of definition.members) {
      if (definition.disabledMembers.includes(member)) {
        continue
      }
      const { card } = await readCharacter(ctx, member)
      const greeting = card.data.groupOnlyGreetings?.[0]
      if (typeof greeting !== 'string' || greeting.trim() === '') {
        continue
      }
      opening.push({
        name: member,
        is_user: false,
        is_system: false,
        send_date: now,
        mes: greeting,
        swipe_id: 0,
        swipes: [greeting],
      })
    }
    const state = await readTavernState(ctx)
    // Two group chats opened in the same millisecond would share the timestamp
    // id; the second one takes the next free numbered name instead.
    const taken = await listChatIds(ctx, definition.name)
    const preferred = createChatId(definition.name, new Date())
    const chatId = taken.includes(preferred)
      ? freeChatId(taken, chatStem(definition.name), 'group')
      : preferred
    const log: ChatLogIR = {
      header: {
        user_name: state.userName,
        character_name: definition.name,
        chat_metadata: {
          preset: preset === '' ? DEFAULT_PRESET_NAME : preset,
          ...(worlds.length === 0 ? {} : { worlds: [...worlds] }),
          timedWorldInfo: {},
          ...(state.defaultAgentMode ? { agent_mode: true } : {}),
          group: {
            members: [...definition.members],
            disabledMembers: [...definition.disabledMembers],
          },
        },
      },
      messages: opening,
    }
    await createChatFrom(ctx, definition.name, chatId, log)
    // The definition points at the chat it last opened, as ST stores it; a
    // group deleted between the two writes simply keeps no pointer.
    const current = await getGroup(ctx, definition.name)
    if (current !== null) {
      await putGroup(ctx, {
        ...current,
        chatId,
        chats: [...current.chats.filter((entry) => entry !== chatId), chatId],
      })
    }
    return storedChatView(deps.logger, ctx, definition.name, chatId, log)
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
  'chat.status': async (ctx, params) => {
    const { character, chatId } = decode(params, characterChatSchema, 'chat.status.params')
    const { card } = await readCharacter(ctx, character)
    const agentTavern = card.data.extensions['agentTavern']
    const template = isRecord(agentTavern) && typeof agentTavern['statusTemplate'] === 'string'
      ? agentTavern['statusTemplate'].trim()
      : ''
    if (template === '') {
      return { html: null, error: null }
    }
    const log = await readChat(ctx, character, chatId)
    const state = await readTavernState(ctx)
    const stored = isRecord(log.header.chat_metadata['variables'])
      ? structuredClone(log.header.chat_metadata['variables'])
      : {}
    Reflect.deleteProperty(stored, '$schema')
    Reflect.deleteProperty(stored, '$rules')
    try {
      const rendered = await renderSandboxedTemplate({
        code: template,
        where: 'status template',
        values: {
          char: card.data.name,
          user: state.userName,
          character: card.data,
          status: stored['status'] ?? stored['stat_data'] ?? {},
          stat_data: stored['stat_data'] ?? {},
        },
        variables: stored,
        globalVariables: isRecord(state.scriptGlobals) ? state.scriptGlobals : {},
        worlds: [],
        presets: [],
        character: card.data,
        characterName: card.data.name,
        allowWrites: false,
      })
      return { html: rendered.text, error: null }
    } catch (error) {
      return {
        html: null,
        error: error instanceof Error ? error.message : String(error),
      }
    }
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
  'chat.agentMode': async (ctx, params, deps) => {
    const { character, chatId, enabled } = decode(params, agentModeSchema, 'chat.agentMode.params')
    const log = await mutateChatMetadata(ctx, character, chatId, (metadata) => ({
      ...metadata,
      agent_mode: enabled,
    }))
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.variables': async (ctx, params, deps) => {
    const { character, chatId, variables } = decode(params, variablesSchema, 'chat.variables.params')
    const log = await mutateChatMetadata(ctx, character, chatId, (metadata) =>
      withChatVariables(metadata, validateChatVariables(variables))
    )
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.dataBank': async (ctx, params, deps) => {
    const { character, chatId, ids } = decode(params, dataBankIdsSchema, 'chat.dataBank.params')
    const attached = await validateDataBankIds(ctx, ids)
    const log = await mutateChatMetadata(ctx, character, chatId, (metadata) => {
      const next: Record<string, unknown> = { ...metadata }
      if (attached.length === 0) {
        // An empty attachment is the absence of the key, not an empty list.
        Reflect.deleteProperty(next, 'dataBankIds')
      } else {
        next['dataBankIds'] = [...attached]
      }
      return next
    })
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.memories': async (ctx, params, deps) => {
    const { character, chatId, memories } = decode(params, memoriesSchema, 'chat.memories.params')
    const validated = validateChatMemories(memories)
    const log = await mutateChatMetadata(ctx, character, chatId, (metadata) => ({
      ...metadata,
      memories: [...validated],
    }))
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

import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { parseChatLog, serializePreset } from '@dsh-soulmojito/format'
import type {
  AgentProvider,
  TavernChatEvent,
  TavernRpcRequest,
  WorkerToMain,
} from '@dsc/contracts'
import { isRecord } from '@dsc/contracts'
import { RevisionConflictError } from '../fs/atomic.js'
import { readRevision } from '../store/chat.js'
import { appendAssistantSwipe, selectSwipe } from './chat-actions.js'
import { compactChat } from './compaction.js'
import { createBrowserPluginContext } from './host-context.js'
import type { HostLogger } from './host-context.js'
import { createDefaultPreset, DEFAULT_PRESET_NAME } from './default-preset.js'
import { ChatGenerationAborted } from './generate.js'
import type { BuildRequestResult } from './prompt.js'
import { buildChatRequest } from './prompt.js'
import { buildCardScriptDocument, collectCardScripts } from './scripts.js'
import { parseAgentProvider } from '../protocol/validate.js'
import type { TavernContext } from './store.js'
import {
  appendMessage,
  chatStoragePath,
  createChat,
  ensureTavernDirs,
  exportCharacter,
  readCharacterRaw,
  exportPreset,
  exportWorld,
  importCharacter,
  importPreset,
  importWorld,
  listCharacters,
  listChats,
  listPresets,
  listWorlds,
  readCharacter,
  readChat,
  readPreset,
  readTavernState,
  readWorld,
  saveChat,
} from './store.js'
import { toCharacterView, toChatView, toPresetView, toWorldView } from './views.js'

const SAVE_ATTEMPTS = 3

export interface TavernRpcDeps {
  readonly getContext: () => Promise<TavernContext>
  readonly post: (message: WorkerToMain) => void
  readonly logger: HostLogger
}

const activeChats = new Map<string, AbortController>()

const requireRecord = (value: unknown, context: string): Record<string, unknown> => {
  if (!isRecord(value)) {
    throw new Error(`${context} must be an object`)
  }
  return { ...value }
}

const requireString = (record: Record<string, unknown>, field: string, context: string): string => {
  const value = record[field]
  if (typeof value !== 'string') {
    throw new Error(`${context}.${field} must be a string`)
  }
  return value
}

const requireNumber = (record: Record<string, unknown>, field: string, context: string): number => {
  const value = record[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${context}.${field} must be a finite number`)
  }
  return value
}

interface StorageInfo {
  readonly usage: number | null
  readonly quota: number | null
  readonly persisted: boolean
}

const readStorageInfo = async (): Promise<StorageInfo> => {
  if (typeof navigator === 'undefined' || navigator.storage === undefined) {
    return { usage: null, quota: null, persisted: false }
  }
  const estimate = await navigator.storage.estimate()
  const persisted = await navigator.storage.persisted()
  return {
    usage: estimate.usage ?? null,
    quota: estimate.quota ?? null,
    persisted,
  }
}

const ensureDefaultPreset = async (ctx: TavernContext): Promise<void> => {
  const presets = await listPresets(ctx)
  if (!presets.some((preset) => preset.name === DEFAULT_PRESET_NAME)) {
    await importPreset(ctx, DEFAULT_PRESET_NAME, serializePreset(createDefaultPreset()))
  }
}

const appendAssistant = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  text: string
): Promise<ChatLogIR> => {
  const path = chatStoragePath(ctx, character, chatId)
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
    const { bytes, revision } = await readRevision(ctx.fs, path)
    if (bytes === null) {
      throw new Error(`Chat not found: ${chatId}`)
    }
    const log = parseChatLog(new TextDecoder().decode(bytes))
    const message: ChatMessage = {
      name: log.header.character_name,
      is_user: false,
      is_system: false,
      send_date: new Date().toISOString(),
      mes: text,
      swipe_id: 0,
      swipes: [text],
    }
    const next: ChatLogIR = { header: log.header, messages: [...log.messages, message] }
    try {
      await saveChat(ctx, character, chatId, next, revision)
      return next
    } catch (error) {
      if (!(error instanceof RevisionConflictError) || attempt === SAVE_ATTEMPTS - 1) {
        throw error
      }
    }
  }
  throw new Error(`Could not append assistant message after ${SAVE_ATTEMPTS} attempts`)
}

interface GenerationParams {
  readonly runId: string
  readonly character: string
  readonly chatId: string
  readonly provider: AgentProvider
  readonly maxContextTokens: number
  readonly maxResponseTokens: number
}

const buildStoredRequest = async (
  ctx: TavernContext,
  params: GenerationParams,
  messages: ChatLogIR['messages']
): Promise<BuildRequestResult> => {
  const state = await readTavernState(ctx)
  const { card } = await readCharacter(ctx, params.character)
  const log = await readChat(ctx, params.character, params.chatId)
  const presetName =
    typeof log.header.chat_metadata['preset'] === 'string'
      ? (log.header.chat_metadata['preset'] as string)
      : state.activePreset
  const worldName =
    typeof log.header.chat_metadata['world'] === 'string'
      ? (log.header.chat_metadata['world'] as string)
      : state.activeWorld
  const preset = await readPreset(ctx, presetName === '' ? DEFAULT_PRESET_NAME : presetName)
  const worlds = worldName === '' ? [] : [await readWorld(ctx, worldName)]
  const summary =
    typeof log.header.chat_metadata['summary'] === 'string'
      ? (log.header.chat_metadata['summary'] as string)
      : ''
  const keepRecent =
    typeof log.header.chat_metadata['summaryKeepRecent'] === 'number' &&
    Number.isInteger(log.header.chat_metadata['summaryKeepRecent'])
      ? (log.header.chat_metadata['summaryKeepRecent'] as number)
      : null
  const effectiveMessages =
    summary !== '' && keepRecent !== null && keepRecent > 0
      ? messages.slice(-keepRecent)
      : messages
  return buildChatRequest({
    card,
    preset,
    worlds,
    messages: effectiveMessages,
    userName: state.userName,
    personaDescription: state.persona,
    contextSize: params.maxContextTokens,
    maxResponseTokens: params.maxResponseTokens,
    localVariables: {},
    globalVariables: {},
    ...(summary === '' ? {} : { summary }),
  })
}

const runGeneration = async (
  deps: TavernRpcDeps,
  params: GenerationParams,
  messages: ChatLogIR['messages'],
  append: (ctx: TavernContext, character: string, chatId: string, text: string) => Promise<ChatLogIR>
): Promise<void> => {
  const { runId, character, chatId } = params
  const emit = (event: TavernChatEvent): void => deps.post(event)
  const controller = new AbortController()
  activeChats.set(runId, controller)
  try {
    const ctx = await deps.getContext()
    const host = createBrowserPluginContext(ctx, deps.logger)
    const request = await buildStoredRequest(ctx, params, messages)
    host.logger.info('chat.generate.start', { runId, chatId })
    const generated = await host.llm.stream({
      provider: params.provider,
      messages: request.messages,
      sampling: request.sampling,
      signal: controller.signal,
      onDelta: (delta) => {
        emit({ type: 'tavern.chat.delta', protocol: 1, runId, chatId, delta })
      },
    })
    const updated = await append(ctx, character, chatId, generated.text)
    host.logger.info('chat.generate.finish', { runId, chatId, usage: generated.usage })
    emit({
      type: 'tavern.chat.finished',
      protocol: 1,
      runId,
      chatId,
      text: generated.text,
      usage: generated.usage,
      chat: toChatView(character, chatId, updated),
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    deps.logger.warn('chat.generate.failed', { runId, chatId, message: detail })
    if (error instanceof ChatGenerationAborted || controller.signal.aborted) {
      emit({ type: 'tavern.chat.aborted', protocol: 1, runId, chatId, reason: detail })
    } else {
      emit({ type: 'tavern.chat.failed', protocol: 1, runId, chatId, message: detail })
    }
  } finally {
    activeChats.delete(runId)
  }
}

const runChatSend = async (
  deps: TavernRpcDeps,
  params: GenerationParams,
  text: string
): Promise<void> => {
  const ctx = await deps.getContext()
  const host = createBrowserPluginContext(ctx, deps.logger)
  const state = await readTavernState(ctx)
  const { card } = await readCharacter(ctx, params.character)
  await host.sessions.append({
    character: params.character,
    chatId: params.chatId,
    text,
    isUser: true,
    isSystem: false,
    userName: state.userName,
    characterName: card.data.name,
  })
  const log = await host.sessions.read(params.character, params.chatId)
  await runGeneration(deps, params, log.messages, appendAssistant)
}

const runChatRegenerate = async (
  deps: TavernRpcDeps,
  params: GenerationParams
): Promise<void> => {
  const ctx = await deps.getContext()
  const log = await readChat(ctx, params.character, params.chatId)
  const last = log.messages.at(-1)
  if (last === undefined || last.is_user) {
    throw new Error('chat.regenerate requires the last message to be an assistant message')
  }
  await runGeneration(deps, params, log.messages.slice(0, -1), appendAssistantSwipe)
}

const appendContinuation = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  text: string
): Promise<ChatLogIR> => {
  const path = chatStoragePath(ctx, character, chatId)
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
    const { bytes, revision } = await readRevision(ctx.fs, path)
    if (bytes === null) {
      throw new Error(`Chat not found: ${chatId}`)
    }
    const log = parseChatLog(new TextDecoder().decode(bytes))
    const lastIndex = log.messages.length - 1
    const last = log.messages[lastIndex]
    if (last === undefined || last.is_user) {
      throw new Error('chat.continue requires the last message to be an assistant message')
    }
    const swipeId = last.swipe_id ?? 0
    const swipes = Array.isArray(last.swipes) && last.swipes.length > 0 ? [...last.swipes] : [last.mes]
    const extended = last.mes + text
    swipes[swipeId] = extended
    const next: ChatLogIR = {
      header: log.header,
      messages: log.messages.map((message, index) =>
        index === lastIndex ? { ...message, mes: extended, swipes, swipe_id: swipeId } : message
      ),
    }
    try {
      await saveChat(ctx, character, chatId, next, revision)
      return next
    } catch (error) {
      if (!(error instanceof RevisionConflictError) || attempt === SAVE_ATTEMPTS - 1) {
        throw error
      }
    }
  }
  throw new Error(`Could not continue chat after ${SAVE_ATTEMPTS} attempts`)
}

const runChatContinue = async (
  deps: TavernRpcDeps,
  params: GenerationParams
): Promise<void> => {
  const ctx = await deps.getContext()
  const log = await readChat(ctx, params.character, params.chatId)
  const last = log.messages.at(-1)
  if (last === undefined || last.is_user) {
    throw new Error('chat.continue requires the last message to be an assistant message')
  }
  const instruction: ChatMessage = {
    name: 'system',
    is_user: true,
    is_system: false,
    send_date: new Date().toISOString(),
    mes: 'Continue the last assistant message naturally. Do not repeat text already written.',
  }
  await runGeneration(deps, params, [...log.messages, instruction], appendContinuation)
}

const runChatImpersonate = async (
  deps: TavernRpcDeps,
  params: GenerationParams
): Promise<void> => {
  const ctx = await deps.getContext()
  const log = await readChat(ctx, params.character, params.chatId)
  const state = await readTavernState(ctx)
  const { card } = await readCharacter(ctx, params.character)
  const instruction: ChatMessage = {
    name: 'system',
    is_user: true,
    is_system: false,
    send_date: new Date().toISOString(),
    mes: `Write ${state.userName}'s next message as the user. Output only that message.`,
  }
  await runGeneration(deps, params, [...log.messages, instruction], (context, character, chatId, text) =>
    appendMessage(context, {
      character,
      chatId,
      text,
      isUser: true,
      isSystem: false,
      userName: state.userName,
      characterName: card.data.name,
    })
  )
}

const dispatch = async (
  request: TavernRpcRequest,
  deps: TavernRpcDeps
): Promise<unknown> => {
  const ctx = await deps.getContext()
  await ensureTavernDirs(ctx)
  switch (request.method) {
    case 'bootstrap': {
      await ensureDefaultPreset(ctx)
      const [state, characters, worlds, presets] = await Promise.all([
        readTavernState(ctx),
        listCharacters(ctx),
        listWorlds(ctx),
        listPresets(ctx),
      ])
      const characterViews = await Promise.all(
        characters.map(async (summary) => {
          const { card, fileName } = await readCharacter(ctx, summary.name)
          return toCharacterView(card, fileName)
        })
      )
      return {
        userName: state.userName,
        persona: state.persona,
        characters: characterViews,
        worlds: worlds.map(toWorldView),
        presets: presets.map(toPresetView),
        activeCharacter: state.activeCharacter,
        activeWorld: state.activeWorld,
        activePreset: state.activePreset,
        activeChat: state.activeChat,
        storage: await readStorageInfo(),
      }
    }
    case 'character.import': {
      const params = requireRecord(request.params, 'character.import.params')
      if (!(params['bytes'] instanceof Uint8Array)) {
        throw new Error('character.import.params.bytes must be a Uint8Array')
      }
      const summary = await importCharacter(ctx, params['bytes'])
      const { card } = await readCharacter(ctx, summary.name)
      return toCharacterView(card, summary.fileName)
    }
    case 'character.read': {
      const params = requireRecord(request.params, 'character.read.params')
      const { card, fileName } = await readCharacter(
        ctx,
        requireString(params, 'name', 'character.read.params')
      )
      return toCharacterView(card, fileName)
    }
    case 'character.export': {
      const params = requireRecord(request.params, 'character.export.params')
      return exportCharacter(ctx, requireString(params, 'name', 'character.export.params'))
    }
    case 'character.raw': {
      const params = requireRecord(request.params, 'character.raw.params')
      return readCharacterRaw(ctx, requireString(params, 'name', 'character.raw.params'))
    }
    case 'character.scripts': {
      const params = requireRecord(request.params, 'character.scripts.params')
      const { card } = await readCharacter(ctx, requireString(params, 'name', 'character.scripts.params'))
      return collectCardScripts(card, true)
    }
    case 'character.scriptDocument': {
      const params = requireRecord(request.params, 'character.scriptDocument.params')
      const name = requireString(params, 'name', 'character.scriptDocument.params')
      const scriptId = requireString(params, 'scriptId', 'character.scriptDocument.params')
      const token = requireString(params, 'token', 'character.scriptDocument.params')
      const { card } = await readCharacter(ctx, name)
      const script = collectCardScripts(card, true).scripts.find((entry) => entry.id === scriptId)
      if (script === undefined) {
        throw new Error(`Character script not found: ${scriptId}`)
      }
      return { html: buildCardScriptDocument(script, token) }
    }
    case 'world.import': {
      const params = requireRecord(request.params, 'world.import.params')
      const name = requireString(params, 'name', 'world.import.params')
      const json = requireRecord(params['json'], 'world.import.params.json')
      return toWorldView(await importWorld(ctx, name, json))
    }
    case 'world.export': {
      const params = requireRecord(request.params, 'world.export.params')
      return exportWorld(ctx, requireString(params, 'name', 'world.export.params'))
    }
    case 'preset.import': {
      const params = requireRecord(request.params, 'preset.import.params')
      const name = requireString(params, 'name', 'preset.import.params')
      const json = requireRecord(params['json'], 'preset.import.params.json')
      return toPresetView(await importPreset(ctx, name, json))
    }
    case 'preset.export': {
      const params = requireRecord(request.params, 'preset.export.params')
      return exportPreset(ctx, requireString(params, 'name', 'preset.export.params'))
    }
    case 'chat.create': {
      const params = requireRecord(request.params, 'chat.create.params')
      const state = await readTavernState(ctx)
      const character = requireString(params, 'character', 'chat.create.params')
      const chatId = requireString(params, 'chatId', 'chat.create.params')
      const preset = requireString(params, 'preset', 'chat.create.params')
      const world = requireString(params, 'world', 'chat.create.params')
      const log = await createChat(ctx, {
        character,
        chatId,
        userName: state.userName,
        preset: preset === '' ? DEFAULT_PRESET_NAME : preset,
        world,
        greetingIndex: requireNumber(params, 'greetingIndex', 'chat.create.params'),
      })
      return toChatView(character, chatId, log)
    }
    case 'chat.read': {
      const params = requireRecord(request.params, 'chat.read.params')
      const character = requireString(params, 'character', 'chat.read.params')
      const chatId = requireString(params, 'chatId', 'chat.read.params')
      return toChatView(character, chatId, await readChat(ctx, character, chatId))
    }
    case 'chat.list': {
      const params = requireRecord(request.params, 'chat.list.params')
      const character = requireString(params, 'character', 'chat.list.params')
      const summaries = await listChats(ctx, character)
      return Promise.all(
        summaries.map(async (summary) =>
          toChatView(character, summary.chatId, await readChat(ctx, character, summary.chatId))
        )
      )
    }
    case 'chat.send': {
      const params = requireRecord(request.params, 'chat.send.params')
      const runId = requireString(params, 'runId', 'chat.send.params')
      const provider = parseAgentProvider(params['provider'])
      const maxContextTokens = requireNumber(params, 'maxContextTokens', 'chat.send.params')
      const maxResponseTokens = requireNumber(params, 'maxResponseTokens', 'chat.send.params')
      const character = requireString(params, 'character', 'chat.send.params')
      const chatId = requireString(params, 'chatId', 'chat.send.params')
      const text = requireString(params, 'text', 'chat.send.params')
      if (maxContextTokens <= 0 || maxResponseTokens <= 0) {
        throw new Error('chat.send token limits must be positive')
      }
      void runChatSend(deps, {
        runId,
        character,
        chatId,
        provider,
        maxContextTokens,
        maxResponseTokens,
      }, text)
      return null
    }
    case 'chat.regenerate': {
      const params = requireRecord(request.params, 'chat.regenerate.params')
      const runId = requireString(params, 'runId', 'chat.regenerate.params')
      const provider = parseAgentProvider(params['provider'])
      const maxContextTokens = requireNumber(params, 'maxContextTokens', 'chat.regenerate.params')
      const maxResponseTokens = requireNumber(params, 'maxResponseTokens', 'chat.regenerate.params')
      const character = requireString(params, 'character', 'chat.regenerate.params')
      const chatId = requireString(params, 'chatId', 'chat.regenerate.params')
      if (maxContextTokens <= 0 || maxResponseTokens <= 0) {
        throw new Error('chat.regenerate token limits must be positive')
      }
      void runChatRegenerate(deps, {
        runId,
        character,
        chatId,
        provider,
        maxContextTokens,
        maxResponseTokens,
      })
      return null
    }
    case 'chat.continue': {
      const params = requireRecord(request.params, 'chat.continue.params')
      const runId = requireString(params, 'runId', 'chat.continue.params')
      const provider = parseAgentProvider(params['provider'])
      const maxContextTokens = requireNumber(params, 'maxContextTokens', 'chat.continue.params')
      const maxResponseTokens = requireNumber(params, 'maxResponseTokens', 'chat.continue.params')
      const character = requireString(params, 'character', 'chat.continue.params')
      const chatId = requireString(params, 'chatId', 'chat.continue.params')
      if (maxContextTokens <= 0 || maxResponseTokens <= 0) {
        throw new Error('chat.continue token limits must be positive')
      }
      void runChatContinue(deps, {
        runId,
        character,
        chatId,
        provider,
        maxContextTokens,
        maxResponseTokens,
      })
      return null
    }
    case 'chat.impersonate': {
      const params = requireRecord(request.params, 'chat.impersonate.params')
      const runId = requireString(params, 'runId', 'chat.impersonate.params')
      const provider = parseAgentProvider(params['provider'])
      const maxContextTokens = requireNumber(params, 'maxContextTokens', 'chat.impersonate.params')
      const maxResponseTokens = requireNumber(params, 'maxResponseTokens', 'chat.impersonate.params')
      const character = requireString(params, 'character', 'chat.impersonate.params')
      const chatId = requireString(params, 'chatId', 'chat.impersonate.params')
      if (maxContextTokens <= 0 || maxResponseTokens <= 0) {
        throw new Error('chat.impersonate token limits must be positive')
      }
      void runChatImpersonate(deps, {
        runId,
        character,
        chatId,
        provider,
        maxContextTokens,
        maxResponseTokens,
      })
      return null
    }
    case 'chat.swipe': {
      const params = requireRecord(request.params, 'chat.swipe.params')
      const character = requireString(params, 'character', 'chat.swipe.params')
      const chatId = requireString(params, 'chatId', 'chat.swipe.params')
      const messageIndex = requireNumber(params, 'messageIndex', 'chat.swipe.params')
      const swipeIndex = requireNumber(params, 'swipeIndex', 'chat.swipe.params')
      if (!Number.isInteger(messageIndex) || !Number.isInteger(swipeIndex)) {
        throw new Error('chat.swipe indices must be integers')
      }
      const log = await selectSwipe(ctx, character, chatId, messageIndex, swipeIndex)
      return toChatView(character, chatId, log)
    }
    case 'chat.compact': {
      const params = requireRecord(request.params, 'chat.compact.params')
      const character = requireString(params, 'character', 'chat.compact.params')
      const chatId = requireString(params, 'chatId', 'chat.compact.params')
      const provider = parseAgentProvider(params['provider'])
      const keepRecent = requireNumber(params, 'keepRecent', 'chat.compact.params')
      const maxTokens = requireNumber(params, 'maxTokens', 'chat.compact.params')
      const result = await compactChat({ ctx, character, chatId, provider, keepRecent, maxTokens })
      return {
        summary: result.summary,
        dropped: result.dropped,
        chat: toChatView(character, chatId, result.log),
      }
    }
    case 'chat.abort': {
      const params = requireRecord(request.params, 'chat.abort.params')
      const runId = requireString(params, 'runId', 'chat.abort.params')
      activeChats.get(runId)?.abort()
      return null
    }
  }
}

export const handleTavernRpc = async (
  request: TavernRpcRequest,
  deps: TavernRpcDeps
): Promise<void> => {
  try {
    const value = await dispatch(request, deps)
    deps.post({ type: 'tavern.rpc.result', protocol: 1, id: request.id, ok: true, value })
  } catch (error) {
    deps.post({
      type: 'tavern.rpc.result',
      protocol: 1,
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export const abortTavernChat = (runId: string): void => {
  activeChats.get(runId)?.abort()
}
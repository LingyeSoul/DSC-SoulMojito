/**
 * Host half of the TavernHelper (JS-Slash-Runner) bridge for card scripts.
 *
 * `character.scriptDocument` builds an opaque-origin iframe whose prelude posts
 * `dsh-soulmojito:helper` requests to `parent` and awaits a
 * `dsh-soulmojito:helper-result` reply carrying the same token. This module
 * answers that protocol from the real Tavern RPCs. It never reads the frame DOM
 * and the frame never gains same-origin access.
 *
 * Supported operations:
 * - `snapshot` / `refresh`: the state the prelude's synchronous getters read
 *   (character, messages, the raw chat variable tree, global/script variables,
 *   worlds, presets, personas, regexes, script trees).
 * - `variables.replace`: chat/global/script tables, per-swipe `message` trees
 *   and the card's `character` tree; preset variable writes stay rejected.
 * - `character.get` plus `create` / `createOrReplace` / `replace` / `delete`
 *   over the stored card, its extensions and an optional PNG avatar.
 * - `lorebook.get` / `put` / `create` / `delete`, `chat.world.set`,
 *   `presets.put`, `personas.put`, `regex.put-session` (global table only).
 * - `messages.set` / `create` / `delete` / `rotate` over the real chat RPCs.
 * - `scripts.put`: character, active-preset or workspace-global script tree;
 *   `scripts.patch` targets the running card's tree.
 * - `models`, `generate`, `generate.stop`, `generate.stop-all`.
 * - `mvu.replace`: `chat.mvuReplace`, so a direct `Mvu.replaceMvuData` still
 *   passes the `$schema` guard and `$rules`.
 * - `slash`, `template.render` (evaluated in this same card iframe), `composer.fill` / `send`,
 *   `iframe.list` / broadcast, and the iframe height/hidden preference.
 * - `storage.set` plus the virtual `idb.*` table ops backing the sandboxed
 *   localStorage and IndexedDB shims.
 * - Script button broadcasts, plus snapshot diffs that become `message_*`,
 *   `chat_id_changed` and `app_ready` events for card scripts.
 * - `script.generate` progress events (`generation_started`,
 *   `js_stream_token_received_incrementally`, `js_stream_token_received_fully`,
 *   `generation_stopped`) bridged from the worker.
 *
 * Every other op loses explicitly: the prelude rejects the card's promise with
 * the reply message instead of inventing success.
 */
import type {
  AgentProvider,
  CharacterCardInput,
  CharacterSummary,
  CharacterView,
  ChatMessageView,
  ChatVariableValue,
  ChatView,
  MvuJsonValue,
  PersonaView,
  PresetDetailView,
  PresetView,
  RegexScriptEntry,
  RegexScriptView,
  ScriptTreeNode,
  ScriptVariableTree,
  TavernSandboxWrite,
  TavernSettings,
  TavernTemplatePayload,
  WorldEntry,
  WorldView,
} from '@dsc/contracts'
import {
  DEFAULT_PRESET_NAME,
  TEMPLATE_EJS_MESSAGE,
  TEMPLATE_EJS_RESULT_MESSAGE,
} from '@dsc/contracts'
import { logWarn } from '../../services/log.js'
import { isMvuJsonValue } from '@dsc/contracts'
import { setDraftText } from '../../services/chat/drafts.js'
import { sendMessage } from '../../services/chat/runs.js'
import { parseSessionId, useChatStore } from '../../services/chat/state.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { isRecord } from '../../utils/records.js'
import {
  clearFrontendIdbStore,
  createFrontendIdbStore,
  deleteFrontendIdbCharacter,
  deleteFrontendIdbDatabase,
  deleteFrontendIdbRecord,
  frontendIdbKeys,
  frontendIdbScope,
  type FrontendIdbRecord,
  getFrontendIdbRecord,
  openFrontendIdb,
  putFrontendIdbRecord,
} from './frontendIdb.js'
import { writeFrontendStorage } from './frontendStorage.js'

// These names are the vendored wire contract (`@dsh-soulmojito/jsr`); web does
// not depend on that package, so the e2e bridge spec is what keeps them honest
// end to end.
const HELPER_MESSAGE = 'dsh-soulmojito:helper'
const HELPER_RESULT_MESSAGE = 'dsh-soulmojito:helper-result'
const HELPER_SNAPSHOT_MESSAGE = 'dsh-soulmojito:helper-snapshot'
export const HELPER_EVENT_MESSAGE = 'dsh-soulmojito:helper-event'
const HELPER_BUTTONS_MESSAGE = 'dsh-soulmojito:script-buttons'

/** The subset of the prelude event vocabulary the host can observe from snapshots. */
const TAVERN_EVENT = {
  APP_READY: 'app_ready',
  CHAT_CHANGED: 'chat_id_changed',
  MESSAGE_SENT: 'message_sent',
  MESSAGE_RECEIVED: 'message_received',
  MESSAGE_EDITED: 'message_edited',
  MESSAGE_DELETED: 'message_deleted',
  MESSAGE_UPDATED: 'message_updated',
  MESSAGE_SWIPED: 'message_swiped',
  MESSAGE_SWIPE_DELETED: 'message_swipe_deleted',
  USER_MESSAGE_RENDERED: 'user_message_rendered',
  CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
  STREAM_TOKEN_RECEIVED: 'stream_token_received',
  GENERATION_STARTED: 'generation_started',
  GENERATION_STOPPED: 'generation_stopped',
  STREAM_TOKEN_RECEIVED_INCREMENTALLY: 'js_stream_token_received_incrementally',
  STREAM_TOKEN_RECEIVED_FULLY: 'js_stream_token_received_fully',
} as const

/** One TavernHelper script button as the prelude broadcasts it. */
export interface TavernHelperButton {
  readonly name: string
  readonly visible: boolean
  readonly event: string
}

interface HelperFrame {
  readonly token: string
  readonly character: string
  readonly scriptId: string
  readonly scriptName: string
  readonly source: Window
}

/** Live script frames, for `TavernHelper.iframe.list` / broadcast. */
const helperFrames = new Map<string, HelperFrame>()

const MIN_FRAME_HEIGHT = 120
const MAX_FRAME_HEIGHT = 720

/**
 * The ops a framed assistant message may call: its snapshot, the current
 * character, frame geometry, and the sandbox's own localStorage / IndexedDB
 * tables. Host writes and generation stay behind `allowMessageFrontendWrites`.
 */
export const MESSAGE_FRONTEND_OPS = [
  'snapshot',
  'frame.prefs',
  'character.get',
  // Card UIs read their linked/embedded world book to render status; the
  // dispatch path restricts this to the character's own books.
  'lorebook.get',
  'storage.set',
  'idb.open',
  'idb.store.create',
  'idb.keys',
  'idb.get',
  'idb.put',
  'idb.delete',
  'idb.clear',
  'idb.delete-db',
] as const

/** The ops a script container answers; every other op is rejected with an explicit error. */
export const SUPPORTED_TAVERN_HELPER_OPS = [
  'snapshot',
  'variables.replace',
  'character.get',
  'character.create',
  'character.createOrReplace',
  'character.replace',
  'character.delete',
  'lorebook.get',
  'lorebook.put',
  'lorebook.create',
  'lorebook.delete',
  'chat.world.set',
  'scripts.put',
  'scripts.patch',
  'presets.put',
  'personas.put',
  'regex.put-session',
  'messages.set',
  'messages.create',
  'messages.delete',
  'messages.rotate',
  'mvu.replace',
  'models',
  'generate',
  'generate.stop',
  'generate.stop-all',
  'slash',
  'template.render',
  'iframe.list',
  'iframe.broadcast',
  'composer.fill',
  'composer.send',
  'frame.prefs',
  'storage.set',
  'idb.open',
  'idb.store.create',
  'idb.keys',
  'idb.get',
  'idb.put',
  'idb.delete',
  'idb.clear',
  'idb.delete-db',
] as const

/** The iframe geometry the prelude asked for through `window.frameElement.style`. */
export interface FramePrefs {
  readonly hidden: boolean
  readonly height: number | null
}

export interface TavernHelperBridgeOptions {
  readonly frame: HTMLIFrameElement
  readonly token: string
  readonly character: string
  readonly scriptId: string
  readonly scriptName: string
  /**
   * `message` serves a framed assistant reply and may only read the current
   * chat snapshot; `script` is an explicitly run card script with the full ops.
   */
  readonly mode: 'message' | 'script'
  readonly onFramePrefs: (prefs: FramePrefs) => void
  /** Script buttons the prelude broadcasts, keyed by script id. */
  readonly onScriptButtons?: (scriptId: string, buttons: readonly TavernHelperButton[]) => void
}

export interface TavernHelperBridge {
  /** Resolves after the initial snapshot baseline has been pushed. */
  readonly ready: Promise<void>
  /** Rebuilds and pushes a snapshot; safe to call after `dispose` (then a no-op). */
  readonly refresh: () => Promise<void>
  readonly dispose: () => void
  readonly supportedOps: readonly string[]
}

const isScalar = (value: unknown): value is ChatVariableValue =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** Chat variables may be JSON objects/arrays; JSR and MVU both write nested trees. */
const chatVariables = (value: unknown): Record<string, MvuJsonValue> => {
  if (!isRecord(value)) {
    throw new Error('TavernHelper variables.replace needs an object of variables')
  }
  const variables: Record<string, MvuJsonValue> = {}
  for (const [name, entry] of Object.entries(value)) {
    if (!isMvuJsonValue(entry)) {
      throw new Error(`TavernHelper chat variable "${name}" is not a JSON value`)
    }
    variables[name] = entry
  }
  return variables
}

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

const sameJsonValue = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true
  }
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    return false
  }
  if (Array.isArray(left) !== Array.isArray(right)) {
    return false
  }
  if (Array.isArray(left)) {
    return left.length === (right as readonly unknown[]).length &&
      left.every((value, index) => sameJsonValue(value, (right as readonly unknown[])[index]))
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  return leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        sameJsonValue((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])
    )
}

/** The subset of the prelude's event vocabulary the host can observe from snapshot diffs. */
const emitSnapshotDiff = (
  previous: Readonly<Record<string, unknown>> | null,
  next: Readonly<Record<string, unknown>>,
  emit: (event: string, args: readonly unknown[]) => void
): void => {
  if (previous === null) {
    emit(TAVERN_EVENT.APP_READY, [])
    return
  }
  if (previous['chatId'] !== next['chatId']) {
    emit(TAVERN_EVENT.CHAT_CHANGED, [next['chatId']])
  }
  const before = Array.isArray(previous['messages']) ? previous['messages'].filter(isRecord) : []
  const after = Array.isArray(next['messages']) ? next['messages'].filter(isRecord) : []
  const byId = new Map(before.map((message) => [message['message_id'], message]))
  for (const message of after) {
    const id = message['message_id']
    const old = byId.get(id)
    if (old === undefined) {
      if (message['role'] === 'user') {
        emit(TAVERN_EVENT.MESSAGE_SENT, [id])
        emit(TAVERN_EVENT.USER_MESSAGE_RENDERED, [id])
      } else {
        emit(TAVERN_EVENT.MESSAGE_RECEIVED, [id])
        emit(TAVERN_EVENT.CHARACTER_MESSAGE_RENDERED, [id, 'normal'])
        emit(TAVERN_EVENT.STREAM_TOKEN_RECEIVED, [String(message['message'] ?? ''), String(id)])
      }
      continue
    }
    const oldSwipes = Array.isArray(old['swipes']) ? old['swipes'].length : 0
    const nextSwipes = Array.isArray(message['swipes']) ? message['swipes'].length : 0
    if (old['swipe_id'] !== message['swipe_id'] || oldSwipes !== nextSwipes) {
      emit(TAVERN_EVENT.MESSAGE_SWIPED, [id])
      if (nextSwipes < oldSwipes) {
        emit(TAVERN_EVENT.MESSAGE_SWIPE_DELETED, [id])
      }
    }
    const bodyChanged = old['message'] !== message['message'] || old['name'] !== message['name']
    if (bodyChanged) {
      emit(TAVERN_EVENT.MESSAGE_EDITED, [id])
      if (message['role'] === 'user') {
        emit(TAVERN_EVENT.USER_MESSAGE_RENDERED, [id])
      } else {
        emit(TAVERN_EVENT.CHARACTER_MESSAGE_RENDERED, [id, 'normal'])
        emit(TAVERN_EVENT.STREAM_TOKEN_RECEIVED, [String(message['message'] ?? ''), String(id)])
      }
    } else if (
      !sameJsonValue(old['is_hidden'], message['is_hidden']) ||
      old['role'] !== message['role'] ||
      !sameJsonValue(old['extra'], message['extra']) ||
      !sameJsonValue(old['data'], message['data'])
    ) {
      emit(TAVERN_EVENT.MESSAGE_UPDATED, [id])
    }
  }
  const removed = before.filter(
    (message) => !after.some((entry) => entry['message_id'] === message['message_id'])
  )
  if (removed.length > 0) {
    emit(TAVERN_EVENT.MESSAGE_DELETED, [removed[0]?.['message_id']])
  }
}

/** Validates the prelude button broadcast; unknown entries are dropped, not invented. */
const helperButtonsOf = (value: unknown): readonly TavernHelperButton[] => {
  if (!Array.isArray(value)) {
    return []
  }
  const buttons: TavernHelperButton[] = []
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue
    }
    const name = entry['name']
    const event = entry['event']
    if (typeof name !== 'string' || name.trim() === '' || typeof event !== 'string' || event.trim() === '') {
      continue
    }
    buttons.push({ name, visible: entry['visible'] !== false, event })
  }
  return buttons
}

/** Ops whose success changes the snapshot; the new state is pushed and diffed at once. */
const SNAPSHOT_MUTATING_OPS: Readonly<Record<string, true>> = {
  'variables.replace': true,
  'messages.set': true,
  'messages.create': true,
  'messages.delete': true,
  'messages.rotate': true,
  'mvu.replace': true,
  slash: true,
  'scripts.put': true,
  'scripts.patch': true,
  'regex.put-session': true,
  'presets.put': true,
  'personas.put': true,
  'lorebook.put': true,
  'lorebook.create': true,
  'lorebook.delete': true,
  'chat.world.set': true,
}

/** Chat variables as the runtime stores them: flat scalars only. */
const scalarVariables = (value: unknown): Record<string, ChatVariableValue> => {
  if (!isRecord(value)) {
    throw new Error('TavernHelper variables.replace needs an object of variables')
  }
  const variables: Record<string, ChatVariableValue> = {}
  for (const [name, entry] of Object.entries(value)) {
    if (!isScalar(entry)) {
      throw new Error(
        `TavernHelper chat variable "${name}" is not a string, number or boolean; this host stores scalar chat variables only`
      )
    }
    variables[name] = entry
  }
  return variables
}

const messageRole = (message: ChatMessageView): string => {
  if (message.isUser) {
    return 'user'
  }
  return message.isSystem ? 'system' : 'assistant'
}

/** One chat message in the field names the prelude's `getChatMessages`/history helpers read. */
const helperMessage = (message: ChatMessageView): Readonly<Record<string, unknown>> => ({
  message_id: message.index,
  name: message.name,
  role: messageRole(message),
  is_user: message.isUser,
  is_system: message.isSystem,
  is_hidden: message.isHidden,
  send_date: message.sendDate,
  message: message.text,
  swipes: message.swipes,
  swipe_id: message.swipeId,
  extra: {},
  data: message.variables,
})

const objectOf = (value: unknown): Readonly<Record<string, unknown>> =>
  isRecord(value) ? value : {}

const cardExtensions = (raw: Readonly<Record<string, unknown>> | null): Readonly<Record<string, unknown>> =>
  objectOf(objectOf(raw?.['data'])['extensions'])

const embeddedWorldName = (raw: Readonly<Record<string, unknown>> | null): string | null => {
  const book = objectOf(objectOf(raw?.['data'])['character_book'])
  return typeof book['name'] === 'string' && book['name'].trim() !== '' ? book['name'].trim() : null
}

const linkedWorldName = (raw: Readonly<Record<string, unknown>> | null): string | null => {
  const linked = cardExtensions(raw)['world']
  if (typeof linked === 'string' && linked.trim() !== '') {
    return linked.trim()
  }
  return embeddedWorldName(raw)
}

/**
 * The card in ST field names. The normalized `CharacterCardInput` has no
 * `extensions`/`character_book`, so the raw card file supplies those verbatim.
 */
const cardData = (
  card: CharacterCardInput,
  raw: Readonly<Record<string, unknown>> | null
): Readonly<Record<string, unknown>> => ({
  name: card.name,
  description: card.description,
  personality: card.personality,
  scenario: card.scenario,
  first_mes: card.firstMes,
  mes_example: card.mesExample,
  creator_notes: card.creatorNotes,
  creatorcomment: card.creatorNotes,
  system_prompt: card.systemPrompt,
  post_history_instructions: card.postHistoryInstructions,
  alternate_greetings: card.alternateGreetings,
  tags: card.tags,
  creator: card.creator,
  character_version: card.characterVersion,
  nickname: card.nickname,
  extensions: cardExtensions(raw),
  character_book: objectOf(raw?.['data'])['character_book'] ?? null,
  // JSR's normalized Character view keeps the same fields under these names.
  version: card.characterVersion,
  first_messages: [card.firstMes, ...card.alternateGreetings],
  worldbook: linkedWorldName(raw),
  avatar: `${card.name}.png`,
})

/** The JSR script nodes of the card; folders stay nested for `getScriptTrees`. */
const scriptTrees = (raw: Readonly<Record<string, unknown>> | null): readonly unknown[] => {
  const helper = objectOf(cardExtensions(raw)['tavern_helper'])
  return Array.isArray(helper['scripts']) ? helper['scripts'] : []
}

const helperPreset = (detail: PresetDetailView): Readonly<Record<string, unknown>> => ({
  name: detail.name,
  prompts: detail.prompts.map((prompt) => ({
    name: prompt.name,
    content: prompt.content,
    role: prompt.role,
    identifier: prompt.identifier,
    system_prompt: prompt.systemPrompt,
    marker: prompt.marker,
    injection_position: prompt.injectionPosition ?? 0,
    injection_depth: prompt.injectionDepth ?? 4,
    forbid_overrides: prompt.forbidOverrides,
    ...prompt.extra,
  })),
  prompt_order: detail.promptOrder.map((set) => ({
    character_id: set.characterId,
    order: set.order.map((entry) => ({ identifier: entry.identifier, enabled: entry.enabled })),
    ...set.extra,
  })),
})

const helperPersona = (persona: PersonaView): Readonly<Record<string, unknown>> => ({
  name: persona.name,
  description: persona.description,
  position: persona.position,
  depth: persona.depth ?? 4,
  role: persona.role,
  title: persona.title ?? '',
  avatar: persona.avatarRevision ?? '',
})

const emptyRegexTable = (): { global: unknown[]; character: unknown[]; preset: unknown[] } => ({
  global: [],
  character: [],
  preset: [],
})

const regexTable = (
  entries: readonly RegexScriptEntry[]
): { global: unknown[]; character: unknown[]; preset: unknown[] } => {
  const table = emptyRegexTable()
  for (const entry of entries) {
    table[entry.source].push(entry.script)
  }
  return table
}

const readRawCard = async (name: string): Promise<Readonly<Record<string, unknown>> | null> => {
  try {
    const raw = await tavernRpc.call('character.raw', { name })
    return isRecord(raw.json) ? raw.json : null
  } catch (cause) {
    logWarn('helper.card_raw_unavailable', { character: name, message: describe(cause) })
    return null
  }
}

const readQuietly = async <T>(
  event: string,
  run: () => Promise<T>,
  fallback: T
): Promise<T> => {
  try {
    return await run()
  } catch (cause) {
    logWarn(event, { message: describe(cause) })
    return fallback
  }
}

/**
 * The chat the script observes: the open chat when it belongs to this card or to
 * an open group the card takes part in, else the card's most recently updated
 * chat. A card with no chat yet yields null and every chat-dependent op fails
 * explicitly instead of inventing one.
 */
const readSelectedChat = async (character: string): Promise<ChatView | null> => {
  const state = useChatStore.getState()
  if (state.activeId !== null) {
    const parsed = parseSessionId(state.activeId)
    const activeChat = state.chats[state.activeId]
    if (activeChat !== undefined && activeChat.group !== null) {
      const member =
        activeChat.group.members.includes(character) ||
        activeChat.messages.some(
          (message) => !message.isUser && !message.isSystem && message.name === character
        )
      if (member) {
        return tavernRpc.call('chat.read', {
          character: activeChat.character,
          chatId: activeChat.chatId,
        })
      }
    }
    if (state.activeCharacter === character && parsed !== null && parsed.character === character) {
      return tavernRpc.call('chat.read', { character, chatId: parsed.chatId })
    }
  }
  const chats = await readQuietly('helper.chat_list_failed', () => tavernRpc.call('chat.list', { character }), [])
  let newest: { readonly chatId: string; readonly updatedAt: string } | null = null
  for (const chat of chats) {
    if (newest === null || chat.updatedAt > newest.updatedAt) {
      newest = chat
    }
  }
  if (newest === null) {
    return null
  }
  return tavernRpc.call('chat.read', { character, chatId: newest.chatId })
}

interface BridgeState {
  readonly character: string
  readonly settings: TavernSettings
  readonly view: CharacterView
  readonly raw: Readonly<Record<string, unknown>> | null
  readonly chat: ChatView | null
  readonly characters: readonly CharacterSummary[]
  readonly worlds: readonly WorldView[]
  readonly presets: readonly PresetView[]
  readonly personas: readonly PersonaView[]
  readonly regex: readonly RegexScriptEntry[]
  /** Every preset body the runtime could read; one unreadable asset is skipped. */
  readonly presetValues: Readonly<Record<string, unknown>>
  readonly scriptGlobals: Readonly<Record<string, ChatVariableValue>>
  readonly scriptLocals: Readonly<Record<string, Readonly<Record<string, ChatVariableValue>>>>
  /** The raw chat variable tree, nested MVU subtrees included. */
  readonly variableTree: Readonly<Record<string, unknown>>
  readonly characterVariables: ScriptVariableTree
  readonly presetScriptTrees: readonly ScriptTreeNode[]
  readonly globalScriptTrees: readonly ScriptTreeNode[]
  /** The preset this character or chat generates with; null when none is available. */
  readonly activePreset: string | null
}

/** The preset a chat generates with: its pin, then the workspace choice, then the synthetic default. */
const activePresetName = (
  settings: TavernSettings,
  chat: ChatView | null,
  presets: readonly PresetView[]
): string | null => {
  const pinned = chat?.preset.trim() ?? ''
  if (pinned !== '') {
    return pinned
  }
  const selected = settings.activePreset.trim()
  if (selected !== '') {
    return selected
  }
  return presets.some((preset) => preset.name === DEFAULT_PRESET_NAME) ? DEFAULT_PRESET_NAME : null
}

const readState = async (character: string): Promise<BridgeState> => {
  const [
    view,
    settings,
    characters,
    worlds,
    presets,
    personas,
    regex,
    raw,
    chat,
    scriptVariables,
    characterVariables,
    globalTrees,
  ] =
    await Promise.all([
      tavernRpc.call('character.read', { name: character }),
      tavernRpc.call('settings.read', null),
      readQuietly('helper.characters_failed', () => tavernRpc.call('character.list', null), []),
      readQuietly('helper.worlds_failed', () => tavernRpc.call('world.list', null), []),
      readQuietly('helper.presets_failed', () => tavernRpc.call('preset.list', null), []),
      readQuietly('helper.personas_failed', () => tavernRpc.call('persona.list', null), []),
      readQuietly('helper.regex_failed', () => tavernRpc.call('regex.list', { character }), []),
      readRawCard(character),
      readSelectedChat(character),
      readQuietly('helper.script_variables_failed', () => tavernRpc.call('script.variables', null), {
        globals: {},
        locals: {},
      }),
      readQuietly(
        'helper.character_variables_failed',
        () => tavernRpc.call('character.variables', { name: character }),
        { variables: {} }
      ),
      readQuietly('helper.global_trees_failed', () => tavernRpc.call('script.globalTrees', null), {
        scriptTrees: [],
      }),
    ])
  const details = await Promise.all(
    presets.map((preset) =>
      readQuietly('helper.preset_read_failed', () => tavernRpc.call('preset.read', { name: preset.name }), null)
    )
  )
  const variableTree =
    chat === null
      ? {}
      : (
          await readQuietly(
            'helper.variable_tree_failed',
            () => tavernRpc.call('chat.variableTree', { character, chatId: chat.chatId }),
            { variables: {} }
          )
        ).variables
  const presetValues: Record<string, unknown> = {}
  for (const detail of details) {
    if (detail !== null) {
      presetValues[detail.name] = helperPreset(detail)
    }
  }
  const activePreset = activePresetName(settings, chat, presets)
  const presetScriptTrees =
    activePreset === null
      ? []
      : (
          await readQuietly(
            'helper.preset_trees_failed',
            () => tavernRpc.call('preset.scripts', { name: activePreset }),
            { scriptTrees: [] }
          )
        ).scriptTrees
  return {
    character,
    settings,
    view,
    raw,
    chat,
    characters,
    worlds,
    presets,
    personas,
    regex,
    presetValues,
    scriptGlobals: scriptVariables.globals,
    scriptLocals: scriptVariables.locals,
    variableTree,
    characterVariables: characterVariables.variables,
    presetScriptTrees,
    globalScriptTrees: globalTrees.scriptTrees,
    activePreset,
  }
}

const buildSnapshot = (state: BridgeState): Readonly<Record<string, unknown>> => {
  const data = cardData(state.view.card, state.raw)
  const trees = scriptTrees(state.raw)
  const activePersona =
    state.personas.find((persona) => persona.name === state.settings.activePersona) ?? null
  const personaValues = Object.fromEntries(
    state.personas.map((persona) => [persona.name, helperPersona(persona)])
  )
  const messages = (state.chat?.messages ?? []).map(helperMessage)
  const characterIndex = state.characters.findIndex((character) => character.name === state.view.name)
  return {
    characterName: state.view.name,
    characterId: characterIndex < 0 ? 0 : characterIndex,
    userName: state.settings.userName,
    personaDescription: activePersona === null ? '' : activePersona.description,
    chatId: state.chat?.chatId ?? '',
    chatMetadata: {},
    messageCount: messages.length,
    lastMessageId: messages.length - 1,
    messages,
    variables: {
      // Message variables live per floor in `messages[].data`; the other three
      // scopes are persisted in the card, state.json or the chat.
      global: state.scriptGlobals,
      chat: state.variableTree,
      message: {},
      character: state.characterVariables,
    },
    characterData: data,
    scriptTrees: trees,
    scriptTreesByType: {
      character: trees,
      preset: state.presetScriptTrees,
      global: state.globalScriptTrees,
    },
    presets: {
      names: state.presets.map((preset) => preset.name),
      active: state.activePreset,
      values: state.presetValues,
    },
    personas: {
      names: state.personas.map((persona) => persona.name),
      ids: state.personas.map((persona) => persona.name),
      active: state.settings.activePersona === '' ? null : state.settings.activePersona,
      values: personaValues,
    },
    characters: {
      names: state.characters.map((character) => character.name),
      ids: state.characters.map((_, index) => String(index)),
    },
    regexScripts: regexTable(state.regex),
    sessionRegexScripts: emptyRegexTable(),
    scriptVariables: state.scriptLocals,
    worlds: {
      names: state.worlds.map((world) => world.name),
      active: state.settings.activeWorlds,
      char: {
        primary: state.view.world,
        additional: [],
        embedded: embeddedWorldName(state.raw),
      },
      chat: null,
    },
    avatar: state.view.avatarRevision ?? '',
  }
}

/**
 * The snapshot a framed assistant message receives. It keeps the current
 * character and chat so the card UI renders, and drops every other character,
 * preset, persona, world and global script value: a model-authored document
 * must not be able to read the library or spend the user's provider quota.
 */
const buildMessageSnapshot = (state: BridgeState): Readonly<Record<string, unknown>> => {
  const snapshot = buildSnapshot(state)
  const variables = snapshot['variables']
  const chatVariables = isRecord(variables) && isRecord(variables['chat']) ? variables['chat'] : {}
  const characterVariables =
    isRecord(variables) && isRecord(variables['character']) ? variables['character'] : {}
  return {
    ...snapshot,
    characterId: 0,
    personaDescription: '',
    variables: {
      global: {},
      chat: chatVariables,
      message: {},
      character: characterVariables,
    },
    scriptTrees: [],
    scriptTreesByType: { character: [], preset: [], global: [] },
    presets: { names: [], active: state.activePreset, values: {} },
    personas: { names: [], ids: [], active: null, values: {} },
    characters: { names: [state.view.name], ids: ['0'] },
    scriptVariables: {},
    worlds: {
      names: [],
      active: [],
      char: {
        primary: state.view.world,
        additional: [],
        embedded: embeddedWorldName(state.raw),
      },
      chat: null,
    },
  }
}

/** A framed assistant message may read only the character it belongs to. */
const isCurrentCharacterRef = (requested: unknown, character: string): boolean => {
  const name = typeof requested === 'string' && requested.trim() !== '' ? requested.trim() : 'current'
  return name === 'current' || name === character || name === `${character}.png`
}

/** Resolves a JSR character reference: `current`, a display name, or a `<name>.png` id. */
const resolveCharacterRef = async (requested: unknown, character: string): Promise<string> => {
  const name = typeof requested === 'string' && requested.trim() !== '' ? requested.trim() : 'current'
  if (name === 'current') {
    return character
  }
  const names = (
    await readQuietly('helper.characters_failed', () => tavernRpc.call('character.list', null), [])
  ).map((entry) => entry.name)
  if (names.includes(name)) {
    return name
  }
  const stripped = name.endsWith('.png') ? name.slice(0, -'.png'.length) : name
  return names.includes(stripped) ? stripped : name
}

const readCharacterResult = async (
  character: string,
  requested: unknown
): Promise<Readonly<Record<string, unknown>>> => {
  const target = await resolveCharacterRef(requested, character)
  try {
    const view = await tavernRpc.call('character.read', { name: target })
    const raw = await readRawCard(target)
    return { character: cardData(view.card, raw) }
  } catch (cause) {
    if (target !== character) {
      return { character: null }
    }
    throw cause
  }
}

interface CharacterAssetWrite {
  readonly name: string
  readonly character: Readonly<Record<string, unknown>>
  readonly avatar: Uint8Array | null
}

/** The host payload for a JSR character write; a Blob avatar travels as bytes. */
const characterAssetWriteOf = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<CharacterAssetWrite> => {
  const requested = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  if (requested === '') {
    throw new Error('TavernHelper character asset write needs a name')
  }
  const name = await resolveCharacterRef(requested, character)
  const raw = payload['character']
  if (!isRecord(raw)) {
    throw new Error('TavernHelper character asset write needs a character object')
  }
  const next = { ...raw }
  const avatarValue = next['avatar']
  delete next['avatar']
  let avatar: Uint8Array | null = null
  if (avatarValue instanceof Blob) {
    avatar = new Uint8Array(await avatarValue.arrayBuffer())
  } else if (avatarValue !== undefined && avatarValue !== null && typeof avatarValue !== 'string') {
    throw new Error('TavernHelper character.avatar must be a PNG Blob or a string id')
  }
  return { name, character: next, avatar }
}

const createCharacterAsset = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly created: boolean }> => {
  const requested = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  if (requested === 'current') {
    return { created: false }
  }
  const write = await characterAssetWriteOf(character, payload)
  return tavernRpc.call('character.createFromSt', write)
}

const replaceCharacterAsset = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly replaced: boolean }> => {
  const write = await characterAssetWriteOf(character, payload)
  await tavernRpc.call('character.replaceFromSt', write)
  return { replaced: true }
}

const createOrReplaceCharacterAsset = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly created: boolean }> => {
  const requested = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  if (requested === '') {
    throw new Error('TavernHelper createOrReplaceCharacter needs a name')
  }
  if (requested !== 'current') {
    const created = await createCharacterAsset(character, payload)
    if (created.created) {
      return created
    }
  }
  await replaceCharacterAsset(character, payload)
  return { created: false }
}

const deleteCharacterAsset = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly deleted: boolean }> => {
  const requested = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  if (requested === '') {
    throw new Error('TavernHelper deleteCharacter needs a name')
  }
  const name = await resolveCharacterRef(requested, character)
  const result = await tavernRpc.call('character.deleteAsset', {
    name,
    deleteChats: payload['deleteChats'] !== false,
  })
  if (result.deleted) {
    try {
      await deleteFrontendIdbCharacter(name)
    } catch (cause) {
      logWarn('helper.idb_cleanup_failed', {
        character: name,
        message: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }
  return result
}

const readWorld = async (
  character: string,
  requested: unknown,
  restrictToOwnWorld: boolean
): Promise<{ readonly entries: readonly WorldEntry[] }> => {
  let name = typeof requested === 'string' ? requested.trim() : ''
  if (name === '' || restrictToOwnWorld) {
    const view = await tavernRpc.call('character.read', { name: character })
    const raw = await readRawCard(character)
    const ownWorlds = new Set(
      [view.world, linkedWorldName(raw), embeddedWorldName(raw)].filter(
        (entry): entry is string => entry !== null && entry !== undefined && entry !== ''
      )
    )
    if (name === '') {
      name = view.world ?? linkedWorldName(raw) ?? ''
    } else if (restrictToOwnWorld && !ownWorlds.has(name)) {
      throw new Error(
        `TavernHelper lorebook.get can only read a world book linked to "${character}" from a message frontend`
      )
    }
  }
  if (name === '') {
    throw new Error('TavernHelper lorebook.get needs a world book name: this character links no world book')
  }
  const detail = await tavernRpc.call('world.read', { name })
  return { entries: detail.entries }
}

const runSlash = async (
  chat: ChatView | null,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly output: string }> => {
  if (typeof payload['command'] !== 'string' || payload['command'].trim() === '') {
    throw new Error('TavernHelper slash needs a non-empty command')
  }
  if (chat === null) {
    throw new Error('TavernHelper slash needs an existing chat for this character')
  }
  const result = await tavernRpc.call('script.slash', {
    command: payload['command'],
    character: chat.character,
    chatId: chat.chatId,
  })
  return { output: result.output }
}

const templateWritesOf = (value: unknown): readonly TavernSandboxWrite[] => {
  if (!Array.isArray(value)) {
    throw new Error('The card iframe replied without a writes array')
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`The card iframe writes[${String(index)}] is not an object`)
    }
    const scope = entry['scope']
    const name = entry['name']
    if ((scope !== 'chat' && scope !== 'global') || typeof name !== 'string' || name === '') {
      throw new Error(`The card iframe writes[${String(index)}] is malformed`)
    }
    return { scope, name, value: entry['value'] }
  })
}

const framePrefs = (
  payload: Readonly<Record<string, unknown>>,
  onFramePrefs: (prefs: FramePrefs) => void
): Readonly<Record<string, never>> => {
  const height = typeof payload['height'] === 'number' && Number.isFinite(payload['height'])
    ? Math.min(MAX_FRAME_HEIGHT, Math.max(MIN_FRAME_HEIGHT, Math.round(payload['height'])))
    : null
  onFramePrefs({ hidden: payload['hidden'] === true, height })
  return {}
}

const jsonVariables = (value: unknown, scope: string): ScriptVariableTree => {
  if (!isRecord(value)) {
    throw new Error(`TavernHelper ${scope}-scope variables must be an object`)
  }
  return value
}

/** Message writes accept an index; a missing id means the newest floor, negatives count from the end. */
const messageIndexForWrite = (raw: unknown, total: number): number => {
  if (total === 0) {
    throw new Error('TavernHelper message variable write needs at least one message')
  }
  if (raw === undefined || raw === null) {
    return total - 1
  }
  const requested = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isSafeInteger(requested)) {
    throw new Error(`TavernHelper message_id ${String(raw)} is not an integer`)
  }
  const index = requested < 0 ? total + requested : requested
  if (index < 0 || index >= total) {
    throw new Error(`TavernHelper message_id ${String(raw)} is out of range (the chat has ${total} messages)`)
  }
  return index
}

const replaceVariables = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly variables: ScriptVariableTree }> => {
  const scope = typeof payload['scope'] === 'string' ? payload['scope'] : 'chat'
  if (scope === 'character') {
    const updated = await tavernRpc.call('character.variables.replace', {
      name: character,
      variables: jsonVariables(payload['variables'], 'character'),
    })
    return { variables: updated.variables }
  }
  if (scope === 'message') {
    const chat = await readSelectedChat(character)
    if (chat === null) {
      throw new Error('TavernHelper message variable write needs an existing chat for this character')
    }
    const messageIndex = messageIndexForWrite(payload['messageId'], chat.messages.length)
    const updated = await tavernRpc.call('message.variables.replace', {
      character: chat.character,
      chatId: chat.chatId,
      messageIndex,
      variables: jsonVariables(payload['variables'], 'message'),
    })
    return { variables: updated.variables }
  }
  if (scope === 'global' || scope === 'script') {
    const variables = scalarVariables(payload['variables'])
    if (scope === 'global') {
      const updated = await tavernRpc.call('script.variables.replace', { scriptId: null, variables })
      return { variables: updated.variables }
    }
    const scriptId = typeof payload['scriptId'] === 'string' ? payload['scriptId'] : ''
    if (scriptId === '') {
      throw new Error('TavernHelper script-scope variables need the script id')
    }
    const updated = await tavernRpc.call('script.variables.replace', { scriptId, variables })
    return { variables: updated.variables }
  }
  if (scope !== 'chat') {
    throw new Error(
      `TavernHelper variable scope "${scope}" has no store on this host; chat, global, script, message and character persist`
    )
  }
  const chat = await readSelectedChat(character)
  if (chat === null) {
    throw new Error('TavernHelper variable write needs an existing chat for this character')
  }
  const updated = await tavernRpc.call('chat.variables', {
    character: chat.character,
    chatId: chat.chatId,
    variables: chatVariables(payload['variables']),
  })
  return { variables: updated.variables }
}

const requireChat = (chat: ChatView | null, op: string): ChatView => {
  if (chat === null) {
    throw new Error(`TavernHelper ${op} needs an existing chat for this character`)
  }
  return chat
}

/** The JSR message id is the row index; anything else is a caller bug. */
const messageIndexOf = (raw: unknown, total: number): number => {
  const index = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isSafeInteger(index) || index < 0 || index >= total) {
    throw new Error(`TavernHelper message_id ${String(raw)} is out of range (the chat has ${total} messages)`)
  }
  return index
}

/** What the prelude adopts after a message mutation. */
const helperMutation = (chat: ChatView): Readonly<Record<string, unknown>> => ({
  messages: chat.messages.map(helperMessage),
  variables: { chat: chat.variables },
})

const applyMessageUpdates = async (
  character: string,
  updates: readonly unknown[]
): Promise<ChatView> => {
  let chat = requireChat(await readSelectedChat(character), 'setChatMessages')
  for (const raw of updates) {
    if (!isRecord(raw)) {
      throw new Error('TavernHelper setChatMessages expects message objects')
    }
    const index = messageIndexOf(raw['message_id'], chat.messages.length)
    if (typeof raw['message'] === 'string' && raw['message'] !== chat.messages[index]?.text) {
      chat = await tavernRpc.call('message.edit', {
        character: chat.character,
        chatId: chat.chatId,
        messageIndex: index,
        text: raw['message'],
        swipeIndex: null,
      })
    }
    if (typeof raw['is_hidden'] === 'boolean') {
      chat = await tavernRpc.call('message.setHidden', {
        character: chat.character,
        chatId: chat.chatId,
        messageIndex: index,
        hidden: raw['is_hidden'],
      })
    }
    if (typeof raw['swipe_id'] === 'number') {
      chat = await tavernRpc.call('chat.swipe', {
        character: chat.character,
        chatId: chat.chatId,
        messageIndex: index,
        swipeIndex: raw['swipe_id'],
      })
    }
  }
  return chat
}

const createMessages = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<ChatView> => {
  const updates = Array.isArray(payload['messages']) ? payload['messages'] : null
  if (updates === null) {
    throw new Error('TavernHelper createChatMessages expects a messages array')
  }
  const insert = payload['insertBefore']
  const insertAt = typeof insert === 'number' && Number.isSafeInteger(insert) ? insert : null
  let chat = requireChat(await readSelectedChat(character), 'createChatMessages')
  for (let offset = 0; offset < updates.length; offset += 1) {
    const update = updates[offset]
    if (!isRecord(update)) {
      throw new Error('TavernHelper createChatMessages expects message objects')
    }
    const text = typeof update['message'] === 'string' ? update['message'] : update['mes']
    if (typeof text !== 'string' || text === '') {
      throw new Error('TavernHelper createChatMessages needs a non-empty message text')
    }
    const isUser = update['is_user'] === true || update['role'] === 'user'
    const isSystem = update['is_system'] === true || update['role'] === 'system'
    chat = await tavernRpc.call('message.add', { character: chat.character, chatId: chat.chatId, text, isUser, isSystem })
    if (insertAt !== null) {
      const target = Math.min(Math.max(insertAt + offset, 0), chat.messages.length - 1)
      chat = await tavernRpc.call('message.moveTo', {
        character: chat.character,
        chatId: chat.chatId,
        messageIndex: chat.messages.length - 1,
        targetIndex: target,
      })
    }
  }
  return chat
}

const deleteMessages = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<ChatView> => {
  const ids = Array.isArray(payload['messageIds']) ? payload['messageIds'] : null
  if (ids === null) {
    throw new Error('TavernHelper deleteChatMessages expects a messageIds array')
  }
  let chat = requireChat(await readSelectedChat(character), 'deleteChatMessages')
  const indices = ids.map((id) => messageIndexOf(id, chat.messages.length)).sort((left, right) => right - left)
  for (const index of indices) {
    chat = await tavernRpc.call('message.delete', { character: chat.character, chatId: chat.chatId, messageIndex: index })
  }
  return chat
}

const rotateHelperMessages = async (
  character: string,
  chatId: string,
  payload: Readonly<Record<string, unknown>>
): Promise<ChatView> => {
  const readIndex = (field: string): number => {
    const value = payload[field]
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      throw new Error(`TavernHelper rotateChatMessages needs an integer ${field}`)
    }
    return value
  }
  return tavernRpc.call('chat.rotateMessages', {
    character,
    chatId,
    begin: readIndex('begin'),
    middle: readIndex('middle'),
    end: readIndex('end'),
  })
}

const replaceWorldEntries = async (
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly entries: readonly WorldEntry[] }> => {
  const name = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  if (name === '') {
    throw new Error('TavernHelper lorebook.put needs a world book name')
  }
  const entries = Array.isArray(payload['entries']) ? payload['entries'] : null
  if (entries === null) {
    throw new Error('TavernHelper lorebook.put expects an entries array')
  }
  const byUid: Record<string, unknown> = {}
  entries.forEach((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`TavernHelper lorebook.put entry ${index} is not an object`)
    }
    const uid = typeof entry['uid'] === 'number' && Number.isSafeInteger(entry['uid']) ? entry['uid'] : index
    byUid[String(uid)] = entry
  })
  const detail = await tavernRpc.call('world.import', { name, json: { entries: byUid } })
  return { entries: detail.entries }
}

const createWorldBook = async (payload: Readonly<Record<string, unknown>>): Promise<{ created: boolean }> => {
  const name = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  if (name === '') {
    throw new Error('TavernHelper createWorldbook needs a name')
  }
  await tavernRpc.call('world.create', { name })
  return { created: true }
}

const deleteWorldBook = async (payload: Readonly<Record<string, unknown>>): Promise<{ deleted: boolean }> => {
  const name = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  if (name === '') {
    throw new Error('TavernHelper deleteWorldbook needs a name')
  }
  await tavernRpc.call('world.delete', { name })
  return { deleted: true }
}

const setChatWorldBook = async (
  character: string,
  chatId: string,
  payload: Readonly<Record<string, unknown>>
): Promise<Readonly<Record<string, never>>> => {
  const name = payload['name']
  if (name !== null && typeof name !== 'string') {
    throw new Error('TavernHelper setChatLorebook expects a name or null')
  }
  await tavernRpc.call('chat.worlds', {
    character,
    chatId,
    worlds: typeof name === 'string' && name.trim() !== '' ? [name.trim()] : [],
  })
  return {}
}

const putPreset = async (payload: Readonly<Record<string, unknown>>): Promise<Readonly<Record<string, never>>> => {
  const name = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  if (name === '') {
    throw new Error('TavernHelper presets.put needs a preset name')
  }
  const preset = isRecord(payload['preset']) ? payload['preset'] : null
  if (preset === null) {
    throw new Error('TavernHelper presets.put expects a preset object')
  }
  await tavernRpc.call('preset.import', { name, json: preset })
  return {}
}

const putPersona = async (payload: Readonly<Record<string, unknown>>): Promise<Readonly<Record<string, never>>> => {
  const name = typeof payload['name'] === 'string' ? payload['name'].trim() : ''
  const persona = isRecord(payload['persona']) ? payload['persona'] : null
  if (name === '' || persona === null) {
    throw new Error('TavernHelper personas.put needs a name and a persona object')
  }
  const input = {
    name,
    description: typeof persona['description'] === 'string' ? persona['description'] : '',
    position: typeof persona['position'] === 'number' ? persona['position'] : 0,
    depth: typeof persona['depth'] === 'number' ? persona['depth'] : null,
    role: typeof persona['role'] === 'number' ? persona['role'] : 0,
    title: typeof persona['title'] === 'string' ? persona['title'] : null,
  }
  const personas = await readQuietly(
    'helper.personas_failed',
    () => tavernRpc.call('persona.list', null),
    []
  )
  if (personas.some((entry) => entry.name === name)) {
    await tavernRpc.call('persona.update', { name, input })
  } else {
    await tavernRpc.call('persona.create', { input })
  }
  return {}
}

const putSessionRegex = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly scripts: readonly RegexScriptView[] }> => {
  const type = typeof payload['type'] === 'string' ? payload['type'] : 'global'
  const scripts = Array.isArray(payload['scripts']) ? payload['scripts'] : null
  if (scripts === null) {
    throw new Error('TavernHelper replaceTavernRegexes expects a scripts array')
  }
  // The prelude's `fromTavernRegex` emits exactly this host shape.
  const hostScripts = scripts as RegexScriptView[]
  if (type === 'global') {
    const saved = await tavernRpc.call('regex.save', { scripts: hostScripts })
    return { scripts: saved.map((entry) => entry.script) }
  }
  if (type === 'character') {
    return {
      scripts: await tavernRpc.call('regex.saveSource', {
        source: 'character',
        name: character,
        scripts: hostScripts,
      }),
    }
  }
  if (type === 'preset') {
    const preset = await activePresetForWrite(character)
    return {
      scripts: await tavernRpc.call('regex.saveSource', {
        source: 'preset',
        name: preset,
        scripts: hostScripts,
      }),
    }
  }
  throw new Error(`TavernHelper regex type "${type}" is not global, character or preset`)
}

const activePresetForWrite = async (character: string): Promise<string> => {
  const [settings, chat, presets] = await Promise.all([
    tavernRpc.call('settings.read', null),
    readSelectedChat(character),
    readQuietly('helper.presets_failed', () => tavernRpc.call('preset.list', null), []),
  ])
  const name = activePresetName(settings, chat, presets)
  if (name === null) {
    throw new Error('TavernHelper preset script trees need an active preset')
  }
  return name
}

const putScriptTrees = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly scriptTrees: readonly ScriptTreeNode[] }> => {
  const type = typeof payload['type'] === 'string' ? payload['type'] : 'character'
  const scriptTrees = Array.isArray(payload['scriptTrees']) ? payload['scriptTrees'] : null
  if (scriptTrees === null) {
    throw new Error('TavernHelper replaceScriptTrees expects a scriptTrees array')
  }
  const nodes = scriptTrees as readonly ScriptTreeNode[]
  if (type === 'preset') {
    const name = await activePresetForWrite(character)
    return { scriptTrees: (await tavernRpc.call('preset.scripts.put', { name, scriptTrees: nodes })).scriptTrees }
  }
  if (type === 'global') {
    return { scriptTrees: (await tavernRpc.call('script.globalTrees.put', { scriptTrees: nodes })).scriptTrees }
  }
  if (type !== 'character') {
    throw new Error(`TavernHelper script tree type "${type}" is not character, preset or global`)
  }
  const result = await tavernRpc.call('character.scripts.put', {
    name: character,
    scripts: nodes,
  })
  return { scriptTrees: result.scripts }
}

const patchScriptTree = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly scriptTrees: readonly unknown[] }> => {
  const scriptId = typeof payload['scriptId'] === 'string' ? payload['scriptId'] : ''
  if (scriptId === '') {
    throw new Error('TavernHelper scripts.patch needs a scriptId')
  }
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(payload)) {
    if (key !== 'scriptId') {
      patch[key] = value
    }
  }
  const result = await tavernRpc.call('character.scripts.patch', {
    name: character,
    scriptId,
    patch,
  })
  return { scriptTrees: result.scripts }
}

const modelList = async (payload: Readonly<Record<string, unknown>>): Promise<{ readonly models: readonly string[] }> => {
  const baseUrl = typeof payload['apiurl'] === 'string' ? payload['apiurl'].trim() : ''
  if (baseUrl === '') {
    throw new Error('TavernHelper getModelList needs custom_api.apiurl')
  }
  const apiKey = typeof payload['key'] === 'string' ? payload['key'] : ''
  const result = await tavernRpc.call('provider.models', {
    endpoint: { kind: 'openai-compatible', baseUrl, apiKey },
  })
  return { models: result.models }
}

/** The JSR generation config as the script handler's messages array. */
const generationMessagesOf = (
  config: Readonly<Record<string, unknown>>
): readonly { readonly role: 'system' | 'user' | 'assistant'; readonly content: string }[] => {
  if (Array.isArray(config['messages'])) {
    return config['messages'].flatMap((entry) => {
      if (!isRecord(entry) || typeof entry['content'] !== 'string') {
        return []
      }
      const role = entry['role']
      return role === 'system' || role === 'user' || role === 'assistant'
        ? [{ role, content: entry['content'] }]
        : []
    })
  }
  const messages: { role: 'system' | 'user' | 'assistant'; content: string }[] = []
  const injects = Array.isArray(config['injects']) ? config['injects'] : []
  for (const inject of injects) {
    if (!isRecord(inject) || typeof inject['content'] !== 'string' || inject['position'] === 'none') {
      continue
    }
    const role = inject['role']
    messages.push({
      role: role === 'user' || role === 'assistant' ? role : 'system',
      content: inject['content'],
    })
  }
  const overrides = isRecord(config['overrides']) ? config['overrides'] : null
  const history = overrides !== null && isRecord(overrides['chat_history']) ? overrides['chat_history'] : null
  const prompts = history !== null && Array.isArray(history['prompts']) ? history['prompts'] : []
  for (const prompt of prompts) {
    if (!isRecord(prompt) || typeof prompt['content'] !== 'string') {
      continue
    }
    const role = prompt['role']
    messages.push({
      role: role === 'system' || role === 'assistant' ? role : 'user',
      content: prompt['content'],
    })
  }
  if (typeof config['system_prompt'] === 'string' && config['system_prompt'].trim() !== '') {
    messages.unshift({ role: 'system', content: config['system_prompt'] })
  }
  if (typeof config['user_input'] === 'string' && config['user_input'] !== '') {
    messages.push({ role: 'user', content: config['user_input'] })
  }
  return messages
}

const generateText = async (
  character: string,
  chatId: string,
  payload: Readonly<Record<string, unknown>>,
  active: Set<string>,
  emit: (event: string, args: readonly unknown[]) => void
): Promise<{ readonly text: string }> => {
  const config = isRecord(payload['config']) ? payload['config'] : null
  if (config === null) {
    throw new Error('TavernHelper generate expects a config object')
  }
  const custom = isRecord(config['custom_api']) ? config['custom_api'] : null
  const baseUrl = custom !== null && typeof custom['apiurl'] === 'string' ? custom['apiurl'].trim() : ''
  const model = custom !== null && typeof custom['model'] === 'string' ? custom['model'].trim() : ''
  if (baseUrl === '' || model === '') {
    throw new Error('TavernHelper generate needs custom_api { apiurl, model }')
  }
  const provider: AgentProvider = {
    kind: 'openai-compatible',
    baseUrl,
    apiKey: custom !== null && typeof custom['key'] === 'string' ? custom['key'] : '',
    model,
    temperature: typeof config['temperature'] === 'number' ? config['temperature'] : 1,
    maxTokens:
      typeof config['max_tokens'] === 'number'
        ? config['max_tokens']
        : typeof config['max_response_length'] === 'number'
          ? config['max_response_length']
          : 1024,
    reasoningEffort: 'off',
  }
  const generationId =
    typeof config['generation_id'] === 'string' && config['generation_id'] !== ''
      ? config['generation_id']
      : `helper-${crypto.randomUUID()}`
  active.add(generationId)
  const unsubscribe = tavernRpc.subscribeScriptEvents((event) => {
    if (event.generationId !== generationId) {
      return
    }
    switch (event.event) {
      case 'started':
        emit(TAVERN_EVENT.GENERATION_STARTED, [generationId])
        break
      case 'delta':
        if (event.text !== null) {
          emit(TAVERN_EVENT.STREAM_TOKEN_RECEIVED_INCREMENTALLY, [event.text, generationId])
        }
        break
      case 'done':
        if (event.text !== null) {
          emit(TAVERN_EVENT.STREAM_TOKEN_RECEIVED_FULLY, [event.text, generationId])
        }
        break
      case 'stopped':
      case 'error':
        emit(TAVERN_EVENT.GENERATION_STOPPED, [generationId])
        break
    }
  })
  try {
    return await tavernRpc.call('script.generate', {
      generationId,
      provider,
      config: { ...config, messages: generationMessagesOf(config) },
      character,
      chatId,
    })
  } finally {
    unsubscribe()
    active.delete(generationId)
  }
}

const composerTarget = (chat: ChatView): string => {
  const activeId = useChatStore.getState().activeId
  const parsed = activeId === null ? null : parseSessionId(activeId)
  if (activeId === null || parsed === null || parsed.character !== chat.character || parsed.chatId !== chat.chatId) {
    throw new Error('TavernHelper composer control needs the chat this card script belongs to to be open')
  }
  return activeId
}

const idbKey = (raw: unknown): string | number => {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw new Error('TavernHelper virtual IndexedDB keys must be strings or numbers')
  }
  return raw
}

/**
 * Asset-pack databases moved from per-card scopes to a shared scope. If an
 * older download still lives under the card, promote it on first read instead
 * of making the frontend fetch hundreds of megabytes again.
 */
const readIdbRecordWithLegacy = async (
  character: string,
  databaseName: string,
  storeName: string,
  key: string | number
): Promise<FrontendIdbRecord | undefined> => {
  const scope = frontendIdbScope(character, databaseName)
  const record = await getFrontendIdbRecord(scope, databaseName, storeName, key)
  if (record !== undefined || scope === character) {
    return record
  }
  const legacy = await getFrontendIdbRecord(character, databaseName, storeName, key)
  if (legacy === undefined) {
    return undefined
  }
  await putFrontendIdbRecord(
    scope,
    databaseName,
    storeName,
    key,
    legacy.format,
    legacy.bytes,
    legacy.meta
  )
  await deleteFrontendIdbRecord(character, databaseName, storeName, key)
  return legacy
}

export const installTavernHelperBridge = (options: TavernHelperBridgeOptions): TavernHelperBridge => {
  const { frame, token, character, mode, onFramePrefs } = options
  const messageOps: ReadonlySet<string> = new Set(MESSAGE_FRONTEND_OPS)
  const messageFrontendWritesEnabled = (): boolean =>
    useChatStore.getState().settings?.allowMessageFrontendWrites === true
  let disposed = false
  // The prelude already serializes its own writes; this keeps two frames' worth of
  // messages from interleaving their read-modify-write of the chat variable map.
  let writeChain: Promise<unknown> = Promise.resolve()
  const activeGenerations = new Set<string>()

  const post = (
    message: Readonly<Record<string, unknown>>,
    transfer: readonly Transferable[] = []
  ): void => {
    if (disposed) {
      return
    }
    frame.contentWindow?.postMessage(message, '*', [...transfer])
  }

  interface FrameTemplateResult {
    readonly ok: boolean
    readonly text: string
    readonly writes: readonly TavernSandboxWrite[]
    readonly error: string
  }

  const pendingTemplates = new Map<
    string,
    {
      readonly resolve: (result: FrameTemplateResult) => void
      readonly reject: (error: Error) => void
      readonly timer: ReturnType<typeof setTimeout>
    }
  >()

  /**
   * Evaluates EJS in this same card iframe. The worker only prepares a
   * data-only payload and persists returned writes; provider settings and API
   * keys never enter the frame.
   */
  const renderTemplateInFrame = async (
    chat: ChatView,
    payload: Readonly<Record<string, unknown>>
  ): Promise<{ readonly text: string }> => {
    const code = payload['code']
    if (typeof code !== 'string' || code === '') {
      throw new Error('TavernHelper template.render needs the template code as a string')
    }
    const prepared: TavernTemplatePayload = await tavernRpc.call('template.prepare', {
      code,
      context: isRecord(payload['context']) ? payload['context'] : {},
      character: chat.character,
      chatId: chat.chatId,
    })
    const target = frame.contentWindow
    if (target === null) {
      throw new Error('TavernHelper template.render needs a mounted card iframe')
    }
    const id = `ejs-${crypto.randomUUID()}`
    const { promise, resolve, reject } = Promise.withResolvers<FrameTemplateResult>()
    const timer = setTimeout(() => {
      if (pendingTemplates.delete(id)) {
        reject(new Error('The card iframe did not render the template within 30 seconds'))
      }
    }, 30_000)
    pendingTemplates.set(id, {
      resolve,
      reject: (error) => reject(error),
      timer,
    })
    try {
      target.postMessage({ type: TEMPLATE_EJS_MESSAGE, token, id, ...prepared }, '*')
    } catch (error) {
      clearTimeout(timer)
      pendingTemplates.delete(id)
      throw error
    }
    const result = await promise
    if (!result.ok) {
      throw new Error(result.error === '' ? 'Template rendering failed in the card iframe' : result.error)
    }
    if (result.writes.length > 0) {
      await tavernRpc.call('template.apply', {
        character: chat.character,
        chatId: chat.chatId,
        writes: result.writes,
      })
      // Keep the iframe's snapshot in step with the variables the template wrote.
      void refresh()
    }
    return { text: result.text }
  }

  // Binary IndexedDB rows are asset packs; transfer the buffer instead of
  // cloning hundreds of megabytes twice on the way back to the iframe.
  const resultTransfer = (value: unknown): readonly Transferable[] => {
    if (!isRecord(value)) {
      return []
    }
    const record = value['record']
    if (!isRecord(record)) {
      return []
    }
    const bytes = record['bytes']
    return bytes instanceof ArrayBuffer ? [bytes] : []
  }

  const dispatch = async (
    op: string,
    payload: Readonly<Record<string, unknown>>
  ): Promise<unknown> => {
    if (mode === 'message' && !messageOps.has(op) && !messageFrontendWritesEnabled()) {
      throw new Error(
        `TavernHelper op "${op}" is not available to a message frontend; enable "Allow message frontend writes" in Settings → Defaults or run the card script to use it`
      )
    }
    if (mode === 'message' && op === 'character.get' && !isCurrentCharacterRef(payload['name'], character)) {
      throw new Error(
        'TavernHelper op "character.get" can only read the current character from a message frontend'
      )
    }
    switch (op) {
      case 'snapshot': {
        const state = await readState(character)
        return mode === 'message' ? buildMessageSnapshot(state) : buildSnapshot(state)
      }
      case 'variables.replace': {
        const next = writeChain.then(
          () => replaceVariables(character, payload),
          () => replaceVariables(character, payload)
        )
        writeChain = next.catch(() => undefined)
        return next
      }
      case 'character.get':
        return readCharacterResult(character, payload['name'])
      case 'character.create':
        return createCharacterAsset(character, payload)
      case 'character.createOrReplace':
        return createOrReplaceCharacterAsset(character, payload)
      case 'character.replace':
        return replaceCharacterAsset(character, payload)
      case 'character.delete':
        return deleteCharacterAsset(character, payload)
      case 'lorebook.get':
        return readWorld(character, payload['name'], mode === 'message')
      case 'lorebook.put':
        return replaceWorldEntries(payload)
      case 'lorebook.create':
        return createWorldBook(payload)
      case 'lorebook.delete':
        return deleteWorldBook(payload)
      case 'chat.world.set': {
        const chat = requireChat(await readSelectedChat(character), 'setChatLorebook')
        return setChatWorldBook(chat.character, chat.chatId, payload)
      }
      case 'scripts.put':
        return putScriptTrees(character, payload)
      case 'scripts.patch':
        return patchScriptTree(character, payload)
      case 'presets.put':
        return putPreset(payload)
      case 'personas.put':
        return putPersona(payload)
      case 'regex.put-session':
        return putSessionRegex(character, payload)
      case 'messages.set': {
        const updates = Array.isArray(payload['messages']) ? payload['messages'] : null
        if (updates === null) {
          throw new Error('TavernHelper setChatMessages expects a messages array')
        }
        return helperMutation(await applyMessageUpdates(character, updates))
      }
      case 'messages.create':
        return helperMutation(await createMessages(character, payload))
      case 'messages.delete':
        return helperMutation(await deleteMessages(character, payload))
      case 'messages.rotate': {
        const chat = requireChat(await readSelectedChat(character), 'rotateChatMessages')
        return helperMutation(await rotateHelperMessages(chat.character, chat.chatId, payload))
      }
      case 'mvu.replace': {
        const chat = requireChat(await readSelectedChat(character), 'Mvu.replaceMvuData')
        if (!isRecord(payload['statData'])) {
          throw new Error('TavernHelper Mvu.replaceMvuData expects an object statData')
        }
        const replaced = await tavernRpc.call('chat.mvuReplace', {
          character: chat.character,
          chatId: chat.chatId,
          statData: payload['statData'],
        })
        return { stat_data: replaced.statData }
      }
      case 'models':
        return modelList(payload)
      case 'generate': {
        const chat = requireChat(await readSelectedChat(character), 'generate')
        return generateText(chat.character, chat.chatId, payload, activeGenerations, emitEvent)
      }
      case 'generate.stop': {
        const generationId = typeof payload['generationId'] === 'string' ? payload['generationId'] : ''
        if (generationId === '') {
          return { stopped: false }
        }
        activeGenerations.delete(generationId)
        return tavernRpc.call('script.abort', { generationId })
      }
      case 'generate.stop-all': {
        const ids = [...activeGenerations]
        activeGenerations.clear()
        let stopped = 0
        for (const generationId of ids) {
          const result = await readQuietly(
            'helper.generate_stop_failed',
            () => tavernRpc.call('script.abort', { generationId }),
            { stopped: false }
          )
          if (result.stopped) {
            stopped += 1
          }
        }
        return { stopped }
      }
      case 'iframe.list':
        return { iframes: [...helperFrames.keys()] }
      case 'iframe.broadcast': {
        const event = typeof payload['event'] === 'string' ? payload['event'] : ''
        if (event === '') {
          throw new Error('TavernHelper iframe.broadcast needs an event name')
        }
        const args = Array.isArray(payload['args']) ? payload['args'] : []
        const target = typeof payload['target'] === 'string' ? payload['target'] : null
        let delivered = 0
        for (const helperFrame of helperFrames.values()) {
          if (target !== null && helperFrame.token !== target) {
            continue
          }
          try {
            helperFrame.source.postMessage(
              { type: HELPER_EVENT_MESSAGE, token: helperFrame.token, event, args },
              '*'
            )
            delivered += 1
          } catch (cause) {
            logWarn('helper.iframe_broadcast_skipped', {
              token: helperFrame.token,
              message: describe(cause),
            })
          }
        }
        return { delivered }
      }
      case 'composer.fill': {
        const chat = requireChat(await readSelectedChat(character), 'composer.fill')
        const sessionId = composerTarget(chat)
        setDraftText(sessionId, typeof payload['text'] === 'string' ? payload['text'] : '')
        return {}
      }
      case 'composer.send': {
        const chat = requireChat(await readSelectedChat(character), 'composer.send')
        composerTarget(chat)
        const text = typeof payload['text'] === 'string' ? payload['text'] : ''
        if (text.trim() === '') {
          throw new Error('TavernHelper composer.send needs non-empty text')
        }
        const sent = await sendMessage(text)
        if (!sent) {
          throw new Error('TavernHelper composer.send could not start a reply in this chat')
        }
        return { sent: true }
      }
      case 'slash': {
        const chat = await readSelectedChat(character)
        return runSlash(chat, payload)
      }
      case 'template.render': {
        const chat = await readSelectedChat(character)
        if (chat === null) {
          throw new Error('TavernHelper template.render needs an existing chat for this character')
        }
        return renderTemplateInFrame(chat, payload)
      }
      case 'frame.prefs':
        // A stopped frame's late preference must not resize the next run's frame.
        return disposed ? {} : framePrefs(payload, onFramePrefs)
      case 'storage.set': {
        const storage = payload['storage']
        if (!isRecord(storage)) {
          throw new Error('TavernHelper storage.set expects a storage object')
        }
        const next: Record<string, string> = {}
        for (const [key, value] of Object.entries(storage)) {
          if (typeof value !== 'string') {
            throw new Error(`TavernHelper storage.set value for "${key}" is not a string`)
          }
          next[key] = value
        }
        writeFrontendStorage(character, next)
        return {}
      }
      case 'idb.open': {
        const name = typeof payload['name'] === 'string' ? payload['name'] : ''
        if (name === '') {
          throw new Error('TavernHelper idb.open needs a database name')
        }
        const requested =
          typeof payload['version'] === 'number' && Number.isFinite(payload['version'])
            ? Math.max(1, Math.floor(payload['version']))
            : 1
        return openFrontendIdb(frontendIdbScope(character, name), name, requested)
      }
      case 'idb.store.create': {
        const name = typeof payload['db'] === 'string' ? payload['db'] : ''
        const storeName = typeof payload['store'] === 'string' ? payload['store'] : ''
        if (name === '' || storeName === '') {
          throw new Error('TavernHelper idb.store.create needs db and store')
        }
        await createFrontendIdbStore(
          frontendIdbScope(character, name),
          name,
          storeName,
          typeof payload['keyPath'] === 'string' ? payload['keyPath'] : '',
          isRecord(payload['indexes']) ? payload['indexes'] : {}
        )
        return {}
      }
      case 'idb.keys': {
        const name = typeof payload['db'] === 'string' ? payload['db'] : ''
        const storeName = typeof payload['store'] === 'string' ? payload['store'] : ''
        if (name === '' || storeName === '') {
          throw new Error('TavernHelper idb.keys needs db and store')
        }
        const scope = frontendIdbScope(character, name)
        const keys = await frontendIdbKeys(scope, name, storeName)
        if (keys.length > 0 || scope === character) {
          return { keys }
        }
        const legacyKeys = await frontendIdbKeys(character, name, storeName)
        for (const key of legacyKeys) {
          await readIdbRecordWithLegacy(character, name, storeName, key)
        }
        return { keys: legacyKeys }
      }
      case 'idb.get': {
        const name = typeof payload['db'] === 'string' ? payload['db'] : ''
        const storeName = typeof payload['store'] === 'string' ? payload['store'] : ''
        if (name === '' || storeName === '') {
          throw new Error('TavernHelper idb.get needs db and store')
        }
        const record = await readIdbRecordWithLegacy(
          character,
          name,
          storeName,
          idbKey(payload['key'])
        )
        return record === undefined
          ? {}
          : { record: { ...record.meta, format: record.format, bytes: record.bytes } }
      }
      case 'idb.put': {
        const name = typeof payload['db'] === 'string' ? payload['db'] : ''
        const storeName = typeof payload['store'] === 'string' ? payload['store'] : ''
        const bytes = payload['bytes']
        if (name === '' || storeName === '') {
          throw new Error('TavernHelper idb.put needs db and store')
        }
        if (!(bytes instanceof ArrayBuffer)) {
          throw new Error('TavernHelper idb.put expects an ArrayBuffer record')
        }
        const meta = isRecord(payload['meta']) ? payload['meta'] : {}
        const format = typeof meta['format'] === 'string' ? meta['format'] : ''
        const key = idbKey(payload['key'])
        try {
          await putFrontendIdbRecord(
            frontendIdbScope(character, name),
            name,
            storeName,
            key,
            format,
            bytes,
            meta
          )
        } catch (cause) {
          logWarn('helper.idb_put_failed', {
            character,
            database: name,
            store: storeName,
            bytes: bytes.byteLength,
            message: describe(cause),
          })
          throw cause
        }
        return { key }
      }
      case 'idb.delete': {
        const name = typeof payload['db'] === 'string' ? payload['db'] : ''
        const storeName = typeof payload['store'] === 'string' ? payload['store'] : ''
        if (name === '' || storeName === '') {
          throw new Error('TavernHelper idb.delete needs db and store')
        }
        await deleteFrontendIdbRecord(frontendIdbScope(character, name), name, storeName, idbKey(payload['key']))
        return {}
      }
      case 'idb.clear': {
        const name = typeof payload['db'] === 'string' ? payload['db'] : ''
        const storeName = typeof payload['store'] === 'string' ? payload['store'] : ''
        if (name === '' || storeName === '') {
          throw new Error('TavernHelper idb.clear needs db and store')
        }
        await clearFrontendIdbStore(frontendIdbScope(character, name), name, storeName)
        return {}
      }
      case 'idb.delete-db': {
        const name = typeof payload['db'] === 'string' ? payload['db'] : ''
        if (name === '') {
          throw new Error('TavernHelper idb.delete-db needs a database name')
        }
        await deleteFrontendIdbDatabase(frontendIdbScope(character, name), name)
        return {}
      }
      default:
        throw new Error(`TavernHelper op "${op}" is not supported by this host`)
    }
  }

  let previousSnapshot: Readonly<Record<string, unknown>> | null = null

  const emitEvent = (event: string, args: readonly unknown[]): void => {
    post({ type: HELPER_EVENT_MESSAGE, token, event, args })
  }

  const onMessage = (event: MessageEvent<unknown>): void => {
    if (disposed || event.source !== frame.contentWindow) {
      return
    }
    const data = event.data
    if (!isRecord(data) || data['token'] !== token) {
      return
    }
    if (data['type'] === HELPER_BUTTONS_MESSAGE) {
      const scriptId = typeof data['scriptId'] === 'string' ? data['scriptId'] : ''
      options.onScriptButtons?.(scriptId, helperButtonsOf(data['buttons']))
      return
    }
    if (data['type'] === TEMPLATE_EJS_RESULT_MESSAGE) {
      const id = data['id']
      const entry = typeof id === 'string' ? pendingTemplates.get(id) : undefined
      if (entry === undefined || typeof id !== 'string') {
        return
      }
      pendingTemplates.delete(id)
      clearTimeout(entry.timer)
      try {
        entry.resolve({
          ok: data['ok'] === true,
          text: typeof data['text'] === 'string' ? data['text'] : '',
          writes: templateWritesOf(data['writes']),
          error: typeof data['error'] === 'string' ? data['error'] : '',
        })
      } catch (error) {
        entry.reject(error instanceof Error ? error : new Error(String(error)))
      }
      return
    }
    if (data['type'] !== HELPER_MESSAGE) {
      return
    }
    const id = data['id']
    const op = data['op']
    if (typeof id !== 'string' || typeof op !== 'string') {
      return
    }
    const payload = isRecord(data['payload']) ? data['payload'] : {}
    void dispatch(op, payload).then(
      (value) => {
        post({ type: HELPER_RESULT_MESSAGE, token, id, ok: true, value }, resultTransfer(value))
        if (SNAPSHOT_MUTATING_OPS[op] === true) {
          void refresh()
        }
      },
      (cause: unknown) => {
        post({ type: HELPER_RESULT_MESSAGE, token, id, ok: false, message: describe(cause) })
      }
    )
  }

  let refreshSequence = 0

  const refresh = async (): Promise<void> => {
    if (disposed) {
      return
    }
    const sequence = refreshSequence + 1
    refreshSequence = sequence
    try {
      const state = await readState(character)
      if (disposed || sequence !== refreshSequence) {
        return
      }
      const snapshot = mode === 'message' ? buildMessageSnapshot(state) : buildSnapshot(state)
      post({ type: HELPER_SNAPSHOT_MESSAGE, token, snapshot })
      emitSnapshotDiff(previousSnapshot, snapshot, emitEvent)
      previousSnapshot = snapshot
    } catch (cause) {
      logWarn('helper.snapshot_failed', { character, message: describe(cause) })
    }
  }

  window.addEventListener('message', onMessage)
  const source = frame.contentWindow
  if (source !== null) {
    helperFrames.set(token, {
      token,
      character,
      scriptId: options.scriptId,
      scriptName: options.scriptName,
      source,
    })
  }
  const ready = refresh()

  return {
    ready,
    refresh,
    get supportedOps(): readonly string[] {
      return mode === 'message' && !messageFrontendWritesEnabled()
        ? MESSAGE_FRONTEND_OPS
        : SUPPORTED_TAVERN_HELPER_OPS
    },
    dispose: () => {
      disposed = true
      helperFrames.delete(token)
      window.removeEventListener('message', onMessage)
      for (const entry of pendingTemplates.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error('The card iframe was disposed before the template finished'))
      }
      pendingTemplates.clear()
    },
  }
}
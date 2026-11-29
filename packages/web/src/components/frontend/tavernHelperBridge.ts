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
 * - `snapshot`: the state the prelude's synchronous getters read (character,
 *   chat messages, chat variables, worlds, presets, personas, regexes, script
 *   trees). `refresh` pushes the same snapshot after the frame loads because the
 *   prelude's first request can race the listener.
 * - `variables.replace` with `scope: 'chat'`: persisted through `chat.variables`.
 *   Other scopes (global/message/character/script) have no store on this host.
 * - `character.get`: the card data in SillyTavern field names.
 * - `lorebook.get`: one world book's entries through `world.read`.
 * - `slash`: `script.slash` over the character's chat.
 * - `template.render`: EJS through `template.render`.
 * - `frame.prefs`: the iframe height/hidden preference the prelude reports for
 *   `window.frameElement.style`.
 *
 * Every other op loses explicitly: the prelude rejects the card's promise with
 * the reply message. That covers chat message writes, script/preset/persona/
 * world writes, MVU writes, generation, model listing, cross-iframe broadcast
 * and composer control, none of which this dialog is allowed to perform.
 */
import type {
  CharacterCardInput,
  CharacterSummary,
  CharacterView,
  ChatMessageView,
  ChatVariableValue,
  ChatView,
  PersonaView,
  PresetDetailView,
  PresetView,
  RegexScriptEntry,
  TavernSettings,
  WorldEntry,
  WorldView,
} from '@dsc/contracts'
import { logWarn } from '../../services/log.js'
import { parseSessionId, useChatStore } from '../../services/chat/state.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { isRecord } from '../../utils/records.js'

// These three names are the vendored wire contract (`@dsh-soulmojito/jsr`);
// web does not depend on that package, so the e2e bridge spec is what keeps them
// honest end to end.
const HELPER_MESSAGE = 'dsh-soulmojito:helper'
const HELPER_RESULT_MESSAGE = 'dsh-soulmojito:helper-result'
const HELPER_SNAPSHOT_MESSAGE = 'dsh-soulmojito:helper-snapshot'

const MIN_FRAME_HEIGHT = 120
const MAX_FRAME_HEIGHT = 720

/** The ops this host answers; every other op is rejected with an explicit error. */
export const SUPPORTED_TAVERN_HELPER_OPS = [
  'snapshot',
  'variables.replace',
  'character.get',
  'lorebook.get',
  'slash',
  'template.render',
  'frame.prefs',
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
  readonly onFramePrefs: (prefs: FramePrefs) => void
}

export interface TavernHelperBridge {
  /** Rebuilds and pushes a snapshot; safe to call after `dispose` (then a no-op). */
  readonly refresh: () => Promise<void>
  readonly dispose: () => void
  readonly supportedOps: readonly string[]
}

const isScalar = (value: unknown): value is ChatVariableValue =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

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
  data: {},
})

const objectOf = (value: unknown): Readonly<Record<string, unknown>> =>
  isRecord(value) ? value : {}

const cardExtensions = (raw: Readonly<Record<string, unknown>> | null): Readonly<Record<string, unknown>> =>
  objectOf(objectOf(raw?.['data'])['extensions'])

const embeddedWorldName = (raw: Readonly<Record<string, unknown>> | null): string | null => {
  const book = objectOf(objectOf(raw?.['data'])['character_book'])
  return typeof book['name'] === 'string' && book['name'].trim() !== '' ? book['name'].trim() : null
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
 * The chat the script observes: the open chat when it belongs to this card, else
 * the card's most recently updated chat. A card with no chat yet yields null and
 * every chat-dependent op fails explicitly instead of inventing one.
 */
const readSelectedChat = async (character: string): Promise<ChatView | null> => {
  const state = useChatStore.getState()
  if (state.activeId !== null && state.activeCharacter === character) {
    const parsed = parseSessionId(state.activeId)
    if (parsed !== null && parsed.character === character) {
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
}

const readState = async (character: string): Promise<BridgeState> => {
  const [view, settings, characters, worlds, presets, personas, regex, raw, chat] = await Promise.all([
    tavernRpc.call('character.read', { name: character }),
    tavernRpc.call('settings.read', null),
    readQuietly('helper.characters_failed', () => tavernRpc.call('character.list', null), []),
    readQuietly('helper.worlds_failed', () => tavernRpc.call('world.list', null), []),
    readQuietly('helper.presets_failed', () => tavernRpc.call('preset.list', null), []),
    readQuietly('helper.personas_failed', () => tavernRpc.call('persona.list', null), []),
    readQuietly('helper.regex_failed', () => tavernRpc.call('regex.list', { character }), []),
    readRawCard(character),
    readSelectedChat(character),
  ])
  const details = await Promise.all(
    presets.map((preset) =>
      readQuietly('helper.preset_read_failed', () => tavernRpc.call('preset.read', { name: preset.name }), null)
    )
  )
  const presetValues: Record<string, unknown> = {}
  for (const detail of details) {
    if (detail !== null) {
      presetValues[detail.name] = helperPreset(detail)
    }
  }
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
      // No RPC owns global/character/message variables; leaving them empty keeps
      // the getters honest instead of serving a private in-memory copy.
      global: {},
      chat: state.chat?.variables ?? {},
      message: {},
      character: {},
    },
    characterData: data,
    scriptTrees: trees,
    scriptTreesByType: { character: trees, preset: null, global: null },
    presets: {
      names: state.presets.map((preset) => preset.name),
      active: state.settings.activePreset === '' ? null : state.settings.activePreset,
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
    scriptVariables: {},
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

const readCharacterResult = async (
  character: string,
  requested: unknown
): Promise<Readonly<Record<string, unknown>>> => {
  const name = typeof requested === 'string' && requested !== '' ? requested : 'current'
  const target = name === 'current' ? character : name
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

const readWorld = async (
  character: string,
  requested: unknown
): Promise<{ readonly entries: readonly WorldEntry[] }> => {
  let name = typeof requested === 'string' ? requested.trim() : ''
  if (name === '') {
    const view = await tavernRpc.call('character.read', { name: character })
    const raw = await readRawCard(character)
    name = view.world ?? embeddedWorldName(raw) ?? ''
  }
  if (name === '') {
    throw new Error('TavernHelper lorebook.get needs a world book name: this character links no world book')
  }
  const detail = await tavernRpc.call('world.read', { name })
  return { entries: detail.entries }
}

const runSlash = async (
  character: string,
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
    character,
    chatId: chat.chatId,
  })
  return { output: result.output }
}

const renderTemplate = async (
  character: string,
  chat: ChatView | null,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly text: string }> => {
  if (typeof payload['code'] !== 'string') {
    throw new Error('TavernHelper template.render needs the template code as a string')
  }
  if (chat === null) {
    throw new Error('TavernHelper template.render needs an existing chat for this character')
  }
  const result = await tavernRpc.call('template.render', {
    code: payload['code'],
    context: isRecord(payload['context']) ? payload['context'] : {},
    character,
    chatId: chat.chatId,
  })
  return { text: result.text }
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

const replaceVariables = async (
  character: string,
  payload: Readonly<Record<string, unknown>>
): Promise<{ readonly variables: Readonly<Record<string, ChatVariableValue>> }> => {
  const scope = typeof payload['scope'] === 'string' ? payload['scope'] : 'chat'
  if (scope !== 'chat') {
    throw new Error(
      `TavernHelper variable scope "${scope}" is not supported by this host; only chat variables persist`
    )
  }
  const variables = scalarVariables(payload['variables'])
  const chat = await readSelectedChat(character)
  if (chat === null) {
    throw new Error('TavernHelper variable write needs an existing chat for this character')
  }
  const updated = await tavernRpc.call('chat.variables', {
    character,
    chatId: chat.chatId,
    variables,
  })
  return { variables: updated.variables }
}

export const installTavernHelperBridge = (options: TavernHelperBridgeOptions): TavernHelperBridge => {
  const { frame, token, character, onFramePrefs } = options
  let disposed = false
  // The prelude already serializes its own writes; this keeps two frames' worth of
  // messages from interleaving their read-modify-write of the chat variable map.
  let writeChain: Promise<unknown> = Promise.resolve()

  const post = (message: Readonly<Record<string, unknown>>): void => {
    if (disposed) {
      return
    }
    frame.contentWindow?.postMessage(message, '*')
  }

  const dispatch = async (
    op: string,
    payload: Readonly<Record<string, unknown>>
  ): Promise<unknown> => {
    switch (op) {
      case 'snapshot': {
        const state = await readState(character)
        return buildSnapshot(state)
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
      case 'lorebook.get':
        return readWorld(character, payload['name'])
      case 'slash': {
        const chat = await readSelectedChat(character)
        return runSlash(character, chat, payload)
      }
      case 'template.render': {
        const chat = await readSelectedChat(character)
        return renderTemplate(character, chat, payload)
      }
      case 'frame.prefs':
        // A stopped frame's late preference must not resize the next run's frame.
        return disposed ? {} : framePrefs(payload, onFramePrefs)
      default:
        throw new Error(`TavernHelper op "${op}" is not supported by this host`)
    }
  }

  const onMessage = (event: MessageEvent<unknown>): void => {
    if (disposed || event.source !== frame.contentWindow) {
      return
    }
    const data = event.data
    if (!isRecord(data) || data['type'] !== HELPER_MESSAGE || data['token'] !== token) {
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
        post({ type: HELPER_RESULT_MESSAGE, token, id, ok: true, value })
      },
      (cause: unknown) => {
        post({ type: HELPER_RESULT_MESSAGE, token, id, ok: false, message: describe(cause) })
      }
    )
  }

  const refresh = async (): Promise<void> => {
    if (disposed) {
      return
    }
    try {
      const state = await readState(character)
      if (disposed) {
        return
      }
      post({ type: HELPER_SNAPSHOT_MESSAGE, token, snapshot: buildSnapshot(state) })
    } catch (cause) {
      logWarn('helper.snapshot_failed', { character, message: describe(cause) })
    }
  }

  window.addEventListener('message', onMessage)
  void refresh()

  return {
    refresh,
    supportedOps: SUPPORTED_TAVERN_HELPER_OPS,
    dispose: () => {
      disposed = true
      window.removeEventListener('message', onMessage)
    },
  }
}
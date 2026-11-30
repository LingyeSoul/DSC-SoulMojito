import type {
  CharacterCardInput,
  CharacterSummary,
  CharacterView,
  ChatSummaryView,
  ChatView,
  TavernBootstrap,
  TavernSettingsPatch,
} from '@dsc/contracts'
import { showToast } from '../../components/base/toastState.js'
import { tavernRpc } from '../tavern/rpc.js'
import { logWarn } from '../log.js'
import { omit } from '../../utils/records.js'
import { excerpt } from '../../utils/excerpt.js'
import { readFileBytes } from '../../utils/files.js'
import { clearSpeaker } from './drafts.js'
import { errorMessage, reportError } from './report.js'
import { sessionIdOf, useChatStore } from './state.js'

const ACTIVE_CHARACTER_KEY = 'soulmojito:active-character'
const LAST_CHAT_KEY = 'soulmojito:last-chat'
/** List previews read one line of the latest message, the same length the runtime stores. */
const SUMMARY_EXCERPT_LENGTH = 80

const { getState: get, setState: set } = useChatStore

const readSelection = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const writeSelection = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Not writable: the selection then starts fresh on the next visit.
  }
}

/** The chat to reopen per character, remembered from the previous visit. */
const readLastChats = (): Readonly<Record<string, string>> => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LAST_CHAT_KEY) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) {
      return {}
    }
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    )
  } catch {
    return {}
  }
}

const withoutKey = (record: Readonly<Record<string, string>>, key: string): Record<string, string> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))

const rememberLastChat = (character: string, chatId: string | null): void => {
  const current = readLastChats()
  const next = chatId === null ? withoutKey(current, character) : { ...current, [character]: chatId }
  writeSelection(LAST_CHAT_KEY, JSON.stringify(next))
}

const sortChats = (chats: readonly ChatSummaryView[]): readonly ChatSummaryView[] =>
  [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

const setChatList = (character: string, chats: readonly ChatSummaryView[]): void => {
  set((state) => ({ chatLists: { ...state.chatLists, [character]: sortChats(chats) } }))
}

/** Inserts or replaces one chat in its character's list. */
export const upsertChatSummary = (summary: ChatSummaryView): void => {
  const current = get().chatLists[summary.character] ?? []
  setChatList(summary.character, [
    ...current.filter((entry) => entry.chatId !== summary.chatId),
    summary,
  ])
}

export const dropChatSummary = (character: string, chatId: string): void => {
  set((state) => {
    const current = state.chatLists[character]
    if (current === undefined) {
      return state
    }
    return {
      chatLists: {
        ...state.chatLists,
        [character]: current.filter((entry) => entry.chatId !== chatId),
      },
    }
  })
}

/** Updates a list row from a chat view: the count, the time and the excerpt of its last message. */
const touchChatSummary = (chat: ChatView): void => {
  set((state) => {
    const current = state.chatLists[chat.character]
    if (current === undefined || !current.some((entry) => entry.chatId === chat.chatId)) {
      return state
    }
    const last = chat.messages.at(-1)
    return {
      chatLists: {
        ...state.chatLists,
        [chat.character]: current.map((entry) =>
          entry.chatId === chat.chatId
            ? {
                ...entry,
                messageCount: chat.messages.length,
                updatedAt: last?.sendDate ?? entry.updatedAt,
                excerpt: last === undefined ? '' : excerpt(last.displayText, SUMMARY_EXCERPT_LENGTH),
              }
            : entry
        ),
      },
    }
  })
}

/** Stores a chat view and refreshes its row in the chat list. */
export const applyChat = (chat: ChatView): void => {
  const sessionId = sessionIdOf(chat.character, chat.chatId)
  set((state) => ({
    chats: { ...state.chats, [sessionId]: chat },
    chatErrors: omit(state.chatErrors, (key) => key === sessionId),
  }))
  touchChatSummary(chat)
}

/* ------------------------------- avatars ------------------------------- */

const avatarUrlByRevision = new Map<string, string>()

/**
 * Loads the avatar of every character that has one, once per stored image, and
 * revokes the images no character uses any more.
 */
const syncAvatars = async (characters: readonly CharacterSummary[]): Promise<void> => {
  const usedRevisions = new Set(
    characters.flatMap((character) => (character.avatarRevision === null ? [] : [character.avatarRevision]))
  )
  for (const [revision, url] of avatarUrlByRevision) {
    if (!usedRevisions.has(revision)) {
      URL.revokeObjectURL(url)
      avatarUrlByRevision.delete(revision)
    }
  }
  const missing = characters.filter(
    (character) => character.avatarRevision !== null && !avatarUrlByRevision.has(character.avatarRevision)
  )
  await Promise.all(
    missing.map(async (character) => {
      const revision = character.avatarRevision
      if (revision === null) {
        return
      }
      try {
        const { bytes } = await tavernRpc.call('character.avatar', { name: character.name })
        avatarUrlByRevision.set(
          revision,
          URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
        )
      } catch (error) {
        // The card stays usable without its picture; the list shows the initial instead.
        logWarn('avatars.load_failed', { character: character.name, message: errorMessage(error) })
      }
    })
  )
  const avatarUrls: Record<string, string> = {}
  for (const character of characters) {
    const url =
      character.avatarRevision === null ? undefined : avatarUrlByRevision.get(character.avatarRevision)
    if (url !== undefined) {
      avatarUrls[character.name] = url
    }
  }
  set({ avatarUrls })
}

/* ----------------------------- workspace ------------------------------ */

const applyBootstrap = async (bootstrap: TavernBootstrap): Promise<void> => {
  const names = bootstrap.characters.map((character) => character.name)
  const ownerNames = [...names, ...bootstrap.groups.map((group) => group.name)]
  const previous = get().activeCharacter
  const remembered = readSelection(ACTIVE_CHARACTER_KEY)
  const active =
    [previous, remembered, bootstrap.settings.activeCharacter].find(
      (name): name is string => name !== null && ownerNames.includes(name)
    ) ?? (names[0] ?? null)
  set({
    settings: bootstrap.settings,
    storage: bootstrap.storage,
    worlds: bootstrap.worlds,
    presets: bootstrap.presets,
    personas: bootstrap.personas,
    characters: bootstrap.characters,
    groups: bootstrap.groups,
    characterDetails: {},
    activeCharacter: active,
    chats: {},
    chatErrors: {},
    chatLists: {},
    activeId: null,
  })
  void syncAvatars(bootstrap.characters)
  if (active === null) {
    return
  }
  await showCharacterChats(active)
}

/** Lists the chats of a character and reopens the one used last. */
const showCharacterChats = async (character: string): Promise<void> => {
  try {
    const chats = await tavernRpc.call('chat.list', { character })
    if (get().activeCharacter !== character) {
      return
    }
    setChatList(character, chats)
    const last = readLastChats()[character]
    if (last !== undefined && chats.some((summary) => summary.chatId === last)) {
      openChat(last)
    }
  } catch (error) {
    reportError('actionLoadChats', error)
  }
}

/**
 * Re-reads the chat list of a character the reader is still on, after the library changed
 * around it. A failure is reported under its own name: the change that led here succeeded.
 */
const refreshOpenChatList = async (character: string): Promise<void> => {
  try {
    const chats = await tavernRpc.call('chat.list', { character })
    if (get().activeCharacter === character) {
      setChatList(character, chats)
    }
  } catch (error) {
    reportError('actionLoadChats', error)
  }
}

/** Loads the workspace once; later calls resolve immediately. */
export const initChat = (): Promise<void> => {
  if (get().ready) {
    return Promise.resolve()
  }
  set({ initError: null })
  return tavernRpc
    .bootstrap()
    .then(applyBootstrap)
    .then(() => {
      set({ ready: true })
    })
    .catch((error: unknown) => {
      set({ initError: errorMessage(error) })
    })
}

/** Reloads settings and every asset list after a library change; the open chat is kept. */
export const refreshWorkspace = async (): Promise<void> => {
  const bootstrap = await tavernRpc.bootstrap()
  const names = bootstrap.characters.map((character) => character.name)
  const ownerNames = [...names, ...bootstrap.groups.map((group) => group.name)]
  const current = get().activeCharacter
  const keepOpen = current !== null && ownerNames.includes(current)
  if (!keepOpen) {
    const sessionId = get().activeId
    if (sessionId !== null) {
      clearSpeaker(sessionId)
    }
  }
  set({
    settings: bootstrap.settings,
    storage: bootstrap.storage,
    worlds: bootstrap.worlds,
    presets: bootstrap.presets,
    personas: bootstrap.personas,
    characters: bootstrap.characters,
    groups: bootstrap.groups,
    characterDetails: {},
    ...(keepOpen ? {} : { activeCharacter: names[0] ?? null, activeId: null, chats: {}, chatErrors: {}, chatLists: {} }),
  })
  void syncAvatars(bootstrap.characters)
  if (keepOpen && current !== null) {
    // The library changed while this character stayed open; its chat list may have changed with it.
    await refreshOpenChatList(current)
  } else if (!keepOpen && names[0] !== undefined) {
    await showCharacterChats(names[0])
  }
}

/** Reloads the chat list of a character. */
export const refreshChatList = async (character: string): Promise<void> => {
  setChatList(character, await tavernRpc.call('chat.list', { character }))
}

export const selectCharacter = (name: string): void => {
  if (get().activeCharacter === name) {
    return
  }
  const sessionId = get().activeId
  if (sessionId !== null) {
    clearSpeaker(sessionId)
  }
  set({ activeCharacter: name, activeId: null, chats: {}, chatErrors: {}, chatLists: {} })
  writeSelection(ACTIVE_CHARACTER_KEY, name)
  void showCharacterChats(name)
}

/**
 * Opens a group as the active owner. Groups share `chat.list`, the last-chat memory and the
 * owner key with characters, so the sidebar chat list and the chat screens work unchanged.
 */
export const selectGroup = (name: string): void => {
  if (get().activeCharacter === name) {
    return
  }
  const sessionId = get().activeId
  if (sessionId !== null) {
    clearSpeaker(sessionId)
  }
  set({ activeCharacter: name, activeId: null, chats: {}, chatErrors: {}, chatLists: {} })
  writeSelection(ACTIVE_CHARACTER_KEY, name)
  void showCharacterChats(name)
}

/** Opens a chat of the active character; its transcript loads in the background. */
export const openChat = (chatId: string): void => {
  const character = get().activeCharacter
  if (character === null) {
    return
  }
  const sessionId = sessionIdOf(character, chatId)
  set({ activeId: sessionId })
  rememberLastChat(character, chatId)
  if (Object.hasOwn(get().chats, sessionId)) {
    return
  }
  void tavernRpc.call('chat.read', { character, chatId })
    .then((chat) => {
      if (get().activeId === sessionId) {
        applyChat(chat)
      }
    })
    .catch((error: unknown) => {
      // The error is shown on the chat that failed to load, and only if the reader is still on it:
      // a failure that lands after the user moved on is not put in front of them.
      if (get().activeId !== sessionId) {
        return
      }
      set((state) => ({ chatErrors: { ...state.chatErrors, [sessionId]: errorMessage(error) } }))
    })
}

/** Re-reads the open chat from storage. */
export const reloadActiveChat = async (): Promise<void> => {
  const sessionId = get().activeId
  if (sessionId === null) {
    return
  }
  const character = get().activeCharacter
  const chatId = sessionId.slice(sessionId.indexOf('\u0000') + 1)
  if (character === null || chatId === '') {
    return
  }
  await reloadChat(character, chatId)
}

/** Re-reads one chat of the active character; other characters have no open cache to refresh. */
export const reloadChat = async (character: string, chatId: string): Promise<void> => {
  if (get().activeCharacter !== character) {
    return
  }
  try {
    applyChat(await tavernRpc.call('chat.read', { character, chatId }))
  } catch (error) {
    reportError('actionLoadChat', error)
  }
}

/** Returns to the character's start screen. */
export const closeChat = (): void => {
  const character = get().activeCharacter
  const sessionId = get().activeId
  if (character !== null) {
    rememberLastChat(character, null)
  }
  if (sessionId !== null) {
    clearSpeaker(sessionId)
  }
  set({ activeId: null })
}

/** Creates a chat opening on the given greeting and makes it the active chat. */
export const startChat = async (greetingIndex: number): Promise<boolean> => {
  const character = get().activeCharacter
  const settings = get().settings
  if (character === null || settings === null) {
    return false
  }
  try {
    const chat = await tavernRpc.call('chat.create', {
      character,
      greetingIndex,
      preset: settings.activePreset,
      worlds: [],
    })
    const chats = await tavernRpc.call('chat.list', { character })
    if (get().activeCharacter !== character) {
      // The reader moved on while the chat was being created. It is stored and will be listed
      // under its character on the next visit; opening it here would put it under the wrong one.
      return false
    }
    setChatList(character, chats)
    set({ activeId: sessionIdOf(character, chat.chatId) })
    rememberLastChat(character, chat.chatId)
    applyChat(chat)
    return true
  } catch (error) {
    reportError('actionCreateChat', error)
    return false
  }
}

/** Creates a group chat with one group-only opening per enabled member and opens it. */
export const startGroupChat = async (group: string): Promise<boolean> => {
  const settings = get().settings
  if (settings === null) {
    return false
  }
  try {
    const chat = await tavernRpc.call('chat.createGroup', {
      group,
      preset: settings.activePreset,
      worlds: [],
    })
    const chats = await tavernRpc.call('chat.list', { character: group })
    if (get().activeCharacter !== group) {
      // The reader left the group while the chat was being created; it is stored and listed
      // under the group on the next visit.
      return false
    }
    setChatList(group, chats)
    set({ activeId: sessionIdOf(group, chat.chatId) })
    rememberLastChat(group, chat.chatId)
    applyChat(chat)
    return true
  } catch (error) {
    reportError('actionCreateChat', error)
    return false
  }
}

export const importCharacterCard = async (file: File): Promise<boolean> => {
  try {
    const character = await tavernRpc.call('character.import', {
      bytes: await readFileBytes(file),
    })
    await refreshWorkspace()
    set({ activeCharacter: character.name, activeId: null, chats: {}, chatErrors: {}, chatLists: {} })
    writeSelection(ACTIVE_CHARACTER_KEY, character.name)
    await showCharacterChats(character.name)
    showToast({ key: 'characterImported', params: { name: character.card.name } })
    return true
  } catch (error) {
    reportError('actionImportCharacter', error)
    return false
  }
}

export const createCharacter = async (card: CharacterCardInput): Promise<boolean> => {
  try {
    await tavernRpc.call('character.create', { card })
    await refreshWorkspace()
    return true
  } catch (error) {
    reportError('actionCreateCharacter', error)
    return false
  }
}

export const deleteCharacter = async (name: string): Promise<boolean> => {
  try {
    await tavernRpc.call('character.delete', { name })
    await refreshWorkspace()
    return true
  } catch (error) {
    reportError('actionDeleteCharacter', error)
    return false
  }
}

export const setCharacterFavorite = async (name: string, favorite: boolean): Promise<void> => {
  try {
    const summary = await tavernRpc.call('character.favorite', { name, favorite })
    set((state) => ({
      characters: state.characters.map((entry) => (entry.name === name ? summary : entry)),
    }))
  } catch (error) {
    reportError('actionUpdateCharacter', error)
  }
}

export const patchSettings = async (patch: TavernSettingsPatch): Promise<boolean> => {
  try {
    set({ settings: await tavernRpc.call('settings.update', { patch }) })
    return true
  } catch (error) {
    reportError('actionSaveSettings', error)
    return false
  }
}

/** Reads the current usage of the local storage; null where the browser does not report it. */
export const refreshStorageInfo = async (): Promise<void> => {
  try {
    set({ storage: await tavernRpc.call('storage.info', null) })
  } catch (error) {
    reportError('actionLoadWorkspace', error)
  }
}

/** Reads one character card in full and caches it; later calls for the same card resolve from memory. */
export const loadCharacterDetail = async (name: string): Promise<CharacterView> => {
  const cached = get().characterDetails[name]
  if (cached !== undefined) {
    return cached
  }
  const view = await tavernRpc.call('character.read', { name })
  if (get().characters.some((character) => character.name === view.name)) {
    set((state) => ({ characterDetails: { ...state.characterDetails, [view.name]: view } }))
  }
  return view
}

/** Stores a card the library just wrote so screens showing it update without another read. */
export const applyCharacterView = (view: CharacterView): void => {
  set((state) => ({ characterDetails: { ...state.characterDetails, [view.name]: view } }))
}

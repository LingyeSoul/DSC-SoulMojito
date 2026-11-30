import { create } from 'zustand'
import type {
  CharacterView,
  ChatSummaryView,
  ChatTraceEntry,
  ChatView,
  CharacterSummary,
  GroupSummaryView,
  PersonaView,
  PresetView,
  StorageInfo,
  TavernSettings,
  WorldView,
} from '@dsc/contracts'

/** How a run reaches the chat: `send` adds a user message first, `trigger` answers as the chat stands. */
export type RunMode = 'send' | 'trigger' | 'regenerate' | 'continue' | 'impersonate'

/** A generation in flight for one chat. Text grows as deltas arrive; the trace records what happened in order. */
export interface ChatRun {
  readonly runId: string
  readonly mode: RunMode
  /** True once the user asked to stop and the runtime has not confirmed yet. */
  readonly stopping: boolean
  readonly text: string
  /** Reasoning and tool calls in the order they happened; empty on the plain ST path. */
  readonly trace: readonly ChatTraceEntry[]
  /** The user message this run sends; shown before the stored chat contains it. */
  readonly outgoingText: string | null
  /** Index of the message a regenerate or continue rewrites; the transcript streams in its place. */
  readonly targetIndex: number | null
  readonly startedAt: number
  /** When the first output token arrived, reasoning included; null while the request is still being prepared or the model is silent. */
  readonly firstTokenAt: number | null
  /** When the newest output token arrived, reasoning included; null before the first one. */
  readonly lastTokenAt: number | null
  /** Characters of reply text and reasoning this run produced; a continue starts from zero. */
  readonly outputChars: number
}

export interface ChatState {
  /** True once the first bootstrap finished, whether or not it found data. */
  readonly ready: boolean
  /** Why the workspace could not be loaded; null once it loaded. */
  readonly initError: string | null
  readonly settings: TavernSettings | null
  readonly storage: StorageInfo | null
  readonly characters: readonly CharacterSummary[]
  /** Group definitions as the sidebar lists them; a group shares the owner namespace with characters. */
  readonly groups: readonly GroupSummaryView[]
  /** Character cards read in full, by name; the summaries never carry the card text. */
  readonly characterDetails: Readonly<Record<string, CharacterView>>
  readonly worlds: readonly WorldView[]
  readonly presets: readonly PresetView[]
  readonly personas: readonly PersonaView[]
  /** Object URLs of the character avatars that are loaded, by character name. */
  readonly avatarUrls: Readonly<Record<string, string>>
  readonly activeCharacter: string | null
  /** Chat lists by character name, newest first. */
  readonly chatLists: Readonly<Record<string, readonly ChatSummaryView[]>>
  /** Open chats by session id. */
  readonly chats: Readonly<Record<string, ChatView>>
  /** Why a chat could not be loaded, by session id. */
  readonly chatErrors: Readonly<Record<string, string>>
  /** The open chat; null shows the character's start screen. */
  readonly activeId: string | null
  /** Generations in flight by session id. */
  readonly runs: Readonly<Record<string, ChatRun>>
}

/** Character names may contain slashes, so the session id uses a character no name can hold. */
export const sessionIdOf = (character: string, chatId: string): string => `${character}\u0000${chatId}`

export const parseSessionId = (
  sessionId: string
): { readonly character: string; readonly chatId: string } | null => {
  const separator = sessionId.indexOf('\u0000')
  if (separator <= 0 || separator === sessionId.length - 1) {
    return null
  }
  return { character: sessionId.slice(0, separator), chatId: sessionId.slice(separator + 1) }
}

export const useChatStore = create<ChatState>(() => ({
  ready: false,
  initError: null,
  settings: null,
  storage: null,
  characters: [],
  groups: [],
  characterDetails: {},
  worlds: [],
  presets: [],
  personas: [],
  avatarUrls: {},
  activeCharacter: null,
  chatLists: {},
  chats: {},
  chatErrors: {},
  activeId: null,
  runs: {},
}))

export const selectActiveChat = (state: ChatState): ChatView | undefined =>
  state.activeId === null ? undefined : state.chats[state.activeId]

export const selectActiveRun = (state: ChatState): ChatRun | undefined =>
  state.activeId === null ? undefined : state.runs[state.activeId]

export const selectActiveCharacter = (state: ChatState): CharacterSummary | undefined =>
  state.activeCharacter === null
    ? undefined
    : state.characters.find((character) => character.name === state.activeCharacter)

export const selectActiveGroup = (state: ChatState): GroupSummaryView | undefined =>
  state.activeCharacter === null
    ? undefined
    : state.groups.find((group) => group.name === state.activeCharacter)

export const selectActiveChats = (state: ChatState): readonly ChatSummaryView[] =>
  state.activeCharacter === null ? [] : (state.chatLists[state.activeCharacter] ?? [])

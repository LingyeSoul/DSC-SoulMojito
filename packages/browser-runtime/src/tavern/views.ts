/**
 * Projections from the stored IRs to the wire views. Pure functions: they read
 * the log or card they are given and never mutate it.
 */

import type { CardDataIR, CharacterCardIR, ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { readCheckpointParent } from '@dsh-soulmojito/format'
import type {
  ChatLink,
  ChatMessageView,
  ChatNoteRole,
  ChatNoteSettings,
  ChatNotesView,
  ChatSummaryView,
  ChatVariableValue,
  ChatView,
  CharacterCardInput,
  CharacterSummary,
  CharacterView,
  ConversationGuideView,
  PresetView,
  SwipeInfoView,
  TokenUsage,
  WorldView,
} from '@dsc/contracts'
import type { PresetSummary, WorldSummary } from './store.js'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

export const toCharacterCardInput = (data: CardDataIR): CharacterCardInput => ({
  name: data.name,
  description: data.description,
  personality: data.personality,
  scenario: data.scenario,
  firstMes: data.firstMes,
  alternateGreetings: data.alternateGreetings,
  mesExample: data.mesExample,
  creatorNotes: data.creatorNotes,
  systemPrompt: data.systemPrompt,
  postHistoryInstructions: data.postHistoryInstructions,
  tags: data.tags,
  creator: data.creator,
  characterVersion: data.characterVersion,
  nickname: data.nickname ?? '',
})

export interface CharacterExtras {
  readonly favorite: boolean
  readonly hasOriginal: boolean
}

/** `avatarRevision` is the hash of the PNG container, null for JSON cards. */
export const toCharacterView = (
  card: CharacterCardIR,
  fileName: string,
  avatarRevision: string | null,
  extras: CharacterExtras
): CharacterView => ({
  name: card.data.name,
  fileName,
  spec: card.spec,
  specVersion: card.specVersion,
  card: toCharacterCardInput(card.data),
  world: typeof card.data.extensions['world'] === 'string' ? card.data.extensions['world'] : null,
  avatarRevision,
  favorite: extras.favorite,
  hasOriginal: extras.hasOriginal,
})

export const toCharacterSummary = (
  card: CharacterCardIR,
  avatarRevision: string | null,
  chatCount: number,
  favorites: readonly string[]
): CharacterSummary => ({
  name: card.data.name,
  nickname: card.data.nickname === undefined || card.data.nickname === '' ? card.data.name : card.data.nickname,
  avatarRevision,
  favorite: favorites.includes(card.data.name),
  chatCount,
  tags: card.data.tags,
})

export const toWorldView = (summary: WorldSummary, enabledCount: number): WorldView => ({
  name: summary.name,
  entryCount: summary.entryCount,
  enabledCount,
})

export const toPresetView = (
  summary: PresetSummary,
  kind: PresetView['kind']
): PresetView => ({
  name: summary.name,
  kind,
  promptCount: summary.promptCount,
})

/* ------------------------------ chat header ------------------------------ */

export const DEFAULT_NOTE_SETTINGS: ChatNoteSettings = {
  position: 'in_prompt',
  depth: 4,
  role: 'system',
  interval: 0,
}

const noteRole = (value: unknown): ChatNoteRole => (value === 'user' || value === 'assistant' ? value : 'system')

/** Author's note, summary and guides of one chat; malformed values read as their defaults. */
export const notesOf = (metadata: Readonly<Record<string, unknown>>): ChatNotesView => {
  const raw = metadata.note_settings
  const settings = isRecord(raw) ? raw : {}
  const position = settings.position === 'at_depth' ? 'at_depth' : 'in_prompt'
  const rawDepth = settings.depth
  const rawInterval = settings.interval
  const guides: ConversationGuideView[] = Array.isArray(metadata.guides)
    ? metadata.guides.flatMap((guide) => {
        if (!isRecord(guide) || typeof guide.text !== 'string') {
          return []
        }
        return [
          {
            id: text(guide.id),
            text: guide.text,
            createdAt: text(guide.createdAt),
          },
        ]
      })
    : []
  return {
    notePrompt: text(metadata.note_prompt),
    noteSettings: {
      position,
      depth:
        typeof rawDepth === 'number' && Number.isSafeInteger(rawDepth) && rawDepth >= 0 ? rawDepth : 4,
      role: noteRole(settings.role),
      interval:
        typeof rawInterval === 'number' && Number.isSafeInteger(rawInterval) && rawInterval >= 0
          ? rawInterval
          : 0,
    },
    summary: text(metadata.summary),
    guides,
  }
}

const variableValue = (value: unknown): ChatVariableValue | null =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : null

/** Chat-scoped variables; entries that are not scalars are left out. */
export const chatVariablesOf = (
  metadata: Readonly<Record<string, unknown>>
): Readonly<Record<string, ChatVariableValue>> => {
  const raw = metadata.variables
  if (!isRecord(raw)) {
    return {}
  }
  const variables: Record<string, ChatVariableValue> = {}
  for (const [key, value] of Object.entries(raw)) {
    const scalar = variableValue(value)
    if (scalar !== null) {
      variables[key] = scalar
    }
  }
  return variables
}

/** The user-defined title stored in the header; empty when the chat has none. */
export const chatTitleOf = (metadata: Readonly<Record<string, unknown>>): string =>
  typeof metadata.chat_title === 'string' ? metadata.chat_title.trim() : ''

/** World files pinned by older builds through the single `world` key. */
export const legacyWorldOf = (metadata: Readonly<Record<string, unknown>>): string =>
  typeof metadata.world === 'string' ? metadata.world : ''

const linkOf = (
  value: unknown,
  fallback: ChatLink | null
): ChatLink | null => {
  if (!isRecord(value) || typeof value.character !== 'string' || typeof value.chatId !== 'string') {
    return fallback
  }
  return {
    character: value.character,
    chatId: value.chatId,
    messageId: typeof value.messageId === 'number' ? value.messageId : -1,
  }
}

/* ------------------------------ chat messages ----------------------------- */

/** Hidden as ST stores it: the top-level flag or the older `extra.is_hidden`. */
export const messageIsHidden = (message: ChatMessage): boolean =>
  message.is_hidden === true || message.extra?.is_hidden === true

const extraOf = (message: ChatMessage): Record<string, unknown> =>
  isRecord(message.extra) ? message.extra : {}

const swipeInfoAt = (message: ChatMessage, swipeIndex: number): Record<string, unknown> => {
  const info = message.swipe_info?.[swipeIndex]
  return isRecord(info) && isRecord(info.extra) ? info.extra : {}
}

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/** A complete provider usage record; an older or partial one reads as absent. */
const usageOf = (value: unknown): TokenUsage | null => {
  if (!isRecord(value)) {
    return null
  }
  const input = numberOrNull(value.input)
  const output = numberOrNull(value.output)
  const cacheRead = numberOrNull(value.cacheRead)
  const cacheWrite = numberOrNull(value.cacheWrite)
  const total = numberOrNull(value.total)
  if (
    input === null ||
    output === null ||
    cacheRead === null ||
    cacheWrite === null ||
    total === null ||
    total <= 0
  ) {
    return null
  }
  return { input, output, cacheRead, cacheWrite, total }
}

const toSwipeInfo = (message: ChatMessage, swipeIndex: number): SwipeInfoView | null => {
  const present = message.swipe_info?.[swipeIndex]
  if (!isRecord(present)) {
    return null
  }
  const extra = isRecord(present.extra) ? present.extra : {}
  return {
    reasoning: textOrNull(extra.reasoning),
    model: textOrNull(extra.model),
    tokenCount: numberOrNull(extra.tokenCount),
    feedback: textOrNull(extra.feedback),
  }
}

export interface ChatProjection {
  /** Display text of a message: the stored text after display-only regex scripts ran. */
  readonly displayTextOf: (message: ChatMessage) => string
  /** World info files in effect for this chat. */
  readonly worlds: readonly string[]
}

/** Projection that shows stored text unchanged. */
export const STORED_TEXT_PROJECTION: ChatProjection = {
  displayTextOf: (message) => message.mes,
  worlds: [],
}

const toChatMessageView = (
  message: ChatMessage,
  index: number,
  projection: ChatProjection
): ChatMessageView => {
  const extra = extraOf(message)
  const swipes = message.swipes ?? [message.mes]
  const swipeId =
    typeof message.swipe_id === 'number' &&
    Number.isSafeInteger(message.swipe_id) &&
    message.swipe_id >= 0 &&
    message.swipe_id < swipes.length
      ? message.swipe_id
      : 0
  const swipeExtra = swipeInfoAt(message, swipeId)
  return {
    index,
    name: message.name,
    isUser: message.is_user,
    isSystem: message.is_system,
    isHidden: messageIsHidden(message),
    sendDate: message.send_date,
    text: message.mes,
    displayText: projection.displayTextOf(message),
    swipes,
    swipeId,
    swipeInfo: swipes.map((_swipe, swipeIndex) => toSwipeInfo(message, swipeIndex)),
    reasoning: textOrNull(swipeExtra.reasoning) ?? textOrNull(extra.reasoning),
    tokenCount: numberOrNull(swipeExtra.tokenCount) ?? numberOrNull(extra.tokenCount),
    model: textOrNull(swipeExtra.model) ?? textOrNull(extra.model),
    provider: textOrNull(swipeExtra.provider) ?? textOrNull(extra.api),
    usage: usageOf(swipeExtra.usage) ?? usageOf(extra.usage),
  }
}

export const toChatView = (
  character: string,
  chatId: string,
  log: ChatLogIR,
  projection: ChatProjection
): ChatView => ({
  character,
  chatId,
  userName: log.header.user_name,
  messages: log.messages.map((message, index) => toChatMessageView(message, index, projection)),
  notes: notesOf(log.header.chat_metadata),
  worlds: projection.worlds,
  preset: typeof log.header.chat_metadata.preset === 'string' ? log.header.chat_metadata.preset : '',
  variables: chatVariablesOf(log.header.chat_metadata),
})

export const toChatSummaryView = (
  character: string,
  chatId: string,
  log: ChatLogIR,
  worlds: readonly string[]
): ChatSummaryView => {
  const metadata = log.header.chat_metadata
  const last = log.messages.at(-1)
  return {
    character,
    chatId,
    title: chatTitleOf(metadata),
    messageCount: log.messages.length,
    updatedAt: last?.send_date ?? '',
    bookmarkLink: linkOf(metadata.bookmark_link, null),
    checkpointParent: readCheckpointParent(log.header) ?? null,
    worlds,
    preset: typeof metadata.preset === 'string' ? metadata.preset : '',
  }
}

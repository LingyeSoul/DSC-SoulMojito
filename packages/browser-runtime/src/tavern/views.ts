/**
 * Projections from the stored IRs to the wire views. Pure functions: they read
 * the log or card they are given and never mutate it.
 */

import type { CardDataIR, CharacterCardIR, ChatLogIR, ChatMessage, GroupIR } from '@dsh-soulmojito/format'
import { readCheckpointParent } from '@dsh-soulmojito/format'
import type {
  ChatGroupView,
  ChatLink,
  ChatMemoryView,
  ChatMessageView,
  ChatMvuView,
  ChatNoteRole,
  ChatNoteSettings,
  ChatNotesView,
  ChatSummaryView,
  ChatToolStepView,
  ChatTraceEntry,
  ChatVariableValue,
  ChatView,
  CharacterCardInput,
  CharacterSummary,
  CharacterView,
  ConversationGuideView,
  GroupSummaryView,
  GroupView,
  MvuChangeView,
  MvuJsonValue,
  MvuReceiptView,
  PresetView,
  SwipeInfoView,
  TokenUsage,
  WorldView,
} from '@dsc/contracts'
import type { PresetSummary, WorldSummary } from './store.js'
import { dataBankIdsOf } from './data-bank-core.js'
import { mvuReceiptsOf, stripMvuDisplayControl } from './mvu.js'
import type { MvuVariableChange } from './mvu.js'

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

/* ------------------------------- groups --------------------------------- */

export const toGroupSummaryView = (group: GroupIR): GroupSummaryView => ({
  name: group.name,
  memberCount: group.members.length,
  enabledCount: group.members.filter((member) => !group.disabledMembers.includes(member)).length,
})

export const toGroupView = (group: GroupIR): GroupView => ({
  name: group.name,
  members: [...group.members],
  disabledMembers: [...group.disabledMembers],
  activationStrategy: group.activationStrategy,
  allowSelfResponses: group.allowSelfResponses,
  autoModeDelay: group.autoModeDelay,
  chatId: group.chatId,
  chats: [...group.chats],
  extra: { ...(group.extra ?? {}) },
})

/** The member snapshot a group chat stores; null for a single-character chat. */
export const chatGroupSnapshotOf = (
  metadata: Readonly<Record<string, unknown>>
): { readonly members: readonly string[]; readonly disabledMembers: readonly string[] } | null => {
  const raw = metadata.group
  if (!isRecord(raw) || !Array.isArray(raw.members)) {
    return null
  }
  return {
    members: raw.members.filter((entry): entry is string => typeof entry === 'string'),
    disabledMembers: Array.isArray(raw.disabledMembers)
      ? raw.disabledMembers.filter((entry): entry is string => typeof entry === 'string')
      : [],
  }
}

export const chatGroupViewOf = (metadata: Readonly<Record<string, unknown>>, name: string): ChatGroupView | null => {
  const snapshot = chatGroupSnapshotOf(metadata)
  return snapshot === null
    ? null
    : { name, members: [...snapshot.members], disabledMembers: [...snapshot.disabledMembers] }
}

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

/** Stored receipt values are JSON; anything else is dropped instead of leaking into the view. */
const mvuJsonValueOf = (value: unknown): MvuJsonValue | undefined => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (Array.isArray(value)) {
    const items: MvuJsonValue[] = []
    for (const item of value) {
      const converted = mvuJsonValueOf(item)
      if (converted !== undefined) {
        items.push(converted)
      }
    }
    return items
  }
  if (isRecord(value)) {
    const out: Record<string, MvuJsonValue> = {}
    for (const [key, item] of Object.entries(value)) {
      const converted = mvuJsonValueOf(item)
      if (converted !== undefined) {
        out[key] = converted
      }
    }
    return out
  }
  return undefined
}

/** Chat variables as the frontend sees them: nested JSON values survive, scalars included. */
export const chatVariableValuesOf = (
  metadata: Readonly<Record<string, unknown>>
): Readonly<Record<string, MvuJsonValue>> => {
  const raw = metadata.variables
  if (!isRecord(raw)) {
    return {}
  }
  const variables: Record<string, MvuJsonValue> = {}
  for (const [key, value] of Object.entries(raw)) {
    const converted = mvuJsonValueOf(value)
    if (converted !== undefined) {
      variables[key] = converted
    }
  }
  return variables
}

const mvuChangeOf = (change: MvuVariableChange): MvuChangeView => {
  const before = change.before === undefined ? undefined : mvuJsonValueOf(change.before)
  const after = change.after === undefined ? undefined : mvuJsonValueOf(change.after)
  return {
    path: change.name,
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
    reason: change.reason ?? null,
  }
}

/** MVU receipts as the panel reads them; newest first, as stored. */
export const chatMvuOf = (metadata: Readonly<Record<string, unknown>>): ChatMvuView => ({
  receipts: mvuReceiptsOf(metadata).map(
    (receipt): MvuReceiptView => ({
      at: receipt.at,
      turnKey: receipt.turnKey,
      status: receipt.status,
      changes: receipt.changes.map(mvuChangeOf),
      failures: receipt.failures,
      ...(receipt.undoneAt === undefined ? {} : { undoneAt: receipt.undoneAt }),
    })
  ),
})

/** Durable chat memories; malformed entries, duplicate ids and blank text are left out. */
export const chatMemoriesOf = (
  metadata: Readonly<Record<string, unknown>>
): readonly ChatMemoryView[] => {
  const raw = metadata.memories
  if (!Array.isArray(raw)) {
    return []
  }
  const seen = new Set<string>()
  const memories: ChatMemoryView[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue
    }
    const id = entry.id
    const textValue = entry.text
    const createdAt = entry.createdAt
    if (
      typeof id !== 'string' ||
      id === '' ||
      typeof textValue !== 'string' ||
      textValue.trim() === '' ||
      typeof createdAt !== 'string' ||
      createdAt === '' ||
      seen.has(id)
    ) {
      continue
    }
    seen.add(id)
    memories.push({ id, text: textValue, createdAt })
  }
  return memories
}

/** True when the chat generates through the managed Agent; absent reads as off. */
export const agentModeOf = (metadata: Readonly<Record<string, unknown>>): boolean =>
  metadata.agent_mode === true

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

/** JSR message variables for the selected swipe; older plain-object storage reads on swipe zero. */
const messageVariablesOf = (
  message: ChatMessage,
  swipeId: number
): Readonly<Record<string, unknown>> => {
  const raw = message.variables
  if (Array.isArray(raw)) {
    return isRecord(raw[swipeId]) ? raw[swipeId] : {}
  }
  return isRecord(raw) ? raw : {}
}

/** One stored tool call; null when the entry is malformed. */
const toolStepOf = (entry: unknown): ChatToolStepView | null => {
  if (!isRecord(entry)) {
    return null
  }
  const callId = entry.callId
  const toolName = entry.toolName
  if (typeof callId !== 'string' || callId === '' || typeof toolName !== 'string') {
    return null
  }
  return {
    callId,
    toolName,
    args: typeof entry.args === 'string' ? entry.args : '',
    result: typeof entry.result === 'string' ? entry.result : '',
    isError: entry.isError === true,
    durationMs:
      typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs)
        ? entry.durationMs
        : null,
  }
}

/** The tool calls a managed reply stored; anything malformed is left out rather than rendered. */
const toolStepsOf = (extra: Readonly<Record<string, unknown>>): readonly ChatToolStepView[] => {
  const raw = extra.tools
  if (!Array.isArray(raw)) {
    return []
  }
  const seen = new Set<string>()
  const steps: ChatToolStepView[] = []
  for (const entry of raw) {
    const step = toolStepOf(entry)
    if (step === null || seen.has(step.callId)) {
      continue
    }
    seen.add(step.callId)
    steps.push(step)
  }
  return steps
}

/**
 * The ordered reasoning/tool trace of a swipe. A managed run stores it directly;
 * older replies only have a reasoning string and a tool list, so they fall back
 * to reasoning first, then tools.
 */
const traceOf = (
  extra: Readonly<Record<string, unknown>>,
  reasoning: string | null,
  tools: readonly ChatToolStepView[]
): readonly ChatTraceEntry[] => {
  const raw = extra.trace
  const trace: ChatTraceEntry[] = []
  const toolIds = new Set<string>()
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!isRecord(entry)) {
        continue
      }
      if (entry.kind === 'reasoning') {
        if (typeof entry.text === 'string' && entry.text !== '') {
          trace.push({ kind: 'reasoning', text: entry.text })
        }
      } else if (entry.kind === 'tool') {
        const step = toolStepOf(entry.step)
        if (step !== null && !toolIds.has(step.callId)) {
          toolIds.add(step.callId)
          trace.push({ kind: 'tool', step })
        }
      }
    }
  }
  const hasReasoning = trace.some((entry) => entry.kind === 'reasoning')
  const base =
    hasReasoning || reasoning === null
      ? trace
      : [{ kind: 'reasoning' as const, text: reasoning }, ...trace]
  const missing = tools
    .filter((step) => !toolIds.has(step.callId))
    .map((step) => ({ kind: 'tool' as const, step }))
  return [...base, ...missing]
}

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
  const reasoning = textOrNull(swipeExtra.reasoning) ?? textOrNull(extra.reasoning)
  const tools = toolStepsOf(swipeExtra)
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
    reasoning,
    tokenCount: numberOrNull(swipeExtra.tokenCount) ?? numberOrNull(extra.tokenCount),
    model: textOrNull(swipeExtra.model) ?? textOrNull(extra.model),
    provider: textOrNull(swipeExtra.provider) ?? textOrNull(extra.api),
    usage: usageOf(swipeExtra.usage) ?? usageOf(extra.usage),
    tools,
    trace: traceOf(swipeExtra, reasoning, tools),
    variables: messageVariablesOf(message, swipeId),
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
  variables: chatVariableValuesOf(log.header.chat_metadata),
  mvu: chatMvuOf(log.header.chat_metadata),
  memories: chatMemoriesOf(log.header.chat_metadata),
  dataBankIds: dataBankIdsOf(log.header.chat_metadata),
  agentMode: agentModeOf(log.header.chat_metadata),
  group: chatGroupViewOf(log.header.chat_metadata, character),
})

const SUMMARY_EXCERPT_LENGTH = 80
const EXCERPT_MARKS = /(\*\*\*|___|\*\*|__|\*|_|~~|`+|#+\s+|>\s+|^\s*[-*+]\s+)/gm
const EXCERPT_MACRO = /\{\{[^}]*\}\}/g
const EXCERPT_TAG = /<\/?[a-zA-Z][^>]*>/g
const EXCERPT_WHITESPACE = /\s+/g
const EXCERPT_DOCTYPE = /<!doctype[^>]*>/gi
const EXCERPT_SCRIPT_STYLE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi

/** The plain-text reading of a message for list previews, mirroring the web's excerpt util. */
const summaryExcerptOf = (text: string): string => {
  const plain = stripMvuDisplayControl(text)
    .replace(EXCERPT_SCRIPT_STYLE, '')
    .replace(EXCERPT_DOCTYPE, '')
    .replace(EXCERPT_TAG, '')
    .replace(EXCERPT_MACRO, '')
    .replace(EXCERPT_MARKS, '')
    .replace(EXCERPT_WHITESPACE, ' ')
    .trim()
  if (plain.length <= SUMMARY_EXCERPT_LENGTH) {
    return plain
  }
  return `${plain.slice(0, SUMMARY_EXCERPT_LENGTH).trimEnd()}…`
}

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
    excerpt: last === undefined ? '' : summaryExcerptOf(last.mes),
    messageCount: log.messages.length,
    updatedAt: last?.send_date ?? '',
    bookmarkLink: linkOf(metadata.bookmark_link, null),
    checkpointParent: readCheckpointParent(log.header) ?? null,
    worlds,
    preset: typeof metadata.preset === 'string' ? metadata.preset : '',
  }
}

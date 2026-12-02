/**
 * The request for a chat as it is stored right now: reads the workspace, the
 * card, the chat, the preset, the persona and the regex scripts, renders the
 * preset templates and hands the pure assembler its parts.
 */

import type { CharacterCardIR, ChatLogIR, ChatMessage, RegexScriptIR } from '@dsh-soulmojito/format'
import type { ChatNotesView } from '@dsc/contracts'
import type { TimedEffectsState } from '@dsh-soulmojito/lore'
import type { VariableMap } from '@dsh-soulmojito/macros'
import { renderPresetTemplates, templateVariablesOf } from '../../template/prompt.js'
import { readActivePersona } from '../active-persona.js'
import { resolveChatPresetName } from '../chat-preset.js'
import { dataBankRequestBlock } from '../data-bank-context.js'
import { groupTurnMessages } from '../group-turn.js'
import { toPresetSampler } from '../preset-format.js'
import { chatGroupSnapshotOf, chatMemoriesOf, messageIsHidden, notesOf } from '../views.js'
import { clearScriptInjections, scriptInjectionsOf } from '../script-injections.js'
import type { TavernContext } from '../store.js'
import { readCharacter, readChat, readPreset } from '../store.js'
import { readTavernState } from '../state.js'
import { collectRegexScripts } from '../regex.js'
import type { BuildRequestResult } from './assemble.js'
import { buildChatRequest } from './assemble.js'
import type { AuthorsNoteInput } from './blocks.js'
import { toLoreSettings } from './lore-settings.js'
import type { GenerationMode } from './lore-settings.js'
import { NO_PERSONA, placePersona } from './persona.js'
import { collectRequestWorlds } from './worlds.js'

export interface StoredRequestInput {
  readonly ctx: TavernContext
  /** Chat owner: a character name, or the group name of a group chat. */
  readonly character: string
  readonly chatId: string
  /** The card that answers: the member a group turn chose. Omitted means the chat owner. */
  readonly speaker?: string
  readonly mode: GenerationMode
  /** The history the generation answers, as the handler prepared it. */
  readonly messages: readonly ChatMessage[]
  /** Recent rounds the request may load; 0 keeps every message the context budget allows. */
  readonly historyRounds: number
  readonly maxContextTokens: number
  readonly maxResponseTokens: number
  /** Trimmed feedback of a rewrite; null when the request is not one. */
  readonly feedback: string | null
  /** The memory texts this request carries; omitted uses every stored memory. */
  readonly memories?: readonly string[]
  /** Model id the request is sent to, for the `{{model}}` macro. */
  readonly model: string
  /**
   * True for a real generation: `/inject` blocks are removed once consumed.
   * False for a preview: the queue is read but left for the next real turn.
   */
  readonly consumeInjections: boolean
}

export interface StoredRequest extends BuildRequestResult {
  /** The card the request answers as: the character, or the group member of the turn. */
  readonly speaker: string
  /** The speaker's card; the generation reads MVU declarations and status policies from it. */
  readonly card: CharacterCardIR
  /** Names of the world files in effect. */
  readonly worlds: readonly string[]
  /** The regex scripts of the chat, every layer included; the reply is saved through them. */
  readonly regexScripts: readonly RegexScriptIR[]
  /** The scalar chat variables the request started with; what the prompt's macros wrote shows against them. */
  readonly variablesBefore: VariableMap
  /** The workspace trust switch for arbitrary JS in the card's `$rules`. */
  readonly allowMvuRuleScripts: boolean
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The trailing history of `rounds` assistant replies. A round starts after the
 * previous reply, so the user and system messages that opened it stay; hidden
 * replies do not consume a round. `rounds <= 0` keeps the list untouched.
 */
export const historyWindowOf = (
  messages: readonly ChatMessage[],
  rounds: number
): readonly ChatMessage[] => {
  if (rounds <= 0) {
    return messages
  }
  let replies = 0
  let start = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.is_user || message.is_system || messageIsHidden(message)) {
      continue
    }
    replies += 1
    if (replies === rounds) {
      start = index
      break
    }
  }
  if (replies < rounds) {
    return messages
  }
  let first = start
  while (first > 0) {
    const previous = messages[first - 1]
    if (previous === undefined || (!previous.is_user && !previous.is_system)) {
      break
    }
    first -= 1
  }
  return messages.slice(first)
}

/** The history a summary leaves in the request: the most recent `summaryKeepRecent` messages. */
const withSummaryWindow = (log: ChatLogIR, messages: readonly ChatMessage[]): readonly ChatMessage[] => {
  const metadata = log.header.chat_metadata
  const keepRecent = metadata['summaryKeepRecent']
  if (typeof metadata['summary'] !== 'string' || typeof keepRecent !== 'number' || !Number.isInteger(keepRecent)) {
    return messages
  }
  return keepRecent > 0 ? messages.slice(-keepRecent) : messages
}

const timedStateOf = (log: ChatLogIR): TimedEffectsState | undefined => {
  const raw = log.header.chat_metadata['timedWorldInfo']
  return isRecord(raw) ? (raw as TimedEffectsState) : undefined
}

const authorsNoteOf = (notes: ChatNotesView): AuthorsNoteInput => ({
  prompt: notes.notePrompt,
  position: notes.noteSettings.position,
  depth: notes.noteSettings.depth,
  role: notes.noteSettings.role,
  interval: notes.noteSettings.interval,
})

/** Assembles the provider request for the chat as it is stored right now. */
export const buildStoredRequest = async (input: StoredRequestInput): Promise<StoredRequest> => {
  const { ctx } = input
  const speaker = input.speaker ?? input.character
  const state = await readTavernState(ctx)
  const { card } = await readCharacter(ctx, speaker)
  const log = await readChat(ctx, input.character, input.chatId)
  const metadata = log.header.chat_metadata
  const group = chatGroupSnapshotOf(metadata)
  const presetName = resolveChatPresetName(metadata, state.activePreset)
  const preset = await readPreset(ctx, presetName)
  const worlds = await collectRequestWorlds(ctx, state, card, metadata)
  const persona = await readActivePersona(ctx, state)
  const placement = persona === null ? NO_PERSONA : placePersona(persona)
  const notes = notesOf(metadata)
  // `/inject` blocks belong to exactly one request; this build takes them and
  // clears the queue once the request is assembled.
  const scriptInjections = scriptInjectionsOf(metadata)
  const collectionWarnings: string[] = []
  const regexScripts = await collectRegexScripts(ctx, speaker, presetName, (message) => {
    collectionWarnings.push(message)
  })
  const localVariables = templateVariablesOf(metadata)
  const globalVariables = state.scriptGlobals
  // EJS execution is opt-in: the v1 spec ships with no template execution, and
  // an imported preset must not run code on the next generation by default.
  const rendered = state.allowPresetTemplates
    ? await renderPresetTemplates({
        preset,
        card,
        worlds: worlds.books,
        userName: state.userName,
        persona: persona?.description ?? '',
        localVariables,
        globalVariables,
      })
    : preset
  const timedState = timedStateOf(log)
  const windowed = withSummaryWindow(log, historyWindowOf(input.messages, input.historyRounds))
  const dataBankBlock = await dataBankRequestBlock(ctx, metadata, windowed)
  const messages =
    group === null
      ? windowed
      : groupTurnMessages({
          speaker,
          messages: windowed,
          members: group.members.filter((member) => !group.disabledMembers.includes(member)),
          userName: state.userName,
          nudgePrompt: toPresetSampler(preset.sampler).groupNudgePrompt,
        })
  const request = buildChatRequest({
    card,
    preset: rendered,
    worlds: worlds.books,
    embeddedBook: worlds.embeddedBook,
    messages,
    userName: state.userName,
    personaDescription: placement.description,
    contextSize: input.maxContextTokens,
    maxResponseTokens: input.maxResponseTokens,
    localVariables,
    globalVariables,
    ...(typeof metadata['summary'] === 'string' && metadata['summary'].trim() !== ''
      ? { summary: metadata['summary'] }
      : {}),
    memories: input.memories ?? chatMemoriesOf(metadata).map((memory) => memory.text),
    ...(dataBankBlock === undefined ? {} : { dataBankBlock }),
    context: {
      mode: input.mode,
      loreSettings: toLoreSettings(state.worldInfo),
      regexScripts,
      personaInjections: placement.injections,
      scriptInjections,
      personaText: persona?.description ?? '',
      authorsNote: authorsNoteOf(notes),
      guides: notes.guides,
      feedback: input.feedback ?? '',
      runtime: { chatId: input.chatId, model: input.model },
      ...(timedState === undefined ? {} : { timedState }),
    },
  })
  if (input.consumeInjections && scriptInjections.length > 0) {
    await clearScriptInjections(ctx, input.character, input.chatId)
  }
  return {
    ...request,
    speaker,
    card,
    warnings: [...worlds.warnings, ...collectionWarnings, ...request.warnings],
    worlds: worlds.names,
    regexScripts,
    variablesBefore: { ...localVariables },
    allowMvuRuleScripts: state.allowMvuRuleScripts,
  }
}

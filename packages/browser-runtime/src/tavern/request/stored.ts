/**
 * The request for a chat as it is stored right now: reads the workspace, the
 * card, the chat, the preset, the persona and the regex scripts, renders the
 * preset templates and hands the pure assembler its parts.
 */

import type { ChatLogIR, ChatMessage, RegexScriptIR } from '@dsh-soulmojito/format'
import type { ChatNotesView } from '@dsc/contracts'
import type { TimedEffectsState } from '@dsh-soulmojito/lore'
import type { VariableMap } from '@dsh-soulmojito/macros'
import { renderPresetTemplates, templateVariablesOf } from '../../template/prompt.js'
import { readActivePersona } from '../active-persona.js'
import { resolveChatPresetName } from '../chat-preset.js'
import { notesOf } from '../views.js'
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
  readonly character: string
  readonly chatId: string
  readonly mode: GenerationMode
  /** The history the generation answers, as the handler prepared it. */
  readonly messages: readonly ChatMessage[]
  readonly maxContextTokens: number
  readonly maxResponseTokens: number
  /** Trimmed feedback of a rewrite; null when the request is not one. */
  readonly feedback: string | null
  /** Model id the request is sent to, for the `{{model}}` macro. */
  readonly model: string
}

export interface StoredRequest extends BuildRequestResult {
  /** Names of the world files in effect. */
  readonly worlds: readonly string[]
  /** The regex scripts of the chat, every layer included; the reply is saved through them. */
  readonly regexScripts: readonly RegexScriptIR[]
  /** `chat_metadata.variables` as stored before the request was built. */
  readonly storedVariables: unknown
  /** The scalar chat variables the request started with; what the prompt's macros wrote shows against them. */
  readonly variablesBefore: VariableMap
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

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
  const state = await readTavernState(ctx)
  const { card } = await readCharacter(ctx, input.character)
  const log = await readChat(ctx, input.character, input.chatId)
  const metadata = log.header.chat_metadata
  const presetName = resolveChatPresetName(metadata, state.activePreset)
  const preset = await readPreset(ctx, presetName)
  const worlds = await collectRequestWorlds(ctx, state, card, metadata)
  const persona = await readActivePersona(ctx, state)
  const placement = persona === null ? NO_PERSONA : placePersona(persona)
  const notes = notesOf(metadata)
  const collectionWarnings: string[] = []
  const regexScripts = await collectRegexScripts(ctx, input.character, presetName, (message) => {
    collectionWarnings.push(message)
  })
  const localVariables = templateVariablesOf(metadata)
  const globalVariables = state.scriptGlobals
  const rendered = await renderPresetTemplates({
    preset,
    card,
    worlds: worlds.books,
    userName: state.userName,
    persona: persona?.description ?? '',
    localVariables,
    globalVariables,
  })
  const timedState = timedStateOf(log)
  const request = buildChatRequest({
    card,
    preset: rendered,
    worlds: worlds.books,
    embeddedBook: worlds.embeddedBook,
    messages: withSummaryWindow(log, input.messages),
    userName: state.userName,
    personaDescription: placement.description,
    contextSize: input.maxContextTokens,
    maxResponseTokens: input.maxResponseTokens,
    localVariables,
    globalVariables,
    ...(typeof metadata['summary'] === 'string' && metadata['summary'].trim() !== ''
      ? { summary: metadata['summary'] }
      : {}),
    context: {
      mode: input.mode,
      loreSettings: toLoreSettings(state.worldInfo),
      regexScripts,
      personaInjections: placement.injections,
      personaText: persona?.description ?? '',
      authorsNote: authorsNoteOf(notes),
      guides: notes.guides,
      feedback: input.feedback ?? '',
      runtime: { chatId: input.chatId, model: input.model },
      ...(timedState === undefined ? {} : { timedState }),
    },
  })
  return {
    ...request,
    warnings: [...worlds.warnings, ...collectionWarnings, ...request.warnings],
    worlds: worlds.names,
    regexScripts,
    storedVariables: metadata['variables'],
    variablesBefore: { ...localVariables },
  }
}

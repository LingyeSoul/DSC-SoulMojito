/**
 * The provider request of one turn, built from the parts of a stored chat:
 * world info activation, macro expansion, the regex layers, the author's-note
 * and summary blocks, then ST prompt assembly. Pure: it reads what it is given
 * and writes nothing.
 */

import { DEFAULT_WORLD_INFO_SETTINGS } from '@dsc/contracts'
import type { ConversationGuideView } from '@dsc/contracts'
import type {
  CharacterBook,
  CharacterCardIR,
  ChatMessage,
  PresetIR,
  RegexScriptIR,
  WorldBookIR,
} from '@dsh-soulmojito/format'
import { parseCharacterBook, RegexPlacement } from '@dsh-soulmojito/format'
import type {
  ActivatedEntry,
  ActivationDiagnostics,
  ActivationResult,
  GlobalSettings,
  LoreEntry,
  Lorebook,
  TimedEffectsState,
} from '@dsh-soulmojito/lore'
import { activateWorldInfo } from '@dsh-soulmojito/lore'
import type { MacroEngine, VariableMap } from '@dsh-soulmojito/macros'
import type { DepthInjection, LlmMessage } from '@dsh-soulmojito/pipeline'
import { assemblePrompt } from '@dsh-soulmojito/pipeline'
import { createWarningSink, promptOnlyScripts, regexDeps, runRegexLayer } from '../regex-apply.js'
import { messageIsHidden } from '../views.js'
import { formatGuidesBlock, memoriesBlock, resolveAuthorsNote, rewriteDirective, summaryBlock } from './blocks.js'
import type { AuthorsNoteInput } from './blocks.js'
import { loreTriggerOf } from './lore-settings.js'
import type { GenerationMode } from './lore-settings.js'
import { cardDepthPrompt, createRequestMacros } from '../macros.js'
import type { ScriptInjection } from '../script-injections.js'

export interface SamplingConfig {
  readonly temperature: number | null
  readonly maxTokens: number | null
  readonly topP: number | null
  readonly topK: number | null
  readonly minP: number | null
  readonly repetitionPenalty: number | null
  readonly warnings: readonly string[]
}

/** What a stored-chat generation adds to the raw parts. */
export interface BuildRequestContext {
  readonly mode: GenerationMode
  readonly loreSettings: GlobalSettings
  /** Every regex script that applies to the chat; the layers are selected per placement. */
  readonly regexScripts: readonly RegexScriptIR[]
  /** Depth injections the persona adds; its marker text comes through `personaDescription`. */
  readonly personaInjections: readonly DepthInjection[]
  /** One-shot `/inject` blocks: `in_chat` entries enter the history at their depth, `before_prompt` entries open it as system blocks. */
  readonly scriptInjections: readonly ScriptInjection[]
  /** The persona description behind `{{persona}}`, even when it is injected instead of placed on the marker. */
  readonly personaText: string
  readonly authorsNote: AuthorsNoteInput
  readonly guides: readonly ConversationGuideView[]
  /** The feedback of a rewrite; empty for a generation that is not one. */
  readonly feedback: string
  /** What the request is sent as: `{{model}}` reads the model, `{{pick}}` is seeded by the chat. */
  readonly runtime: {
    readonly chatId: string
    readonly model: string
  }
  /** Timed effects (sticky, cooldown) recorded by the previous generation. */
  readonly timedState?: TimedEffectsState
}

export interface BuildRequestInput {
  readonly card: CharacterCardIR
  readonly preset: PresetIR
  /** World files in effect. */
  readonly worlds: readonly WorldBookIR[]
  /**
   * Whether the card's embedded `character_book` backs this request. The stored
   * request builder sets it from the linked world file; when omitted the book is
   * used whenever the card has one, as ST does for a card that links no world.
   */
  readonly embeddedBook?: boolean
  readonly messages: readonly ChatMessage[]
  readonly userName: string
  readonly personaDescription: string
  readonly contextSize: number
  readonly maxResponseTokens: number
  readonly localVariables: VariableMap
  readonly globalVariables: VariableMap
  readonly summary?: string
  /** Durable chat memories, sent as one reference-data system block; never as history messages. */
  readonly memories?: readonly string[]
  /** Data bank excerpts for this turn, sent as one reference-data system block; never as history messages. */
  readonly dataBankBlock?: string
  /** Omitted by callers that assemble from raw parts; those get the ST defaults. */
  readonly context?: BuildRequestContext
}

export interface BuildRequestResult {
  readonly messages: readonly LlmMessage[]
  /** The leading system messages joined; null when the request does not open with one. */
  readonly system: string | null
  readonly warnings: readonly string[]
  readonly sampling: SamplingConfig
  readonly stats: {
    readonly promptTokens: number
    readonly historyKept: number
    readonly historyDropped: number
  }
  readonly lore: {
    readonly activated: readonly ActivatedEntry[]
    readonly diagnostics: ActivationDiagnostics
    /** Timed effects as they stand after this generation; the chat stores them once the reply lands. */
    readonly timedState: TimedEffectsState
  }
  /** The engine the request was expanded with; its variable snapshot holds what prompt macros wrote. */
  readonly macro: MacroEngine
}

const countTokens = (text: string): number => Math.ceil(text.length / 3.5)

const NO_AUTHORS_NOTE: AuthorsNoteInput = {
  prompt: '',
  position: 'in_prompt',
  depth: 4,
  role: 'system',
  interval: 0,
}

const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const extractSampling = (
  sampler: Readonly<Record<string, unknown>>,
  fallbackMaxTokens: number
): SamplingConfig => {
  const warnings: string[] = []
  if (sampler['stop'] !== undefined) {
    warnings.push('Sampler field "stop" is not supported by the active provider adapter and was not sent')
  }
  for (const key of ['logit_bias', 'openai_logit_bias']) {
    if (sampler[key] !== undefined) {
      warnings.push(`Sampler field "${key}" is not supported by the active provider adapter and was not sent`)
      break
    }
  }
  return {
    temperature: numberOrNull(sampler['temperature']),
    maxTokens: numberOrNull(sampler['openai_max_tokens']) ?? fallbackMaxTokens,
    topP: numberOrNull(sampler['top_p']),
    topK: numberOrNull(sampler['top_k']),
    minP: numberOrNull(sampler['min_p']),
    repetitionPenalty: numberOrNull(sampler['repetition_penalty']),
    warnings,
  }
}

const loreRole = (role: number): DepthInjection['role'] =>
  role === 1 ? 'user' : role === 2 ? 'assistant' : 'system'

const toLoreBook = (world: WorldBookIR): Lorebook => ({
  name: world.name,
  entries: world.entries as LoreEntry[],
  scanDepth: null,
  tokenBudget: null,
  recursiveScanning: true,
})

/** The card's embedded book as a lore book, named after the card so its entries keep a stable id. */
const embeddedLoreBook = (cardName: string, book: CharacterBook): Lorebook => ({
  name: `${cardName}:embedded`,
  entries: parseCharacterBook(book).entries as LoreEntry[],
  scanDepth: numberOrNull(book.scan_depth),
  tokenBudget: numberOrNull(book.token_budget),
  recursiveScanning: book.recursive_scanning !== false,
})

/** The turn as the model sees it: in a send, the text the user just typed carries the USER_INPUT scripts. The stored message keeps what the user typed. */
const withUserInputRegex = (
  messages: readonly ChatMessage[],
  context: BuildRequestContext | undefined,
  sink: ReturnType<typeof createWarningSink>
): ChatMessage[] => {
  const last = messages.at(-1)
  if (context === undefined || context.mode !== 'send' || last === undefined || last.is_user !== true) {
    return [...messages]
  }
  const text = runRegexLayer(last.mes, context.regexScripts, RegexPlacement.USER_INPUT, regexDeps(null, sink), null)
  return [...messages.slice(0, -1), { ...last, mes: text }]
}

/** Activated world info after the WORLD_INFO scripts ran on every entry, regrouped the way the engine grouped it. */
interface LoreTexts {
  readonly before: readonly string[]
  readonly after: readonly string[]
  readonly beforeExamples: readonly string[]
  readonly afterExamples: readonly string[]
  readonly atDepth: readonly DepthInjection[]
  readonly topOfAuthorsNote: string
  readonly bottomOfAuthorsNote: string
  readonly outlets: Readonly<Record<string, string>>
}

const regexedLore = (
  lore: ActivationResult,
  scripts: readonly RegexScriptIR[],
  sink: ReturnType<typeof createWarningSink>
): LoreTexts => {
  const deps = regexDeps(null, sink)
  const textOf = new Map<string, string>()
  for (const entry of lore.allActivated) {
    textOf.set(entry.entryId, runRegexLayer(entry.content, scripts, RegexPlacement.WORLD_INFO, deps, null))
  }
  const list = (entries: readonly ActivatedEntry[]): string[] =>
    entries.map((entry) => textOf.get(entry.entryId) ?? entry.content)
  const join = (entries: readonly ActivatedEntry[]): string =>
    list(entries)
      .filter((text) => text !== '')
      .join('\n')
  const atDepth = lore.atDepth.flatMap((group) => {
    const text = join(group.entries)
    return text.trim() === '' ? [] : [{ depth: group.depth, role: loreRole(group.role), text }]
  })
  const outlets: Record<string, string> = {}
  for (const [name, group] of Object.entries(lore.outlets)) {
    outlets[name] = join(group.entries)
  }
  return {
    before: list(lore.worldInfoBefore.entries),
    after: list(lore.worldInfoAfter.entries),
    beforeExamples: list(lore.beforeExamples.entries),
    afterExamples: list(lore.afterExamples.entries),
    atDepth,
    topOfAuthorsNote: join(lore.topOfAuthorsNote.entries),
    bottomOfAuthorsNote: join(lore.bottomOfAuthorsNote.entries),
    outlets,
  }
}

/** The messages with `blocks` joined into one system message right after the leading system messages. */
const withSystemBlocks = (messages: readonly LlmMessage[], blocks: readonly string[]): LlmMessage[] => {
  if (blocks.length === 0) {
    return [...messages]
  }
  let index = 0
  while (messages[index]?.role === 'system') {
    index += 1
  }
  return [
    ...messages.slice(0, index),
    { role: 'system', content: blocks.join('\n\n') },
    ...messages.slice(index),
  ]
}

/** The leading system messages joined; null when the request does not open with one. */
export const leadingSystemText = (messages: readonly LlmMessage[]): string | null => {
  const leading: string[] = []
  for (const message of messages) {
    if (message.role !== 'system') {
      break
    }
    leading.push(message.content)
  }
  return leading.length === 0 ? null : leading.join('\n\n')
}

/** Builds the final provider messages using ST-compatible assembly and lore activation. */
export const buildChatRequest = (input: BuildRequestInput): BuildRequestResult => {
  const { card } = input
  const context = input.context
  const sink = createWarningSink()
  const regexScripts = context?.regexScripts ?? []
  const turnMessages = withUserInputRegex(input.messages, context, sink)

  const books: Lorebook[] = []
  const embedded = card.data.characterBook
  if ((input.embeddedBook ?? true) && embedded !== undefined) {
    books.push(embeddedLoreBook(card.data.name, embedded))
  }
  books.push(...input.worlds.map(toLoreBook))

  const personaText = context?.personaText ?? input.personaDescription
  const timedState = context?.timedState
  const lore = activateWorldInfo({
    books,
    chat: turnMessages.map((message) => ({ name: message.name, content: message.mes, isUser: message.is_user })),
    contextSize: input.contextSize,
    trigger: context === undefined ? 'normal' : loreTriggerOf(context.mode),
    scanSources: {
      personaDescription: personaText,
      characterDescription: card.data.description,
      characterPersonality: card.data.personality,
      characterDepthPrompt: cardDepthPrompt(card.data),
      scenario: card.data.scenario,
      creatorNotes: card.data.creatorNotes,
    },
    settings: context === undefined ? DEFAULT_WORLD_INFO_SETTINGS : context.loreSettings,
    messageCount: turnMessages.length,
    ...(timedState === undefined ? {} : { timedState }),
    countTokens,
  })

  const loreTexts = regexedLore(lore, regexScripts, sink)
  const macro = createRequestMacros({
    card: card.data,
    userName: input.userName,
    persona: personaText,
    messages: turnMessages,
    localVariables: input.localVariables,
    globalVariables: input.globalVariables,
    chatId: context?.runtime.chatId ?? '',
    outlets: loreTexts.outlets,
    runtime: {
      model: context?.runtime.model ?? '',
      maxContextTokens: input.contextSize,
      maxResponseTokens: input.maxResponseTokens,
    },
  })
  const expand = (text: string): string => macro.expand(text)

  const authorsNote = resolveAuthorsNote(
    context?.authorsNote ?? NO_AUTHORS_NOTE,
    input.summary ?? '',
    expand,
    turnMessages.length
  )

  // Hidden messages stay in the chat but leave the request; the prompt-only
  // AI_OUTPUT scripts then run on what is left, by depth from the newest.
  const visible = turnMessages.filter((message) => !messageIsHidden(message))
  const promptOnly = promptOnlyScripts(regexScripts)
  const history =
    promptOnly.length === 0
      ? visible
      : visible.map((message, index) => ({
          ...message,
          mes: runRegexLayer(
            message.mes,
            promptOnly,
            RegexPlacement.AI_OUTPUT,
            regexDeps(null, sink),
            visible.length - 1 - index
          ),
        }))

  const atDepth: DepthInjection[] =
    loreTexts.topOfAuthorsNote.trim() === ''
      ? []
      : [{ depth: 4, role: 'system', text: loreTexts.topOfAuthorsNote }]
  const atBottom: DepthInjection[] =
    loreTexts.bottomOfAuthorsNote.trim() === ''
      ? []
      : [{ depth: 0, role: 'system', text: loreTexts.bottomOfAuthorsNote }]
  const noteInjections: DepthInjection[] = authorsNote.atDepth === null ? [] : [authorsNote.atDepth]
  const scriptInjections = context?.scriptInjections ?? []
  const scriptDepth = scriptInjections
    .filter((injection) => injection.position === 'in_chat')
    .map(({ depth, role, text }) => ({ depth, role, text }))
  const scriptBlocks = scriptInjections
    .filter((injection) => injection.position === 'before_prompt')
    .map((injection) => injection.text)
  const depthInjections = [
    ...loreTexts.atDepth,
    ...atDepth,
    ...atBottom,
    ...noteInjections,
    ...(context?.personaInjections ?? []),
    ...scriptDepth,
  ].filter((injection) => injection.text.trim() !== '')

  const assembled = assemblePrompt(
    {
      card,
      preset: input.preset,
      personaDescription: input.personaDescription,
      messages: [...history],
      worldInfoBefore: [...loreTexts.before],
      worldInfoAfter: [...loreTexts.after],
      beforeExamples: [...loreTexts.beforeExamples],
      afterExamples: [...loreTexts.afterExamples],
      depthInjections,
      maxContextTokens: input.contextSize,
      maxResponseTokens: input.maxResponseTokens,
    },
    { expand, countTokens }
  )

  // Chat-scoped blocks that are not history, in order: `/inject before_prompt`
  // blocks, the summary, an in-prompt author's note, the guides, the stored
  // memories, the data bank excerpts and a rewrite directive.
  const blocks = [
    ...scriptBlocks,
    summaryBlock(authorsNote.summary),
    authorsNote.inPrompt,
    formatGuidesBlock(context?.guides ?? []),
    memoriesBlock(input.memories ?? []),
    input.dataBankBlock ?? '',
    context !== undefined && context.feedback !== '' ? rewriteDirective(context.feedback) : '',
  ].filter((block) => block !== '')
  const messages = withSystemBlocks(assembled.messages, blocks)

  const sampling = extractSampling(input.preset.sampler, input.maxResponseTokens)
  return {
    messages,
    system: leadingSystemText(messages),
    warnings: [...assembled.warnings, ...sampling.warnings, ...sink.messages()],
    sampling,
    stats: {
      promptTokens: messages.reduce((total, message) => total + countTokens(message.content), 0),
      historyKept: assembled.stats.historyKept,
      historyDropped: assembled.stats.historyDropped,
    },
    lore: { activated: lore.allActivated, diagnostics: lore.diagnostics, timedState: lore.timedState },
    macro,
  }
}

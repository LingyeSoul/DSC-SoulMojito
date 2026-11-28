import type { CharacterCardIR, ChatMessage, PresetIR, WorldBookIR } from '@dsh-soulmojito/format'
import { parseCharacterBook } from '@dsh-soulmojito/format'
import { createMacroEngine } from '@dsh-soulmojito/macros'
import type { VariableMap } from '@dsh-soulmojito/macros'
import { activateWorldInfo } from '@dsh-soulmojito/lore'
import type { ActivatedEntry, ActivationDiagnostics, Lorebook, LoreEntry } from '@dsh-soulmojito/lore'
import { assemblePrompt } from '@dsh-soulmojito/pipeline'
import type { LlmMessage } from '@dsh-soulmojito/pipeline'

export interface BuildRequestInput {
  readonly card: CharacterCardIR
  readonly preset: PresetIR
  readonly worlds: readonly WorldBookIR[]
  readonly messages: readonly ChatMessage[]
  readonly userName: string
  readonly personaDescription: string
  readonly contextSize: number
  readonly maxResponseTokens: number
  readonly localVariables: VariableMap
  readonly globalVariables: VariableMap
  readonly summary?: string
}

export interface SamplingConfig {
  readonly temperature: number | null
  readonly maxTokens: number | null
  readonly topP: number | null
  readonly topK: number | null
  readonly minP: number | null
  readonly repetitionPenalty: number | null
  readonly warnings: readonly string[]
}

export interface BuildRequestResult {
  readonly messages: readonly LlmMessage[]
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
  }
}

const countTokens = (text: string): number => Math.ceil(text.length / 3.5)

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
  if (sampler['seed'] !== undefined) {
    warnings.push('Sampler field "seed" is not supported by the active provider adapter and was not sent')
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

const loreRole = (role: number): 'system' | 'user' | 'assistant' => {
  if (role === 1) return 'user'
  if (role === 2) return 'assistant'
  return 'system'
}

const toLoreBook = (world: WorldBookIR): Lorebook => ({
  name: world.name,
  entries: world.entries as LoreEntry[],
  scanDepth: null,
  tokenBudget: null,
  recursiveScanning: true,
})

/** Builds the final provider messages using ST-compatible assembly and lore activation. */
export const buildChatRequest = (input: BuildRequestInput): BuildRequestResult => {
  const { card } = input
  const books: Lorebook[] = input.worlds.map(toLoreBook)
  if (card.data.characterBook !== undefined) {
    books.unshift(toLoreBook(parseCharacterBook(card.data.characterBook)))
  }

  const loreChat = input.messages.map((message) => ({
    name: message.name,
    content: message.mes,
    isUser: message.is_user,
  }))
  const lore = activateWorldInfo({
    books,
    chat: loreChat,
    contextSize: input.contextSize,
    settings: {
      scanDepth: 4,
      budgetPercent: 25,
      includeNames: true,
      recursive: false,
    },
    countTokens,
  })

  const macro = createMacroEngine({
    char: card.data.name,
    user: input.userName,
    persona: input.personaDescription,
    card: {
      description: card.data.description,
      personality: card.data.personality,
      scenario: card.data.scenario,
      mesExample: card.data.mesExample,
      systemPrompt: card.data.systemPrompt,
      postHistoryInstructions: card.data.postHistoryInstructions,
      creatorNotes: card.data.creatorNotes,
    },
    local: input.localVariables,
    global: input.globalVariables,
  })

  const assembled = assemblePrompt(
    {
      card,
      preset: input.preset,
      personaDescription: input.personaDescription,
      messages: [...input.messages],
      worldInfoBefore: lore.worldInfoBefore.text === '' ? [] : [lore.worldInfoBefore.text],
      worldInfoAfter: lore.worldInfoAfter.text === '' ? [] : [lore.worldInfoAfter.text],
      beforeExamples: lore.beforeExamples.text === '' ? [] : [lore.beforeExamples.text],
      afterExamples: lore.afterExamples.text === '' ? [] : [lore.afterExamples.text],
      depthInjections: lore.atDepth.map((group) => ({
        depth: group.depth,
        role: loreRole(group.role),
        text: group.text,
      })),
      maxContextTokens: input.contextSize,
      maxResponseTokens: input.maxResponseTokens,
    },
    { expand: (text) => macro.expand(text), countTokens }
  )

  const sampling = extractSampling(input.preset.sampler, input.maxResponseTokens)
  const summary = input.summary?.trim() ?? ''
  const messages: LlmMessage[] =
    summary === ''
      ? assembled.messages
      : [{ role: 'system', content: `[Earlier roleplay summary]\n${summary}` }, ...assembled.messages]

  return {
    messages,
    warnings: [...assembled.warnings, ...sampling.warnings],
    sampling,
    stats: {
      ...assembled.stats,
      promptTokens: assembled.stats.promptTokens + (summary === '' ? 0 : countTokens(summary)),
    },
    lore: { activated: lore.allActivated, diagnostics: lore.diagnostics },
  }
}
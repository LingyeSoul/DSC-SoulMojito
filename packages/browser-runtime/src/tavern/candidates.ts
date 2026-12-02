/**
 * Turn candidates: one lightweight completion proposes 3–6 messages the user
 * could send next. Candidates are suggestions only; this module never appends
 * a message, settles MVU or consumes `/inject` blocks.
 */

import type { AgentProvider, TurnCandidateView, TurnCandidatesView } from '@dsc/contracts'
import type { CharacterCardIR, ChatMessage } from '@dsh-soulmojito/format'
import type { LlmMessage } from '@dsh-soulmojito/pipeline'
import { streamChatCompletion } from './generate.js'
import type { SamplingConfig } from './prompt.js'
import { notesOf } from './views.js'
import { readCharacter, readChat, readTavernState } from './store.js'
import type { TavernContext } from './store.js'

const HISTORY_WINDOW = 10
const MAX_CANDIDATES = 6
const MAX_TEXT_LENGTH = 200
const CARD_EXCERPT = 1500

interface CandidateCharacter {
  readonly name: string
  readonly description: string
  readonly personality: string
  readonly scenario: string
}

interface CandidateInput {
  readonly character: CandidateCharacter
  readonly userName: string
  readonly history: readonly { readonly name: string; readonly isUser: boolean; readonly text: string }[]
  readonly guides: readonly string[]
  readonly feedback: string | null
}

export interface CandidateRequest {
  readonly system: string
  readonly messages: readonly LlmMessage[]
}

const excerpt = (text: string): string => {
  const trimmed = text.trim()
  return trimmed.length > CARD_EXCERPT ? `${trimmed.slice(0, CARD_EXCERPT)}…` : trimmed
}

const formatGuides = (guides: readonly string[]): string => {
  if (guides.length === 0) {
    return ''
  }
  return [
    'Conversation guides (persistent user directives; apply to every reply):',
    ...guides.map((guide) => `- ${guide}`),
  ].join('\n')
}

/** Builds the request for candidate generation; pure and deterministic. */
export const buildCandidateRequest = (input: CandidateInput): CandidateRequest => {
  const systemParts = [
    [
      'You propose candidate inputs for an ongoing roleplay chat.',
      'Based on the character, the user persona, the recent chat history and any conversation guides, propose 3 to 6 candidates for what the user could send next.',
      'Rules:',
      `- Each candidate is at most ${MAX_TEXT_LENGTH} characters and is written as the user's next message.`,
      '- kind "action" proposes something the user\'s character does or says; kind "scene" proposes a scene change or a narrative shift.',
      '- Ground every candidate in the provided history and character; do not advance the plot yourself and do not narrate outcomes — only propose.',
      '- Reply with ONLY a strict JSON array of objects, e.g. [{"kind":"action","text":"..."},{"kind":"scene","text":"..."}]. No prose, no code fences.',
    ].join('\n'),
  ]

  const card = [`Character: ${input.character.name}`]
  if (input.character.description.trim() !== '') card.push(`Description: ${excerpt(input.character.description)}`)
  if (input.character.personality.trim() !== '') card.push(`Personality: ${excerpt(input.character.personality)}`)
  if (input.character.scenario.trim() !== '') card.push(`Scenario: ${excerpt(input.character.scenario)}`)
  card.push(`User persona name: ${input.userName}`)
  systemParts.push(card.join('\n'))

  const guides = formatGuides(input.guides)
  if (guides !== '') systemParts.push(guides)

  if (input.feedback !== null) {
    systemParts.push(
      [
        'The user reviewed the previous candidates and asked for a revision:',
        `Feedback: ${input.feedback}`,
        'Keep what the feedback does not object to, and replace or adjust what it asks to change. Follow the same output rules.',
      ].join('\n')
    )
  }

  const history = input.history.slice(-HISTORY_WINDOW)
  const messages: LlmMessage[] = history.map((entry) => ({
    role: entry.isUser ? 'user' : 'assistant',
    content: `[${entry.name}] ${entry.text}`,
  }))
  messages.push({
    role: 'user',
    content:
      input.feedback === null
        ? 'Propose 3 to 6 candidate inputs for the user\'s next message. Reply with ONLY the JSON array.'
        : 'Revise the candidates according to the feedback. Reply with ONLY the JSON array.',
  })
  return { system: systemParts.join('\n\n'), messages }
}

const tryParseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** Extracts the first balanced JSON array, tolerating fences and surrounding prose. */
const extractFirstJsonArray = (text: string): unknown[] => {
  const trimmed = text.trim()
  const direct = tryParseJson(trimmed)
  if (Array.isArray(direct)) {
    return direct
  }
  const start = trimmed.indexOf('[')
  if (start === -1) {
    throw new Error('candidate output contains no JSON array')
  }
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < trimmed.length; index += 1) {
    const char = trimmed[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (inString && char === '\\') {
      escaped = true
      continue
    }
    if (char === '"') {
      inString = !inString
      continue
    }
    if (inString) {
      continue
    }
    if (char === '[') {
      depth += 1
      continue
    }
    if (char === ']') {
      depth -= 1
      if (depth === 0) {
        const parsed = tryParseJson(trimmed.slice(start, index + 1))
        if (!Array.isArray(parsed)) {
          throw new Error('candidate output is not a JSON array')
        }
        return parsed
      }
    }
  }
  throw new Error('candidate output contains no balanced JSON array')
}

const normalizeText = (value: unknown): string =>
  typeof value === 'string' ? value.trim().slice(0, MAX_TEXT_LENGTH) : ''

/** Parses candidates with the same tolerance as DSH: strings become action candidates. */
export const parseCandidates = (text: string): TurnCandidateView[] => {
  const raw = extractFirstJsonArray(text)
  const items: TurnCandidateView[] = []
  for (const entry of raw) {
    if (items.length >= MAX_CANDIDATES) {
      break
    }
    if (typeof entry === 'string') {
      const candidate = normalizeText(entry)
      if (candidate !== '') {
        items.push({ kind: 'action', text: candidate })
      }
      continue
    }
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      continue
    }
    const record = entry as Record<string, unknown>
    const candidate = normalizeText(record.text)
    if (candidate === '') {
      continue
    }
    items.push({ kind: record.kind === 'scene' ? 'scene' : 'action', text: candidate })
  }
  if (items.length === 0) {
    throw new Error('candidate output contained no usable candidates')
  }
  return items
}

const samplingOf = (maxTokens: number): SamplingConfig => ({
  temperature: 0.8,
  maxTokens,
  topP: null,
  topK: null,
  minP: null,
  repetitionPenalty: null,
  warnings: [],
})

const characterOf = (name: string, card: CharacterCardIR): CandidateCharacter => ({
  name: card.data.name.trim() === '' ? name : card.data.name,
  description: card.data.description,
  personality: card.data.personality,
  scenario: card.data.scenario,
})

const historyOf = (messages: readonly ChatMessage[], maxContextTokens: number) => {
  // The candidate request is light: keep the newest history that fits the
  // caller's context budget instead of sending the whole chat.
  const budgetChars = Math.max(1_000, Math.floor(maxContextTokens * 3.5))
  const kept: Array<{ readonly name: string; readonly isUser: boolean; readonly text: string }> = []
  let used = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.is_system) {
      continue
    }
    if (kept.length > 0 && used + message.mes.length > budgetChars) {
      break
    }
    kept.push({ name: message.name, isUser: message.is_user, text: message.mes })
    used += message.mes.length
  }
  return kept.reverse()
}

export interface CandidateGenerationInput {
  readonly ctx: TavernContext
  readonly character: string
  readonly chatId: string
  readonly provider: AgentProvider
  readonly maxContextTokens: number
  readonly maxResponseTokens: number
  readonly feedback: string | null
}

/** Runs one candidate completion; nothing is written to the chat. */
export const runCandidateGeneration = async (
  input: CandidateGenerationInput
): Promise<TurnCandidatesView> => {
  const state = await readTavernState(input.ctx)
  const { card } = await readCharacter(input.ctx, input.character)
  const log = await readChat(input.ctx, input.character, input.chatId)
  const notes = notesOf(log.header.chat_metadata)
  const request = buildCandidateRequest({
    character: characterOf(input.character, card),
    userName: state.userName,
    history: historyOf(log.messages, input.maxContextTokens),
    guides: notes.guides.map((guide) => guide.text),
    feedback: input.feedback,
  })
  const controller = new AbortController()
  const generated = await streamChatCompletion({
    provider: input.provider,
    messages: [{ role: 'system', content: request.system }, ...request.messages],
    sampling: samplingOf(input.maxResponseTokens),
    signal: controller.signal,
    onDelta: () => undefined,
    onReasoning: () => undefined,
  })
  if (generated.text.trim() === '') {
    throw new Error('The model returned no candidate text')
  }
  return {
    items: parseCandidates(generated.text),
    generatedAt: new Date().toISOString(),
    feedback: input.feedback,
  }
}
/**
 * Chat-scoped text a request carries outside the message history: the author's
 * note, the summary, the conversation guides and a rewrite directive.
 */

import type { ChatNotePosition, ChatNoteRole, ConversationGuideView } from '@dsc/contracts'
import type { DepthInjection } from '@dsh-soulmojito/pipeline'

export const SUMMARY_BLOCK_TITLE = '[Chat summary]'
export const GUIDES_BLOCK_HEADER = 'Conversation guides (persistent user directives; apply to every reply):'
/** Longest feedback a rewrite directive carries. */
export const FEEDBACK_MAX_LENGTH = 1000

/** The author's note as stored, its settings already resolved to the values the request uses. */
export interface AuthorsNoteInput {
  readonly prompt: string
  readonly position: ChatNotePosition
  readonly depth: number
  readonly role: ChatNoteRole
  /** 0 sends the note on every generation; N sends it when the message count is a multiple of N. */
  readonly interval: number
}

export interface ResolvedAuthorsNote {
  /** The note text when it is sent as a system block; empty when it is not sent or injected at a depth. */
  readonly inPrompt: string
  /** The injection of an `at_depth` note that is sent; null otherwise. */
  readonly atDepth: DepthInjection | null
  /** The summary as it is sent; empty when the chat has none. */
  readonly summary: string
}

/**
 * Places the author's note. The interval gates it on the message count. An
 * `at_depth` note becomes an injection at its depth and role, any other note a
 * system block. The summary does not depend on the note: it is sent whenever present.
 */
export const resolveAuthorsNote = (
  note: AuthorsNoteInput,
  summary: string,
  expand: (text: string) => string,
  messageCount: number
): ResolvedAuthorsNote => {
  const prompt = note.prompt.trim()
  const interval = note.interval > 0 ? Math.floor(note.interval) : 0
  const applies = prompt !== '' && (interval === 0 || messageCount % interval === 0)
  const text = applies ? expand(prompt) : ''
  const atDepth: DepthInjection | null =
    text !== '' && note.position === 'at_depth' ? { depth: note.depth, role: note.role, text } : null
  const summaryText = summary.trim()
  return {
    inPrompt: text !== '' && atDepth === null ? text : '',
    atDepth,
    summary: summaryText === '' ? '' : expand(summaryText),
  }
}

/** The summary as the system block ST sends it. */
export const summaryBlock = (summary: string): string => (summary === '' ? '' : `${SUMMARY_BLOCK_TITLE}\n${summary}`)

/** The guides as one block: a fixed header line, then one `- text` line per guide, oldest first. Empty when there are none. */
export const formatGuidesBlock = (guides: readonly ConversationGuideView[]): string => {
  if (guides.length === 0) {
    return ''
  }
  const lines = [...guides]
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .map((guide) => `- ${guide.text}`)
  return [GUIDES_BLOCK_HEADER, ...lines].join('\n')
}

/** The one-shot system block that tells the model how to rewrite the previous reply. */
export const rewriteDirective = (feedback: string): string =>
  `Rewrite directive for this reply (user feedback; revise the previous reply accordingly): ${feedback}`

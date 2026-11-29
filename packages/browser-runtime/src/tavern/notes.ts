/**
 * Chat-scoped notes as ST stores them in `chat_metadata`: the author's note
 * (`note_prompt` with `note_settings`), the summary and the conversation guides.
 */

import type { ChatNotesView } from '@dsc/contracts'
import type { Decoder } from '../protocol/decode.js'
import { array, integer, nonEmptyString, object, oneOf, string } from '../protocol/decode.js'

export const GUIDES_MAX_COUNT = 8
export const GUIDE_MAX_TEXT_LENGTH = 500

export const chatNotesSchema: Decoder<ChatNotesView> = object({
  notePrompt: string,
  noteSettings: object({
    position: oneOf(['in_prompt', 'at_depth'] as const),
    depth: integer(0, null),
    role: oneOf(['system', 'user', 'assistant'] as const),
    interval: integer(0, null),
  }),
  summary: string,
  guides: array(object({ id: nonEmptyString, text: string, createdAt: string })),
})

type Metadata = Readonly<Record<string, unknown>>

/**
 * Checks what the decoders cannot: at most eight guides, each a non-empty text
 * of at most 500 characters once trimmed, with ids no other guide shares.
 */
export const validateChatNotes = (notes: ChatNotesView): ChatNotesView => {
  if (notes.guides.length > GUIDES_MAX_COUNT) {
    throw new Error(
      `chat.notes: ${String(notes.guides.length)} guides were sent; a chat keeps at most ${String(GUIDES_MAX_COUNT)}`
    )
  }
  const ids = new Set<string>()
  const guides = notes.guides.map((guide, index) => {
    const text = guide.text.trim()
    if (text === '') {
      throw new Error(`chat.notes: guides[${String(index)}] text must not be empty`)
    }
    if (text.length > GUIDE_MAX_TEXT_LENGTH) {
      throw new Error(
        `chat.notes: guides[${String(index)}] text is ${String(text.length)} characters long; at most ${String(GUIDE_MAX_TEXT_LENGTH)} are allowed`
      )
    }
    if (ids.has(guide.id)) {
      throw new Error(`chat.notes: two guides share the id "${guide.id}"`)
    }
    ids.add(guide.id)
    return { ...guide, text }
  })
  return { ...notes, guides }
}

/**
 * The metadata with the notes stored. A blank note prompt drops `note_prompt`
 * and `note_settings`; a note always carries its settings. A blank summary drops
 * `summary`; no guides drops `guides`.
 */
export const applyChatNotes = (metadata: Metadata, notes: ChatNotesView): Metadata => {
  const next: Record<string, unknown> = { ...metadata }
  if (notes.notePrompt.trim() === '') {
    Reflect.deleteProperty(next, 'note_prompt')
    Reflect.deleteProperty(next, 'note_settings')
  } else {
    next['note_prompt'] = notes.notePrompt
    next['note_settings'] = { ...notes.noteSettings }
  }
  if (notes.summary.trim() === '') {
    Reflect.deleteProperty(next, 'summary')
  } else {
    next['summary'] = notes.summary
  }
  if (notes.guides.length === 0) {
    Reflect.deleteProperty(next, 'guides')
  } else {
    next['guides'] = notes.guides.map((guide) => ({ ...guide }))
  }
  return next
}

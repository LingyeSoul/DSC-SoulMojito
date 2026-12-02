/**
 * Reads the MVU `[initvar]` world-book entry. MagVarUpdate stores the initial
 * variable tree as YAML in a disabled lore entry whose comment contains
 * `[initvar]`; the host seeds it into a new chat so the native MVU settlement
 * and the card's status frontend start from the authored values instead of an
 * empty skeleton.
 */

import { load } from 'js-yaml'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import type { MvuJsonObject } from './mvu-guard.js'

const INITVAR_COMMENT = /\[initvar\]/i
const INITVAR_XML = /<initvar\b[^>]*>([\s\S]*?)<\/initvar>/i
const INITVAR_FENCE = /```[^\n]*\n([\s\S]*?)\n```/m

const isPlainObject = (value: unknown): value is MvuJsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The entry body with MVU's optional XML/fence wrappers removed. */
const initvarSource = (content: string): string => {
  const xml = INITVAR_XML.exec(content)?.[1] ?? content
  const fenced = INITVAR_FENCE.exec(xml)?.[1] ?? xml
  return fenced.trim()
}

const mergeInto = (target: MvuJsonObject, source: MvuJsonObject): MvuJsonObject => {
  const next: MvuJsonObject = { ...target }
  for (const [key, value] of Object.entries(source)) {
    const current = next[key]
    next[key] = isPlainObject(current) && isPlainObject(value)
      ? mergeInto(current, value)
      : structuredClone(value)
  }
  return next
}

/**
 * Parses the card's `[initvar]` entries, in book order, and deep-merges them.
 * A malformed entry is a card error: silently dropping it would leave the
 * status panel and the prompt with an unexplained empty tree.
 */
export const initvarVariablesOf = (card: CharacterCardIR): MvuJsonObject => {
  let merged: MvuJsonObject = {}
  for (const entry of card.data.characterBook?.entries ?? []) {
    const comment = entry.comment ?? ''
    if (!INITVAR_COMMENT.test(comment)) {
      continue
    }
    const source = initvarSource(entry.content ?? '')
    if (source === '') {
      continue
    }
    let parsed: unknown
    try {
      parsed = load(source)
    } catch (cause) {
      throw new Error(`Character card initvar entry "${comment}" is not valid YAML`, { cause })
    }
    if (!isPlainObject(parsed)) {
      throw new Error(`Character card initvar entry "${comment}" must parse to an object`)
    }
    merged = mergeInto(merged, parsed)
  }
  return Object.keys(merged).length === 0 ? {} : { stat_data: merged }
}

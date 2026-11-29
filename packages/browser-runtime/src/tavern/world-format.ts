/**
 * World info entry conversion between the vendored IR and the wire view. Both
 * shapes are the normalized ST-native entry; the wire view makes `extra` always
 * present and copies arrays so a handler can never mutate stored data.
 */

import type { WorldDetailView, WorldEntry } from '@dsc/contracts'
import type { LoreEntry, WorldBookIR } from '@dsh-soulmojito/format'
import { parseWorldInfoFile, serializeWorldInfoFile } from '@dsh-soulmojito/format'
import type { Decoder } from '../protocol/decode.js'
import { array, boolean, integer, nullable, number, object, rawObject, string } from '../protocol/decode.js'

export const toWorldEntryView = (entry: LoreEntry): WorldEntry => ({
  uid: entry.uid,
  key: [...entry.key],
  keysecondary: [...entry.keysecondary],
  comment: entry.comment,
  content: entry.content,
  constant: entry.constant,
  vectorized: entry.vectorized,
  selective: entry.selective,
  selectiveLogic: entry.selectiveLogic,
  addMemo: entry.addMemo,
  order: entry.order,
  position: entry.position,
  disable: entry.disable,
  ignoreBudget: entry.ignoreBudget,
  excludeRecursion: entry.excludeRecursion,
  preventRecursion: entry.preventRecursion,
  delayUntilRecursion: entry.delayUntilRecursion,
  probability: entry.probability,
  useProbability: entry.useProbability,
  depth: entry.depth,
  outletName: entry.outletName,
  group: entry.group,
  groupOverride: entry.groupOverride,
  groupWeight: entry.groupWeight,
  scanDepth: entry.scanDepth,
  caseSensitive: entry.caseSensitive,
  matchWholeWords: entry.matchWholeWords,
  useGroupScoring: entry.useGroupScoring,
  automationId: entry.automationId,
  role: entry.role,
  sticky: entry.sticky,
  cooldown: entry.cooldown,
  delay: entry.delay,
  triggers: [...entry.triggers],
  matchPersonaDescription: entry.matchPersonaDescription,
  matchCharacterDescription: entry.matchCharacterDescription,
  matchCharacterPersonality: entry.matchCharacterPersonality,
  matchCharacterDepthPrompt: entry.matchCharacterDepthPrompt,
  matchScenario: entry.matchScenario,
  matchCreatorNotes: entry.matchCreatorNotes,
  extra: entry.extra === undefined ? {} : { ...entry.extra },
})

export const toWorldLoreEntry = (view: WorldEntry): LoreEntry => ({
  uid: view.uid,
  key: [...view.key],
  keysecondary: [...view.keysecondary],
  comment: view.comment,
  content: view.content,
  constant: view.constant,
  vectorized: view.vectorized,
  selective: view.selective,
  selectiveLogic: view.selectiveLogic,
  addMemo: view.addMemo,
  order: view.order,
  position: view.position,
  disable: view.disable,
  ignoreBudget: view.ignoreBudget,
  excludeRecursion: view.excludeRecursion,
  preventRecursion: view.preventRecursion,
  delayUntilRecursion: view.delayUntilRecursion,
  probability: view.probability,
  useProbability: view.useProbability,
  depth: view.depth,
  outletName: view.outletName,
  group: view.group,
  groupOverride: view.groupOverride,
  groupWeight: view.groupWeight,
  scanDepth: view.scanDepth,
  caseSensitive: view.caseSensitive,
  matchWholeWords: view.matchWholeWords,
  useGroupScoring: view.useGroupScoring,
  automationId: view.automationId,
  role: view.role,
  sticky: view.sticky,
  cooldown: view.cooldown,
  delay: view.delay,
  triggers: [...view.triggers],
  matchPersonaDescription: view.matchPersonaDescription,
  matchCharacterDescription: view.matchCharacterDescription,
  matchCharacterPersonality: view.matchCharacterPersonality,
  matchCharacterDepthPrompt: view.matchCharacterDepthPrompt,
  matchScenario: view.matchScenario,
  matchCreatorNotes: view.matchCreatorNotes,
  ...(Object.keys(view.extra).length === 0 ? {} : { extra: { ...view.extra } }),
})

export const toWorldDetailView = (world: WorldBookIR): WorldDetailView => ({
  name: world.name,
  entries: world.entries.map(toWorldEntryView),
  extra: world.extra === undefined ? {} : { ...world.extra },
})

export const toWorldLoreBook = (name: string, view: WorldDetailView): WorldBookIR => ({
  name,
  entries: view.entries.map(toWorldLoreEntry),
  ...(Object.keys(view.extra).length === 0 ? {} : { extra: { ...view.extra } }),
})

/** One wire entry; every declared field is required and unknown keys travel in `extra`. */
export const worldEntrySchema: Decoder<WorldEntry> = object({
  uid: integer(null, null),
  key: array(string),
  keysecondary: array(string),
  comment: string,
  content: string,
  constant: boolean,
  vectorized: boolean,
  selective: boolean,
  selectiveLogic: number,
  addMemo: boolean,
  order: number,
  position: number,
  disable: boolean,
  ignoreBudget: boolean,
  excludeRecursion: boolean,
  preventRecursion: boolean,
  delayUntilRecursion: number,
  probability: number,
  useProbability: boolean,
  depth: number,
  outletName: string,
  group: string,
  groupOverride: boolean,
  groupWeight: number,
  scanDepth: nullable(number),
  caseSensitive: nullable(boolean),
  matchWholeWords: nullable(boolean),
  useGroupScoring: nullable(boolean),
  automationId: string,
  role: number,
  sticky: nullable(number),
  cooldown: nullable(number),
  delay: nullable(number),
  triggers: array(string),
  matchPersonaDescription: boolean,
  matchCharacterDescription: boolean,
  matchCharacterPersonality: boolean,
  matchCharacterDepthPrompt: boolean,
  matchScenario: boolean,
  matchCreatorNotes: boolean,
  extra: rawObject,
})

/**
 * Resolves the uids of an entry list that replaces `stored`. An entry keeps its
 * uid when a stored entry has it or when it is a fresh positive uid; every other
 * entry is new and receives `max(uid) + 1`. Two entries claiming the same
 * positive uid is an error. Input entries are never mutated.
 */
export const assignWorldEntryUids = (
  incoming: readonly WorldEntry[],
  stored: readonly { readonly uid: number }[]
): readonly WorldEntry[] => {
  const storedUids = new Set(stored.map((entry) => entry.uid))
  const claimed = new Set<number>()
  const highest = Math.max(-1, ...storedUids, ...incoming.map((entry) => entry.uid))
  let next = highest + 1
  return incoming.map((entry) => {
    const { uid } = entry
    const refersToStored = storedUids.has(uid) && !claimed.has(uid)
    if (uid >= 1 || refersToStored) {
      if (claimed.has(uid)) {
        throw new Error(`Two world entries share the uid ${String(uid)}`)
      }
      claimed.add(uid)
      return entry
    }
    const assigned = next
    next += 1
    claimed.add(assigned)
    return { ...entry, uid: assigned }
  })
}

/**
 * The entry list as a world file object. Uniqueness of the uids is proven by a
 * serialize/parse round trip, because the file maps entries by uid and would
 * silently fold duplicates into one.
 */
export const toValidatedWorldBook = (name: string, view: WorldDetailView): WorldBookIR => {
  const book = toWorldLoreBook(name, view)
  const parsed = parseWorldInfoFile(name, serializeWorldInfoFile(book))
  const expected = book.entries.map((entry) => entry.uid).sort((left, right) => left - right)
  const actual = parsed.entries.map((entry) => entry.uid)
  if (expected.length !== actual.length || expected.some((uid, index) => uid !== actual[index])) {
    throw new Error(`World "${name}" must have unique entry uids`)
  }
  return parsed
}

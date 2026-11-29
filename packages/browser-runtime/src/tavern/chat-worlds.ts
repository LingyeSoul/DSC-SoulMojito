/**
 * World info files in effect for a chat. A chat can pin its own list; when it
 * does not, the workspace selection applies. Card-linked worlds are added by the
 * generation request builder (`request/worlds.ts`), which knows the active card.
 */

import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { legacyWorldOf } from './views.js'
import type { TavernState } from './state.js'

const stringList = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : null

/** Pinned list in `chat_metadata.worlds`; older builds stored a single `world`. */
export const pinnedChatWorlds = (metadata: Readonly<Record<string, unknown>>): string[] | null => {
  const list = stringList(metadata.worlds)
  if (list !== null) {
    return list
  }
  const legacy = legacyWorldOf(metadata)
  return legacy === '' ? null : [legacy]
}

export const resolveChatWorlds = (
  state: TavernState,
  metadata: Readonly<Record<string, unknown>>
): readonly string[] => pinnedChatWorlds(metadata) ?? state.activeWorlds

/** The world file a card links through `data.extensions.world`; null when the card links none. */
export const linkedWorldOf = (card: CharacterCardIR): string | null => {
  const linked = card.data.extensions['world']
  return typeof linked === 'string' && linked.trim() !== '' ? linked.trim() : null
}

/** True when the user switched this card-linked world off, or stopped following card links altogether. */
export const linkedWorldSuppressed = (state: TavernState, linkedWorld: string): boolean =>
  !state.worldFollowsCharacter || state.disabledAutoWorlds.includes(linkedWorld)

/**
 * World info files in effect for one request.
 *
 * The chat's pinned list applies when it has one, else the workspace selection.
 * The card-linked world joins them while card links are followed and the user
 * has not switched that world off. A world whose file is missing is skipped and
 * reported; the card's embedded `character_book` stands in only when the linked
 * file is missing, so an imported world is never activated twice.
 */

import type { CharacterCardIR, WorldBookIR } from '@dsh-soulmojito/format'
import { isMissing, readWorld } from '../store.js'
import type { TavernContext } from '../store.js'
import { linkedWorldOf, linkedWorldSuppressed, resolveChatWorlds } from '../chat-worlds.js'
import type { TavernState } from '../state.js'

export interface RequestWorlds {
  /** Names of the world files that were read. */
  readonly names: readonly string[]
  readonly books: readonly WorldBookIR[]
  /** True when the card's embedded `character_book` backs this request. */
  readonly embeddedBook: boolean
  readonly warnings: readonly string[]
}

export const missingWorldWarning = (name: string): string => `World info file ${name} is missing and was skipped`

const readWorldIfPresent = async (ctx: TavernContext, name: string): Promise<WorldBookIR | null> => {
  try {
    return await readWorld(ctx, name)
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw error
  }
}

/** Resolves the worlds of a chat for generation and reads their files. */
export const collectRequestWorlds = async (
  ctx: TavernContext,
  state: TavernState,
  card: CharacterCardIR,
  metadata: Readonly<Record<string, unknown>>
): Promise<RequestWorlds> => {
  const selected = resolveChatWorlds(state, metadata)
  const linked = linkedWorldOf(card)
  const linkedSuppressed = linked !== null && linkedWorldSuppressed(state, linked)
  const wanted =
    linked !== null && !linkedSuppressed && !selected.includes(linked) ? [...selected, linked] : selected
  const names: string[] = []
  const books: WorldBookIR[] = []
  const warnings: string[] = []
  for (const name of wanted) {
    const world = await readWorldIfPresent(ctx, name)
    if (world === null) {
      warnings.push(missingWorldWarning(name))
      continue
    }
    names.push(world.name)
    books.push(world)
  }
  const linkedLoaded = linked !== null && names.includes(linked)
  return {
    names,
    books,
    embeddedBook: state.worldFollowsCharacter && card.data.characterBook !== undefined && !linkedLoaded && !linkedSuppressed,
    warnings,
  }
}

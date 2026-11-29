/**
 * Quick reply sets, stored inside the settings file. A set is a named list of
 * STscript lines the composer can run with one click.
 */

import type { QuickReplySetView, TavernParams } from '@dsc/contracts'
import type { Decoder } from '../protocol/decode.js'
import { array, boolean, nonEmptyString, object, string } from '../protocol/decode.js'
import { readTavernState, updateTavernState } from './state.js'
import type { TavernContext } from './store.js'

const MAX_COMMANDS_PER_SET = 500
const MAX_COMMAND_CHARACTERS = 8000

export const quickReplySetSchema: Decoder<QuickReplySetView> = object({
  id: nonEmptyString,
  name: nonEmptyString,
  enabled: boolean,
  isGlobal: boolean,
  automationId: string,
  commands: array(string),
})

export const quickRepliesSaveSchema: Decoder<TavernParams<'quickReplies.save'>> = object({
  sets: array(quickReplySetSchema),
})

/** Rejects duplicate ids or names and sets larger than the composer can run. */
export const validateQuickReplySets = (sets: readonly QuickReplySetView[]): readonly QuickReplySetView[] => {
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const set of sets) {
    if (set.commands.length > MAX_COMMANDS_PER_SET) {
      throw new Error(
        `Quick reply set "${set.name}" has ${String(set.commands.length)} commands; the limit is ${String(MAX_COMMANDS_PER_SET)}`
      )
    }
    const characters = set.commands.reduce((total, command) => total + command.length, 0)
    if (characters > MAX_COMMAND_CHARACTERS) {
      throw new Error(
        `Quick reply set "${set.name}" is ${String(characters)} characters long; the limit is ${String(MAX_COMMAND_CHARACTERS)}`
      )
    }
    if (ids.has(set.id)) {
      throw new Error(`Two quick reply sets share the id "${set.id}"`)
    }
    const lowerName = set.name.trim().toLowerCase()
    if (names.has(lowerName)) {
      throw new Error(`Two quick reply sets share the name "${set.name}"`)
    }
    ids.add(set.id)
    names.add(lowerName)
  }
  return sets
}

/** The stored sets, validated; a malformed entry names its position instead of being dropped. */
export const readQuickReplySets = async (ctx: TavernContext): Promise<readonly QuickReplySetView[]> => {
  const raw = (await readTavernState(ctx)).quickReplies
  return raw.map((entry, index) => quickReplySetSchema.read(entry, `state.json quickReplies[${String(index)}]`))
}

export const writeQuickReplySets = async (
  ctx: TavernContext,
  sets: readonly QuickReplySetView[]
): Promise<readonly QuickReplySetView[]> => {
  const validated = validateQuickReplySets(sets)
  await updateTavernState(ctx, (state) => ({ ...state, quickReplies: validated }))
  return validated
}

/** Joins the commands of one set into a single script; lines share one variable scope. */
export const quickReplyScript = (set: QuickReplySetView): string =>
  set.commands
    .map((command) => command.trim())
    .filter((command) => command !== '')
    .join('\n')

/** The enabled set whose automation id matches; world info entries use it to run on activation. */
export const quickReplySetForAutomation = (
  sets: readonly QuickReplySetView[],
  automationId: string
): QuickReplySetView | null =>
  sets.find((set) => set.enabled && set.automationId === automationId) ?? null

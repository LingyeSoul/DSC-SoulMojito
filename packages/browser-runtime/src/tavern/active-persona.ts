/**
 * The persona a chat speaks as: the active persona file, or the inline persona
 * text older builds stored in the settings file.
 */

import { PERSONA_POSITION } from '@dsc/contracts'
import { readPersona } from './personas.js'
import type { PersonaRecord } from './personas.js'
import type { TavernContext } from './store.js'
import type { TavernState } from './state.js'

/** The active persona; null when none is selected. A selected persona whose file is missing is an error. */
export const readActivePersona = async (
  ctx: TavernContext,
  state: TavernState
): Promise<PersonaRecord | null> => {
  if (state.activePersona === '') {
    return state.persona === ''
      ? null
      : {
          name: '',
          description: state.persona,
          position: PERSONA_POSITION.IN_PROMPT,
          depth: null,
          role: 0,
          title: null,
        }
  }
  const persona = await readPersona(ctx, state.activePersona)
  if (persona === null) {
    throw new Error(`The active persona "${state.activePersona}" does not exist`)
  }
  return persona
}

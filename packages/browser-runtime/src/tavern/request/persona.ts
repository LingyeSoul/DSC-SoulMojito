/**
 * Where a persona's description goes in a request, following the ST position codes.
 */

import { PERSONA_POSITION } from '@dsc/contracts'
import type { DepthInjection } from '@dsh-soulmojito/pipeline'
import type { PersonaRecord } from '../personas.js'

export interface PersonaPlacement {
  /** The description when it lands on the `personaDescription` marker; empty when it is injected instead or never sent. */
  readonly description: string
  /** Depth injections the persona adds to the history. */
  readonly injections: readonly DepthInjection[]
}

const roleOf = (role: number): DepthInjection['role'] =>
  role === 1 ? 'user' : role === 2 ? 'assistant' : 'system'

/** What a request carries for a chat that has no persona: nothing. */
export const NO_PERSONA: PersonaPlacement = { description: '', injections: [] }

/**
 * Places a persona: on the `personaDescription` marker (the default), at a depth
 * in the history with its role, at the top or bottom of the author's-note channel
 * as a system injection, or nowhere when it is stored but never sent.
 */
export const placePersona = (persona: PersonaRecord): PersonaPlacement => {
  switch (persona.position) {
    case PERSONA_POSITION.AT_DEPTH:
      return {
        description: '',
        injections: [{ depth: persona.depth ?? 4, role: roleOf(persona.role), text: persona.description }],
      }
    case PERSONA_POSITION.NOTE_TOP:
      return { description: '', injections: [{ depth: 4, role: 'system', text: persona.description }] }
    case PERSONA_POSITION.NOTE_BOTTOM:
      return { description: '', injections: [{ depth: 0, role: 'system', text: persona.description }] }
    case PERSONA_POSITION.EXCLUDED:
      return { description: '', injections: [] }
    default:
      return { description: persona.description, injections: [] }
  }
}

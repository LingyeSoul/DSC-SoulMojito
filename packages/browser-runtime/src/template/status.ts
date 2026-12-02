/**
 * The status panel environment. Plan validation and `chat.status` share this
 * builder so an accepted MVU template cannot fail differently when the panel
 * mounts.
 */

import type { CharacterCardIR } from '@dsh-soulmojito/format'
import type { TemplateSandboxInput } from './runtime.js'

export type StatusTemplateInput = Omit<TemplateSandboxInput, 'code' | 'where' | 'allowWrites'>

export const statusTemplateInputOf = (
  character: CharacterCardIR['data'],
  userName: string,
  variables: Readonly<Record<string, unknown>>,
  globalVariables: Readonly<Record<string, unknown>>
): StatusTemplateInput => {
  const renderVariables = Object.fromEntries(
    Object.entries(structuredClone(variables)).filter(
      ([name]) => name !== '$schema' && name !== '$rules'
    )
  )
  return {
    values: {
      ...renderVariables,
      char: character.name,
      user: userName,
      character,
      variables: renderVariables,
      status: renderVariables['status'] ?? renderVariables['stat_data'] ?? {},
      stat_data: renderVariables['stat_data'] ?? {},
    },
    variables: renderVariables,
    globalVariables,
    worlds: [],
    presets: [],
    character,
    characterName: character.name,
  }
}
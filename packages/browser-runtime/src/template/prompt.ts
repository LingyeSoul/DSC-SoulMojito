import type { CharacterCardIR, PresetIR, WorldBookIR } from '@dsh-soulmojito/format'
import { isRecord } from '@dsc/contracts'
import { hasTemplateTag } from './runtime.js'
import { renderSandboxedTemplate } from './runtime.js'
import type { TemplateSandboxInput } from './runtime.js'

export interface PresetTemplateInput {
  readonly preset: PresetIR
  readonly card: CharacterCardIR
  readonly worlds: readonly WorldBookIR[]
  readonly userName: string
  readonly persona: string
  readonly localVariables: Readonly<Record<string, unknown>>
  readonly globalVariables: Readonly<Record<string, unknown>>
}

const worldEntriesOf = (worlds: readonly WorldBookIR[]): TemplateSandboxInput['worlds'] =>
  worlds.flatMap((world) =>
    world.entries.map((entry) => ({
      book: world.name,
      uid: entry.uid,
      comment: entry.comment,
      content: entry.content,
    }))
  )

const presetPromptsOf = (preset: PresetIR): TemplateSandboxInput['presets'] =>
  preset.prompts.flatMap((prompt) =>
    'content' in prompt && typeof prompt.content === 'string'
      ? [{ name: prompt.name, content: prompt.content }]
      : []
  )

/** Renders EJS inside preset prompt content before ST macro expansion. */
export const renderPresetTemplates = async (input: PresetTemplateInput): Promise<PresetIR> => {
  const values: Record<string, unknown> = {
    char: input.card.data.name,
    user: input.userName,
    persona: input.persona,
    character: input.card.data,
  }
  const worlds = worldEntriesOf(input.worlds)
  const presets = presetPromptsOf(input.preset)
  const prompts = await Promise.all(
    input.preset.prompts.map(async (prompt) => {
      if (!('content' in prompt) || typeof prompt.content !== 'string' || !hasTemplateTag(prompt.content)) {
        return prompt
      }
      const rendered = await renderSandboxedTemplate({
        code: prompt.content,
        where: `preset prompt "${prompt.name}"`,
        values,
        variables: input.localVariables,
        globalVariables: input.globalVariables,
        worlds,
        presets,
        character: input.card.data,
        characterName: input.card.data.name,
        allowWrites: false,
      })
      return { ...prompt, content: rendered.text }
    })
  )
  return { ...input.preset, prompts }
}

export const templateVariablesOf = (
  metadata: Readonly<Record<string, unknown>>
): Readonly<Record<string, string | number | boolean>> => {
  const variables = metadata['variables']
  if (!isRecord(variables)) {
    return {}
  }
  const result: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(variables)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      result[key] = value
    }
  }
  return result
}

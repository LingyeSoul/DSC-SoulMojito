import type { CharacterCardIR, PresetIR, WorldBookIR } from '@dsh-soulmojito/format'
import { hasTemplateTag, renderTemplate } from './runtime.js'

export interface PresetTemplateInput {
  readonly preset: PresetIR
  readonly card: CharacterCardIR
  readonly worlds: readonly WorldBookIR[]
  readonly userName: string
  readonly persona: string
  readonly localVariables: Readonly<Record<string, unknown>>
  readonly globalVariables: Readonly<Record<string, unknown>>
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const worldEntry = (worlds: readonly WorldBookIR[], title: unknown, book: unknown): string => {
  const selected =
    typeof book === 'string' && book.trim() !== ''
      ? worlds.filter((world) => world.name === book)
      : worlds
  for (const world of selected) {
    const found = world.entries.find((entry) => {
      if (typeof title === 'number') {
        return entry.uid === title
      }
      return entry.comment === String(title)
    })
    if (found !== undefined) {
      return found.content
    }
  }
  return ''
}

/** Renders EJS inside preset prompt content before ST macro expansion. */
export const renderPresetTemplates = async (input: PresetTemplateInput): Promise<PresetIR> => {
  const env: Record<string, unknown> = {
    char: input.card.data.name,
    user: input.userName,
    persona: input.persona,
    character: input.card.data,
    getvar: (key: unknown): unknown => input.localVariables[String(key)],
    getglobalvar: (key: unknown): unknown => input.globalVariables[String(key)],
    getwi: (title: unknown, book: unknown): string => worldEntry(input.worlds, title, book),
    getchar: (name: unknown): unknown => {
      const target = typeof name === 'string' && name !== '' && name !== 'current' ? name : input.card.data.name
      return target === input.card.data.name ? input.card.data : null
    },
    getpreset: (name: unknown): unknown => {
      const prompt = input.preset.prompts.find((entry) => entry.name === String(name))
      return prompt === undefined ? null : { name: prompt.name, content: prompt.content }
    },
    setvar: (): never => {
      throw new Error('setvar is not available while assembling preset prompts')
    },
    setglobalvar: (): never => {
      throw new Error('setglobalvar is not available while assembling preset prompts')
    },
  }
  const prompts = await Promise.all(
    input.preset.prompts.map(async (prompt) => {
      if (!('content' in prompt) || typeof prompt.content !== 'string' || !hasTemplateTag(prompt.content)) {
        return prompt
      }
      return {
        ...prompt,
        content: await renderTemplate(prompt.content, env, {
          where: `preset prompt "${prompt.name}"`,
        }),
      }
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
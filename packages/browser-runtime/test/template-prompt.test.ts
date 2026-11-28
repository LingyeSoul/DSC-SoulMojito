import { describe, expect, it } from 'vitest'
import type { CharacterCardIR, PresetIR } from '@dsh-soulmojito/format'
import { createDefaultPreset } from '../src/tavern/default-preset.js'
import { renderPresetTemplates } from '../src/template/prompt.js'

const card = {
  data: {
    name: 'Preset Hero',
    description: '',
    personality: '',
    scenario: '',
    firstMes: '',
    mesExample: '',
    systemPrompt: '',
    postHistoryInstructions: '',
    creatorNotes: '',
  },
} as unknown as CharacterCardIR

const withTemplate = (preset: PresetIR): PresetIR => {
  let changed = false
  const prompts = preset.prompts.map((prompt) => {
    if (!changed && 'content' in prompt && typeof prompt.content === 'string') {
      changed = true
      return { ...prompt, content: '<%= char %>/<%= await getvar("mood") %>' }
    }
    return prompt
  })
  return { ...preset, prompts }
}

describe('preset EJS templates', () => {
  it('renders prompt content before assembly', async () => {
    const preset = withTemplate(createDefaultPreset())
    const rendered = await renderPresetTemplates({
      preset,
      card,
      worlds: [],
      userName: 'User',
      persona: 'Persona',
      localVariables: { mood: 'calm' },
      globalVariables: {},
    })
    const contents = rendered.prompts.filter(
      (prompt): prompt is Extract<typeof prompt, { content: string }> => 'content' in prompt
    )
    expect(contents.some((prompt) => prompt.content === 'Preset Hero/calm')).toBe(true)
  })
})

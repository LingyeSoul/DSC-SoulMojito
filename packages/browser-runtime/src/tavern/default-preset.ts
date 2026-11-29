import { DEFAULT_PRESET_NAME } from '@dsc/contracts'
import type { PresetIR } from '@dsh-soulmojito/format'

export { DEFAULT_PRESET_NAME }

/** Synthetic ST chat-completion preset; no third-party prompt text. */
export const createDefaultPreset = (): PresetIR => ({
  prompts: [
    {
      name: 'Main Prompt',
      identifier: 'main',
      role: 'system',
      content:
        "Write {{char}}'s next reply in a fictional roleplay between {{char}} and {{user}}. Stay in character, advance the scene, and never speak for {{user}}.",
      system_prompt: true,
    },
    { name: 'World Info (before)', identifier: 'worldInfoBefore', marker: true, system_prompt: true },
    { name: 'Character Description', identifier: 'charDescription', marker: true, system_prompt: true },
    { name: 'Character Personality', identifier: 'charPersonality', marker: true, system_prompt: true },
    { name: 'Scenario', identifier: 'scenario', marker: true, system_prompt: true },
    { name: 'Dialogue Examples', identifier: 'dialogueExamples', marker: true, system_prompt: true },
    { name: 'Chat History', identifier: 'chatHistory', marker: true, system_prompt: true },
    { name: 'World Info (after)', identifier: 'worldInfoAfter', marker: true, system_prompt: true },
    {
      name: 'Jailbreak',
      identifier: 'jailbreak',
      role: 'system',
      content: 'Continue the roleplay as {{char}}. Output only the next in-character reply.',
      system_prompt: true,
    },
  ],
  promptOrder: [
    {
      character_id: 100001,
      order: [
        { identifier: 'main', enabled: true },
        { identifier: 'worldInfoBefore', enabled: true },
        { identifier: 'charDescription', enabled: true },
        { identifier: 'charPersonality', enabled: true },
        { identifier: 'scenario', enabled: true },
        { identifier: 'dialogueExamples', enabled: true },
        { identifier: 'chatHistory', enabled: true },
        { identifier: 'worldInfoAfter', enabled: true },
        { identifier: 'jailbreak', enabled: true },
      ],
    },
  ],
  sampler: {
    temperature: 0.8,
    top_p: 0.95,
    openai_max_context: 128000,
    openai_max_tokens: 1024,
    wi_format: '{0}',
    scenario_format: '{{scenario}}',
    personality_format: '{{personality}}',
    squash_system_messages: false,
  },
})
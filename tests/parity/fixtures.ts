import type {
  CharacterBook,
  CharacterCardIR,
  ChatMessage,
  PresetIR,
} from '../../vendor/dsh-soulmojito/tavern-format/src/types.js'

/** Synthetic fixture text only: every prompt, entry, and message is invented here. */

export const USER_NAME = 'Robin'
export const PERSONA_DESCRIPTION = 'A lighthouse keeper who writes down every ship that passes.'

export const CONSTANT_ENTRY_UID = 1
export const COMPASS_ENTRY_UID = 2
export const HERON_ENTRY_UID = 3

export const LAMP_CONTENT = 'The lighthouse lamp burns with a steady amber light.'
export const COMPASS_CONTENT =
  'The brass compass always points toward the drowned bell tower, not north.'
export const HERON_CONTENT = 'A grey heron nests in the broken lantern room.'

const CARD_DESCRIPTION =
  '{{char}} is a wandering cartographer who maps storm-lit coastlines. She keeps a brass compass at her belt and a roll of oiled charts under one arm.'
const CARD_PERSONALITY = 'Patient, dry-witted, and stubborn about finishing every map she starts.'
const CARD_SCENARIO =
  '{{char}} and {{user}} shelter in a cliffside lighthouse while a gale tears at the shutters.'
const CARD_FIRST_MES = 'Mira looks up from her chart. "The tide is rising, {{user}}. Stay by the lamp."'
const CARD_MES_EXAMPLE = [
  '<START>',
  '{{user}}: What are you drawing?',
  '{{char}}: The coastline, as it will be tomorrow.',
  '<START>',
  '{{user}}: And if the storm erases it?',
  '{{char}}: Then I draw it again.',
].join('\n')
const CARD_SYSTEM_PROMPT = ''
const CARD_POST_HISTORY_INSTRUCTIONS = ''

const characterBook = (): CharacterBook => ({
  name: 'Synthetic Storm Book',
  entries: [
    {
      id: CONSTANT_ENTRY_UID,
      keys: [],
      content: LAMP_CONTENT,
      enabled: true,
      insertion_order: 120,
      constant: true,
      position: 'before_char',
      comment: 'Always-on lighthouse detail',
    },
    {
      id: COMPASS_ENTRY_UID,
      keys: ['compass'],
      content: COMPASS_CONTENT,
      enabled: true,
      insertion_order: 50,
      position: 'before_char',
      comment: 'Compass keyword entry',
    },
    {
      id: HERON_ENTRY_UID,
      keys: ['heron'],
      content: HERON_CONTENT,
      enabled: true,
      insertion_order: 40,
      position: 'before_char',
      comment: 'Never mentioned in this chat',
    },
  ],
})

export const CHAT_MESSAGES: readonly ChatMessage[] = [
  {
    name: USER_NAME,
    is_user: true,
    is_system: false,
    send_date: '2026-01-01T20:00:00.000Z',
    mes:
      'The wind has been clawing at the shutters for an hour, and the lamp above us keeps guttering. ' +
      'I wedged the door with a chair and dragged the supply crate under the window. Did you find the compass I mentioned, ' +
      'or is it still buried somewhere under your charts?',
  },
  {
    name: 'Mira Voss',
    is_user: false,
    is_system: false,
    send_date: '2026-01-01T20:01:00.000Z',
    mes:
      'Mira slides a folded chart aside and sets the brass compass on the table between them. The needle trembles, ' +
      'then swings away from north toward the black water beyond the reef. She taps the glass once and frowns at the reading, ' +
      'as if the instrument has just told her something she would rather not write down.',
  },
  {
    name: USER_NAME,
    is_user: true,
    is_system: false,
    send_date: '2026-01-01T20:02:00.000Z',
    mes:
      'Then we follow it anyway. If the needle is wrong, at least it is wrong in a straight line. ' +
      'Tell me what waits at the end of that line before I decide whether to trust it.',
  },
]

export const createSyntheticCard = (): CharacterCardIR => ({
  spec: 'chara_card_v2',
  specVersion: '2.0',
  data: {
    name: 'Mira Voss',
    description: CARD_DESCRIPTION,
    personality: CARD_PERSONALITY,
    scenario: CARD_SCENARIO,
    firstMes: CARD_FIRST_MES,
    mesExample: CARD_MES_EXAMPLE,
    creatorNotes: '',
    systemPrompt: CARD_SYSTEM_PROMPT,
    postHistoryInstructions: CARD_POST_HISTORY_INSTRUCTIONS,
    alternateGreetings: [],
    tags: ['synthetic', 'storm'],
    creator: 'parity-fixture',
    characterVersion: '1.0',
    extensions: {},
    characterBook: characterBook(),
  },
  raw: {},
})

export const createSyntheticPreset = (): PresetIR => ({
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
    { name: 'Scenario', identifier: 'scenario', marker: true, system_prompt: true },
    { name: 'Dialogue Examples', identifier: 'dialogueExamples', marker: true, system_prompt: true },
    { name: 'Chat History', identifier: 'chatHistory', marker: true, system_prompt: true },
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
        { identifier: 'scenario', enabled: true },
        { identifier: 'dialogueExamples', enabled: true },
        { identifier: 'chatHistory', enabled: true },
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

export const createSyntheticChat = (): ChatMessage[] => CHAT_MESSAGES.map((message) => ({ ...message }))

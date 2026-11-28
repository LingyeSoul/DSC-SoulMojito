/**
 * Synthetic assets for the workspace end-to-end flow.
 *
 * All text is authored for this test; no third-party character or lore content.
 */

export const CHARACTER_FILE_NAME = 'test-hero.json'
export const WORLD_FILE_NAME = 'test-world.json'
export const CHARACTER_NAME = 'Test Hero'
export const WORLD_NAME = 'test-world'
export const PRESET_NAME = 'Default'

export const CHARACTER_GREETING = 'Hello there.'
export const WORLD_TRIGGER = 'dragon'
export const WORLD_CONTENT = 'Dragons exist in this room.'
export const ASSISTANT_REPLY = 'OpenAI 兼容链路 验证通过'

export const characterCard = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: CHARACTER_NAME,
    description: 'A synthetic test hero.',
    personality: 'Calm.',
    scenario: 'A test room.',
    first_mes: CHARACTER_GREETING,
    mes_example: '<START>',
    creator: 'fixture',
    tags: ['synthetic'],
    alternate_greetings: [],
  },
} as const

export const worldInfo = {
  entries: {
    0: {
      uid: 0,
      key: [WORLD_TRIGGER],
      keysecondary: [],
      comment: '',
      content: WORLD_CONTENT,
      constant: false,
      vectorized: false,
      selective: true,
      selectiveLogic: 0,
      addMemo: false,
      order: 100,
      position: 1,
      disable: false,
      ignoreBudget: false,
      excludeRecursion: false,
      preventRecursion: false,
      delayUntilRecursion: 0,
      probability: 100,
      useProbability: false,
      depth: 4,
      outletName: '',
      group: '',
      groupOverride: false,
      groupWeight: 100,
      scanDepth: null,
      caseSensitive: null,
      matchWholeWords: null,
      useGroupScoring: null,
      automationId: '',
      role: 0,
      sticky: null,
      cooldown: null,
      delay: null,
      triggers: [],
    },
  },
} as const

export const characterFilePayload = (): { name: string; mimeType: string; buffer: Buffer } => ({
  name: CHARACTER_FILE_NAME,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(characterCard)),
})

export const worldFilePayload = (): { name: string; mimeType: string; buffer: Buffer } => ({
  name: WORLD_FILE_NAME,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(worldInfo)),
})

import { describe, expect, it } from 'vitest'
import { normalizeEntry, serializePreset, serializeWorldInfoFile } from '@dsh-soulmojito/format'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import {
  appendMessage,
  createChat,
  ensureTavernDirs,
  importCharacter,
  importPreset,
  importWorld,
  listCharacters,
  listChats,
  listPresets,
  listWorlds,
  readChat,
  readCharacter,
  readWorld,
} from '../src/tavern/store.js'
import type { TavernContext } from '../src/tavern/store.js'
import { createDefaultPreset, DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { buildChatRequest } from '../src/tavern/prompt.js'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Test Hero',
    description: 'A synthetic test hero.',
    personality: 'Calm and precise.',
    scenario: 'A test room.',
    first_mes: 'Hello there.',
    mes_example: '<START>',
    creator: 'fixture',
    tags: ['synthetic'],
    alternate_greetings: ['Hello again.'],
    system_prompt: '',
    post_history_instructions: '',
  },
}

const WORLD = serializeWorldInfoFile({
  name: 'TestWorld',
  entries: [
    normalizeEntry({
      uid: 0,
      key: ['dragon'],
      keysecondary: [],
      content: 'Dragons exist in this room.',
      position: 1,
      order: 100,
      disable: false,
      constant: false,
    }),
  ],
})

const createContext = async (): Promise<TavernContext> => {
  const fs = createMemoryFs()
  await fs.mkdir('dsc')
  const writer = createAtomicWriter({
    fs,
    lockManager: createMemoryLockManager(),
    tabId: 'tavern-test',
  })
  const context: TavernContext = { fs, writer, root: 'dsc' }
  await ensureTavernDirs(context)
  return context
}

describe('browser tavern store', () => {
  it('imports assets, persists a chat, and assembles ST prompt context', async () => {
    const ctx = await createContext()
    const character = await importCharacter(ctx, CARD)
    expect(character.name).toBe('Test Hero')
    expect((await listCharacters(ctx)).map((item) => item.name)).toEqual(['Test Hero'])

    await importPreset(ctx, DEFAULT_PRESET_NAME, serializePreset(createDefaultPreset()))
    await importWorld(ctx, 'TestWorld', WORLD)
    expect((await listPresets(ctx)).map((item) => item.name)).toEqual([DEFAULT_PRESET_NAME])
    expect((await listWorlds(ctx)).map((item) => item.name)).toEqual(['TestWorld'])

    const log = await createChat(ctx, {
      character: 'Test Hero',
      chatId: 'test-chat.jsonl',
      userName: 'Tester',
      preset: DEFAULT_PRESET_NAME,
      worlds: ['TestWorld'],
      greetingIndex: 0,
    })
    expect(log.messages).toHaveLength(1)
    expect(log.messages[0]?.mes).toBe('Hello there.')

    await appendMessage(ctx, {
      character: 'Test Hero',
      chatId: 'test-chat.jsonl',
      text: 'tell me about dragon',
      isUser: true,
      isSystem: false,
      userName: 'Tester',
      characterName: 'Test Hero',
    })
    const chat = await readChat(ctx, 'Test Hero', 'test-chat.jsonl')
    expect(chat.messages).toHaveLength(2)
    expect((await listChats(ctx, 'Test Hero'))[0]?.messageCount).toBe(2)

    const card = (await readCharacter(ctx, 'Test Hero')).card
    const world = await readWorld(ctx, 'TestWorld')
    const preset = createDefaultPreset()
    const request = buildChatRequest({
      card,
      preset,
      worlds: [world],
      messages: chat.messages,
      userName: 'Tester',
      personaDescription: 'A tester persona.',
      contextSize: 8192,
      maxResponseTokens: 512,
      localVariables: {},
      globalVariables: {},
    })

    const text = request.messages.map((message) => message.content).join('\n')
    expect(text).toContain('A synthetic test hero.')
    expect(text).toContain('Dragons exist in this room.')
    expect(text).toContain('tell me about dragon')
    expect(request.messages[0]?.role).toBe('system')
    expect(request.stats.historyKept).toBeGreaterThan(0)

    const logitRequest = buildChatRequest({
      card,
      preset: { ...preset, sampler: { ...preset.sampler, logit_bias: { '50256': -100 } } },
      worlds: [world],
      messages: chat.messages,
      userName: 'Tester',
      personaDescription: 'A tester persona.',
      contextSize: 8192,
      maxResponseTokens: 512,
      localVariables: {},
      globalVariables: {},
    })
    expect(logitRequest.warnings.some((warning) => warning.includes('logit_bias'))).toBe(true)
  })
})
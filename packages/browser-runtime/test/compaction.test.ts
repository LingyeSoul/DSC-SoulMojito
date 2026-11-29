import { describe, expect, it } from 'vitest'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { appendMessage, createChat, ensureTavernDirs, importCharacter, importPreset, readChat } from '../src/tavern/store.js'
import type { TavernContext } from '../src/tavern/store.js'
import { createDefaultPreset, DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { compactChat } from '../src/tavern/compaction.js'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Compact Hero',
    description: 'A synthetic hero for compaction.',
    personality: 'Calm.',
    scenario: 'A room.',
    first_mes: 'Greeting.',
    mes_example: '<START>',
    creator: 'fixture',
    tags: [],
    alternate_greetings: [],
  },
}

const createContext = async (): Promise<TavernContext> => {
  const fs = createMemoryFs()
  await fs.mkdir('dsc')
  const writer = createAtomicWriter({ fs, lockManager: createMemoryLockManager(), tabId: 'compact-test' })
  const context: TavernContext = { fs, writer, root: 'dsc' }
  await ensureTavernDirs(context)
  return context
}

describe('compaction', () => {
  it('writes a summary and keeps the recent window', async () => {
    const ctx = await createContext()
    await importCharacter(ctx, CARD)
    await importPreset(ctx, DEFAULT_PRESET_NAME, {
      prompts: createDefaultPreset().prompts,
      prompt_order: createDefaultPreset().promptOrder,
      ...createDefaultPreset().sampler,
    })
    await createChat(ctx, {
      character: 'Compact Hero',
      chatId: 'compact.jsonl',
      userName: 'Tester',
      preset: DEFAULT_PRESET_NAME,
      worlds: [],
      greetingIndex: 0,
    })
    await appendMessage(ctx, {
      character: 'Compact Hero',
      chatId: 'compact.jsonl',
      text: 'first user turn',
      isUser: true,
      isSystem: false,
      userName: 'Tester',
      characterName: 'Compact Hero',
    })
    await appendMessage(ctx, {
      character: 'Compact Hero',
      chatId: 'compact.jsonl',
      text: 'first assistant turn',
      isUser: false,
      isSystem: false,
      userName: 'Tester',
      characterName: 'Compact Hero',
    })
    const result = await compactChat({
      ctx,
      character: 'Compact Hero',
      chatId: 'compact.jsonl',
      provider: { kind: 'faux', scenario: 'chat' },
      keepRecent: 2,
      maxTokens: 256,
    })
    expect(result.dropped).toBe(1)
    expect(result.summary).toBe('Hello from faux chat.')
    const log = await readChat(ctx, 'Compact Hero', 'compact.jsonl')
    expect(log.header.chat_metadata['summary']).toBe('Hello from faux chat.')
    expect(log.messages).toHaveLength(3)
  })
})

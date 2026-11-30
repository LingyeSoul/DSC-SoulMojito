import { describe, expect, it } from 'vitest'
import { serializePreset } from '@dsh-soulmojito/format'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import {
  appendMessage,
  createChat,
  ensureTavernDirs,
  importCharacter,
  importPreset,
  readChat,
} from '../src/tavern/store.js'
import type { TavernContext } from '../src/tavern/store.js'
import { createDefaultPreset, DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { toChatSummaryView } from '../src/tavern/views.js'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Test Hero',
    description: 'A synthetic test hero.',
    personality: 'Calm and precise.',
    scenario: 'A test room.',
    first_mes: 'Hello there.',
    mes_example: '',
    creator: 'fixture',
    tags: ['synthetic'],
    alternate_greetings: [],
    system_prompt: '',
    post_history_instructions: '',
  },
}

const createContext = async (): Promise<TavernContext> => {
  const fs = createMemoryFs()
  await fs.mkdir('dsc')
  const writer = createAtomicWriter({
    fs,
    lockManager: createMemoryLockManager(),
    tabId: 'tavern-summary-test',
  })
  const context: TavernContext = { fs, writer, root: 'dsc' }
  await ensureTavernDirs(context)
  return context
}

const startChat = async (ctx: TavernContext): Promise<void> => {
  await importCharacter(ctx, CARD)
  await importPreset(ctx, DEFAULT_PRESET_NAME, serializePreset(createDefaultPreset()))
  await createChat(ctx, {
    character: 'Test Hero',
    chatId: 'summary-chat.jsonl',
    userName: 'tester',
    preset: DEFAULT_PRESET_NAME,
    worlds: [],
    greetingIndex: 0,
  })
}

const reply = async (ctx: TavernContext, text: string): Promise<void> => {
  await appendMessage(ctx, {
    character: 'Test Hero',
    chatId: 'summary-chat.jsonl',
    text,
    isUser: false,
    isSystem: false,
    userName: 'tester',
    characterName: 'Test Hero',
  })
}

const excerptOf = async (ctx: TavernContext): Promise<string> => {
  const log = await readChat(ctx, 'Test Hero', 'summary-chat.jsonl')
  return toChatSummaryView('Test Hero', 'summary-chat.jsonl', log, []).excerpt
}

describe('chat summary excerpt', () => {
  it('excerpts plain display text: no MVU control JSON, markup, or script/doctype bodies', async () => {
    const ctx = await createContext()
    await startChat(ctx)
    await expect(excerptOf(ctx)).resolves.toBe('Hello there.')

    // An MVU reply stores its control block in mes; the excerpt must show the display text only.
    await reply(
      ctx,
      'The shadow moves.\n<UpdateVariable variable="hp"><JSONPatch>[{"op":"replace","path":"/hp","value":3}]</JSONPatch></UpdateVariable>'
    )
    await expect(excerptOf(ctx)).resolves.toBe('The shadow moves.')

    // A frontend document reply must not leak its doctype, script, style or tags into the excerpt.
    await reply(
      ctx,
      '<!doctype html>\n<html><head><style>.p { color: red; }</style><script>console.log(1)</script></head><body><p>Beauty probe</p></body></html>'
    )
    await expect(excerptOf(ctx)).resolves.toBe('Beauty probe')
  })

  it('cuts long replies at the excerpt length with an ellipsis', async () => {
    const ctx = await createContext()
    await startChat(ctx)
    await reply(ctx, `${'一'.repeat(200)}`)
    const excerpt = await excerptOf(ctx)
    expect(excerpt).toHaveLength(81)
    expect(excerpt.endsWith('…')).toBe(true)
  })
})

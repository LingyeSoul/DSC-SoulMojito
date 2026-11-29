import { describe, expect, it } from 'vitest'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { normalizeEntry, serializePreset, serializeWorldInfoFile } from '@dsh-soulmojito/format'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { createTavernTools } from '../src/tavern/tools.js'
import type { TavernContext } from '../src/tavern/store.js'
import {
  appendMessage,
  createChat,
  ensureTavernDirs,
  importCharacter,
  importPreset,
  importWorld,
  readChat,
} from '../src/tavern/store.js'
import { createDefaultPreset, DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Tool Hero',
    description: 'A synthetic tool hero.',
    personality: 'Careful.',
    scenario: 'A tool room.',
    first_mes: 'Tools ready.',
    mes_example: '<START>',
    creator: 'fixture',
    tags: ['synthetic'],
    alternate_greetings: [],
  },
}

const createContext = async (): Promise<TavernContext> => {
  const fs = createMemoryFs()
  await fs.mkdir('dsc')
  const writer = createAtomicWriter({
    fs,
    lockManager: createMemoryLockManager(),
    tabId: 'tools-test',
  })
  const context: TavernContext = { fs, writer, root: 'dsc' }
  await ensureTavernDirs(context)
  return context
}

const execute = async (
  tools: readonly AgentTool<object>[],
  name: string,
  args: Record<string, unknown>
): Promise<string> => {
  const tool = tools.find((candidate) => candidate.name === name)
  if (tool === undefined) {
    throw new Error(`missing tool ${name}`)
  }
  const result = await tool.execute('call-test', args, undefined, undefined)
  const first = result.content[0]
  return first !== undefined && first.type === 'text' ? first.text : ''
}

describe('roleplay tools', () => {
  it('reads character, lore, history, variables, and memories within one chat scope', async () => {
    const ctx = await createContext()
    await importCharacter(ctx, CARD)
    await importPreset(ctx, DEFAULT_PRESET_NAME, serializePreset(createDefaultPreset()))
    await importWorld(
      ctx,
      'ToolWorld',
      serializeWorldInfoFile({
        name: 'ToolWorld',
        entries: [
          normalizeEntry({
            uid: 0,
            key: ['dragon'],
            content: 'A dragon guards the tool room.',
            position: 1,
            order: 100,
            disable: false,
            constant: false,
          }),
        ],
      })
    )
    await createChat(ctx, {
      character: 'Tool Hero',
      chatId: 'tools-chat.jsonl',
      userName: 'Tester',
      preset: DEFAULT_PRESET_NAME,
      worlds: ['ToolWorld'],
      greetingIndex: 0,
    })
    await appendMessage(ctx, {
      character: 'Tool Hero',
      chatId: 'tools-chat.jsonl',
      text: 'I look for the dragon.',
      isUser: true,
      isSystem: false,
      userName: 'Tester',
      characterName: 'Tool Hero',
    })

    const tools = createTavernTools(ctx, 'Tool Hero', 'tools-chat.jsonl', 'Tool Hero')
    expect(JSON.parse(await execute(tools, 'tavern_character_get', {}))).toMatchObject({
      name: 'Tool Hero',
    })
    expect(JSON.parse(await execute(tools, 'tavern_lore_search', { query: 'dragon' }))).toHaveLength(1)
    expect(JSON.parse(await execute(tools, 'tavern_history_search', { query: 'dragon' }))).toHaveLength(1)

    await execute(tools, 'variable_set', { name: 'hp', value: 12 })
    expect(JSON.parse(await execute(tools, 'variable_get', { name: 'hp' }))).toEqual({
      name: 'hp',
      value: 12,
    })
    expect(JSON.parse(await execute(tools, 'variable_list', {}))).toEqual({ hp: 12 })

    const written = JSON.parse(await execute(tools, 'memory_write', { text: 'The dragon is friendly.' })) as {
      id: string
    }
    expect(written.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(JSON.parse(await execute(tools, 'memory_search', { query: 'friendly' }))).toHaveLength(1)

    const chat = await readChat(ctx, 'Tool Hero', 'tools-chat.jsonl')
    expect(chat.header.chat_metadata['variables']).toMatchObject({ hp: 12 })
    expect(Array.isArray(chat.header.chat_metadata['memories'])).toBe(true)
  })
})
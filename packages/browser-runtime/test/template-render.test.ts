import { describe, expect, it } from 'vitest'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { renderChatTemplate } from '../src/template/render.js'
import type { TavernContext } from '../src/tavern/store.js'
import { createChat, ensureTavernDirs, importCharacter, readChat } from '../src/tavern/store.js'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Template Hero',
    description: 'Template test.',
    personality: '',
    scenario: '',
    first_mes: 'Hello template.',
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    alternate_greetings: [],
    tags: [],
    creator: '',
    character_version: '',
    extensions: {},
  },
}

const createContext = async (): Promise<TavernContext> => {
  const fs = createMemoryFs()
  const context: TavernContext = {
    fs,
    writer: createAtomicWriter({ fs, lockManager: createMemoryLockManager(), tabId: 'template-test' }),
    root: 'dsc',
  }
  await ensureTavernDirs(context)
  return context
}

describe('chat template renderer', () => {
  it('renders card context and persists setvar into chat metadata', async () => {
    const ctx = await createContext()
    await importCharacter(ctx, new TextEncoder().encode(JSON.stringify(CARD)))
    await createChat(ctx, {
      character: 'Template Hero',
      chatId: 'template-chat',
      userName: 'User',
      preset: 'Default',
      worlds: [],
      greetingIndex: 0,
    })

    const result = await renderChatTemplate(ctx, {
      code: '<%= char %>|<%= await setvar("mood", "calm") %>|<%= await getvar("mood") %>',
      context: {},
      character: 'Template Hero',
      chatId: 'template-chat',
    })
    expect(result.text).toBe('Template Hero|calm|calm')

    const log = await readChat(ctx, 'Template Hero', 'template-chat')
    expect(log.header.chat_metadata['variables']).toEqual({ mood: 'calm' })
  })
})
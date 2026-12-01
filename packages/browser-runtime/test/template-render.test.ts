import { afterEach, describe, expect, it } from 'vitest'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import {
  applyChatTemplateWrites,
  prepareChatTemplate,
  renderChatTemplate,
} from '../src/template/render.js'
import { setTemplateSandboxTransport } from '../src/template/runtime.js'
import type { TavernContext } from '../src/tavern/store.js'
import { createChat, ensureTavernDirs, importCharacter, readChat } from '../src/tavern/store.js'

afterEach(() => {
  setTemplateSandboxTransport(null)
})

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

  it('prepares the iframe payload and applies its writes', async () => {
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

    const payload = await prepareChatTemplate(ctx, {
      code: '<%= char %>',
      context: {},
      character: 'Template Hero',
      chatId: 'template-chat',
    })
    expect(payload.body).toContain('__append')
    expect(payload.values).toMatchObject({ char: 'Template Hero' })
    expect(payload.characterName).toBe('Template Hero')
    expect(Object.keys(payload)).not.toContain('apiKey')

    const applied = await applyChatTemplateWrites(ctx, 'Template Hero', 'template-chat', [
      { scope: 'chat', name: 'mood', value: 'calm' },
      { scope: 'global', name: 'visited', value: true },
    ])
    expect(applied).toBe(2)
    const log = await readChat(ctx, 'Template Hero', 'template-chat')
    expect(log.header.chat_metadata['variables']).toEqual({ mood: 'calm' })
    const globals = await ctx.fs.readFile(`${ctx.root}/global-vars.json`)
    expect(JSON.parse(new TextDecoder().decode(globals))).toEqual({ visited: true })
  })

  it('persists sandbox writes without running the template inside the worker', async () => {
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
    let executedCode = ''
    setTemplateSandboxTransport(async (payload) => {
      executedCode = payload.body
      return {
        text: 'from sandbox',
        writes: [
          { scope: 'chat', name: 'mood', value: 'calm' },
          { scope: 'global', name: 'visited', value: true },
        ],
      }
    })

    const result = await renderChatTemplate(ctx, {
      code: '<%= char %>',
      context: {},
      character: 'Template Hero',
      chatId: 'template-chat',
    })
    expect(result.text).toBe('from sandbox')
    expect(executedCode).toContain('__append')
    const log = await readChat(ctx, 'Template Hero', 'template-chat')
    expect(log.header.chat_metadata['variables']).toEqual({ mood: 'calm' })
    const globals = await ctx.fs.readFile(`${ctx.root}/global-vars.json`)
    expect(JSON.parse(new TextDecoder().decode(globals))).toEqual({ visited: true })
  })
})
import { describe, expect, it } from 'vitest'
import type {
  ChatView,
  TavernChatEvent,
  TavernMethod,
  TavernParams,
  WorkerToMain,
} from '@dsc/contracts'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { handleTavernRpc } from '../src/tavern/rpc.js'
import type { TavernContext } from '../src/tavern/store.js'
import { ensureTavernDirs } from '../src/tavern/store.js'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Rpc Hero',
    description: 'A synthetic RPC hero.',
    personality: 'Direct.',
    scenario: 'A test room.',
    first_mes: 'Hello from the card.',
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
    tabId: 'rpc-test',
  })
  const context: TavernContext = { fs, writer, root: 'dsc' }
  await ensureTavernDirs(context)
  return context
}

describe('tavern RPC', () => {
  it('bootstraps, creates a chat, and streams/persists a faux reply', async () => {
    const context = await createContext()
    const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
    const events: WorkerToMain[] = []
    const finished = Promise.withResolvers<TavernChatEvent>()
    let requestId = 0

    const post = (message: WorkerToMain): void => {
      if (message.type === 'tavern.rpc.result') {
        const waiter = pending.get(message.id)
        if (waiter === undefined) {
          return
        }
        pending.delete(message.id)
        if (message.ok) {
          waiter.resolve(message.value)
        } else {
          waiter.reject(new Error(message.error))
        }
        return
      }
      events.push(message)
      if (
        message.type === 'tavern.chat.finished' ||
        message.type === 'tavern.chat.failed' ||
        message.type === 'tavern.chat.aborted'
      ) {
        finished.resolve(message)
      }
    }

    const rpc = async <M extends TavernMethod>(
      method: M,
      params: TavernParams<M>
    ): Promise<unknown> => {
      const id = `rpc-${requestId++}`
      const waiter = Promise.withResolvers<unknown>()
      pending.set(id, { resolve: waiter.resolve, reject: waiter.reject })
      await handleTavernRpc(
        { type: 'tavern.rpc', protocol: 1, id, method, params },
        { getContext: async () => context, post, logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }
      )
      return waiter.promise
    }

    const bootstrap = (await rpc('bootstrap', null)) as { presets: { name: string }[] }
    expect(bootstrap.presets.map((preset) => preset.name)).toContain(DEFAULT_PRESET_NAME)

    const imported = (await rpc('character.import', {
      bytes: new TextEncoder().encode(JSON.stringify(CARD)),
    })) as { name: string }
    expect(imported.name).toBe('Rpc Hero')

    const scripts = (await rpc('character.scripts', { name: 'Rpc Hero' })) as {
      scripts: readonly unknown[]
    }
    expect(scripts.scripts).toEqual([])

    const created = (await rpc('chat.create', {
      character: 'Rpc Hero',
      chatId: 'rpc-chat.jsonl',
      greetingIndex: 0,
      preset: DEFAULT_PRESET_NAME,
      world: '',
    })) as ChatView
    expect(created.messages[0]?.text).toBe('Hello from the card.')

    await rpc('chat.send', {
      runId: 'run-1',
      character: 'Rpc Hero',
      chatId: 'rpc-chat.jsonl',
      text: 'hello rpc',
      provider: { kind: 'faux', scenario: 'chat' },
      maxContextTokens: 8192,
      maxResponseTokens: 256,
    })

    const result = await finished.promise
    expect(result.type).toBe('tavern.chat.finished')
    if (result.type !== 'tavern.chat.finished') {
      throw new Error('expected finished chat event')
    }
    expect(result.text).toBe('Hello from faux chat.')
    expect(result.chat.messages.at(-1)?.text).toBe('Hello from faux chat.')

    const reread = (await rpc('chat.read', {
      character: 'Rpc Hero',
      chatId: 'rpc-chat.jsonl',
    })) as ChatView
    expect(reread.messages.map((message) => message.text)).toEqual([
      'Hello from the card.',
      'hello rpc',
      'Hello from faux chat.',
    ])

    const echo = (await rpc('script.slash', {
      command: '/echo hi',
      character: 'Rpc Hero',
      chatId: 'rpc-chat.jsonl',
    })) as { output: string }
    expect(echo.output).toBe('hi')

    await rpc('script.slash', {
      command: '/setvar mood=calm',
      character: 'Rpc Hero',
      chatId: 'rpc-chat.jsonl',
    })
    const mood = (await rpc('script.slash', {
      command: '/getvar mood',
      character: 'Rpc Hero',
      chatId: 'rpc-chat.jsonl',
    })) as { output: string }
    expect(mood.output).toBe('"calm"')

    const template = (await rpc('template.render', {
      code: '<%= await getvar("mood") %>',
      context: {},
      character: 'Rpc Hero',
      chatId: 'rpc-chat.jsonl',
    })) as { text: string }
    expect(template.text).toBe('calm')

    const scripted = (await rpc('script.generate', {
      generationId: 'script-1',
      provider: { kind: 'faux', scenario: 'chat' },
      config: { prompt: 'scripted prompt' },
      character: 'Rpc Hero',
      chatId: 'rpc-chat.jsonl',
    })) as { text: string }
    expect(scripted.text).toBe('Hello from faux chat.')
  })
})
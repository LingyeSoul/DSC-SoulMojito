import { describe, expect, it } from 'vitest'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { createBrowserPluginContext } from '../src/tavern/host-context.js'
import type { HostLogger } from '../src/tavern/host-context.js'
import type { TavernContext } from '../src/tavern/store.js'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { createChat, ensureTavernDirs, importCharacter } from '../src/tavern/store.js'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Host Hero',
    description: 'A host context test character.',
    personality: '',
    scenario: '',
    first_mes: 'Hello.',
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

interface CapturedLog {
  readonly level: 'info' | 'warn' | 'error'
  readonly event: string
  readonly fields: Readonly<Record<string, unknown>>
}

const createCaptureLogger = (entries: CapturedLog[]): HostLogger => ({
  info: (event, fields) => entries.push({ level: 'info', event, fields }),
  warn: (event, fields) => entries.push({ level: 'warn', event, fields }),
  error: (event, fields) => entries.push({ level: 'error', event, fields }),
})

const createContext = async (): Promise<TavernContext> => {
  const fs = createMemoryFs()
  const context: TavernContext = {
    fs,
    writer: createAtomicWriter({ fs, lockManager: createMemoryLockManager(), tabId: 'host-test' }),
    root: 'dsc',
  }
  await ensureTavernDirs(context)
  return context
}

describe('browser plugin context', () => {
  it('exposes sessions, tools, logging, and a non-empty tool set', async () => {
    const context = await createContext()
    const entries: CapturedLog[] = []
    const host = createBrowserPluginContext(context, createCaptureLogger(entries))

    host.logger.info('host.test', { ok: true })
    expect(entries).toEqual([{ level: 'info', event: 'host.test', fields: { ok: true } }])

    await importCharacter(context, new TextEncoder().encode(JSON.stringify(CARD)))
    const chatId = 'host-chat'
    await createChat(context, {
      character: 'Host Hero',
      chatId,
      userName: 'User',
      preset: DEFAULT_PRESET_NAME,
      worlds: [],
      greetingIndex: 0,
    })

    const log = await host.sessions.read('Host Hero', chatId)
    expect(log.messages).toHaveLength(1)

    const updated = await host.sessions.append({
      character: 'Host Hero',
      chatId,
      text: 'Appended by host',
      isUser: true,
      isSystem: false,
      userName: 'User',
      characterName: 'Host Hero',
    })
    expect(updated.messages.at(-1)?.mes).toBe('Appended by host')

    const tools = host.tools('Host Hero', chatId) as readonly AgentTool<object>[]
    expect(tools.length).toBeGreaterThan(0)
    expect(tools.map((tool) => tool.name)).toContain('tavern_character_get')
  })
})
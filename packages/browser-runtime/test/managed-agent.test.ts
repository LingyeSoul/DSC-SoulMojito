import { describe, expect, it } from 'vitest'
import type { ChatView } from '@dsc/contracts'
import { createProviderRuntime } from '../src/agent/providers.js'
import { createToolBudget, managedSeedOf } from '../src/tavern/managed-agent.js'
import type { PrepareNextTurnContext } from '@earendil-works/pi-agent-core'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { readChat } from '../src/tavern/store.js'
import { CARD, createHarness, generationParams, type Harness } from './tavern-harness.js'

/** A harness past `bootstrap` (which seeds the default preset), with one chat open on the first greeting. */
const withChat = async (): Promise<{ harness: Harness; chatId: string }> => {
  const harness = await createHarness()
  await harness.rpc('bootstrap', null)
  await harness.rpc('character.import', { bytes: new TextEncoder().encode(JSON.stringify(CARD)) })
  const created = await harness.rpc('chat.create', {
    character: CARD.data.name,
    greetingIndex: 0,
    preset: DEFAULT_PRESET_NAME,
    worlds: [],
  })
  return { harness, chatId: created.chatId }
}

const send = async (harness: Harness, chatId: string, runId: string, text: string): Promise<ChatView> => {
  await harness.rpc('chat.send', { ...generationParams(chatId, runId), text })
  const terminal = await harness.nextTerminal()
  if (terminal.type !== 'tavern.chat.finished') {
    throw new Error(`chat.send ended with ${terminal.type}: ${JSON.stringify(terminal)}`)
  }
  return terminal.chat
}

describe('managed agent mode', () => {
  it('folds only the leading system run and keeps depth-injected system messages', () => {
    const model = createProviderRuntime({ kind: 'faux', scenario: 'chat' }).model
    const seed = managedSeedOf(
      {
        system: 'leading prompt',
        messages: [
          { role: 'system', content: 'leading prompt' },
          { role: 'user', content: 'first question' },
          { role: 'system', content: 'world info at depth' },
          { role: 'assistant', content: 'first answer' },
          { role: 'user', content: 'second question' },
        ],
      },
      model
    )

    expect(seed.systemPrompt).toBe('leading prompt')
    expect(seed.prompt).toBe('second question')
    expect(seed.messages.map((message) => message.role)).toEqual(['user', 'system', 'assistant'])
    expect(seed.messages[1]).toMatchObject({ role: 'system', content: 'world info at depth' })
  })

  it('stores the per-chat flag and generates a reply through the managed agent', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness
    const created = await rpc('chat.read', { character: CARD.data.name, chatId })
    expect(created.agentMode).toBe(false)

    const enabled = await rpc('chat.agentMode', { character: CARD.data.name, chatId, enabled: true })
    expect(enabled.agentMode).toBe(true)
    expect((await rpc('chat.read', { character: CARD.data.name, chatId })).agentMode).toBe(true)

    const stored = await readChat(harness.context, CARD.data.name, chatId)
    expect(stored.header.chat_metadata['agent_mode']).toBe(true)

    const finished = await send(harness, chatId, 'run-managed', 'hello from managed mode')
    expect(finished.agentMode).toBe(true)
    expect(finished.messages.at(-1)?.text).toBe('Hello from faux chat.')
    expect(finished.messages.at(-1)?.isUser).toBe(false)

    const reread = await rpc('chat.read', { character: CARD.data.name, chatId })
    expect(reread.agentMode).toBe(true)
    expect(reread.messages.map((message) => message.text)).toEqual([
      'First opening.',
      'hello from managed mode',
      'Hello from faux chat.',
    ])
  })

  it('opens new chats in the managed mode when the settings default asks for it', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    const settings = await harness.rpc('settings.update', { patch: { defaultAgentMode: true } })
    expect(settings.defaultAgentMode).toBe(true)
    await harness.rpc('character.import', { bytes: new TextEncoder().encode(JSON.stringify(CARD)) })
    const created = await harness.rpc('chat.create', {
      character: CARD.data.name,
      greetingIndex: 0,
      preset: DEFAULT_PRESET_NAME,
      worlds: [],
    })
    expect(created.agentMode).toBe(true)
    expect((await readChat(harness.context, CARD.data.name, created.chatId)).header.chat_metadata['agent_mode']).toBe(true)
  })

  it('keeps the plain ST path working after the mode is switched off', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness

    await rpc('chat.agentMode', { character: CARD.data.name, chatId, enabled: true })
    await send(harness, chatId, 'run-managed', 'first in managed mode')

    const disabled = await rpc('chat.agentMode', { character: CARD.data.name, chatId, enabled: false })
    expect(disabled.agentMode).toBe(false)
    expect((await readChat(harness.context, CARD.data.name, chatId)).header.chat_metadata['agent_mode']).toBe(false)

    const finished = await send(harness, chatId, 'run-st', 'now back on ST')
    expect(finished.agentMode).toBe(false)
    expect(finished.messages.at(-1)?.text).toBe('Hello from faux chat.')
    expect(finished.messages.at(-1)?.model).toBe('faux-rp')
  })

  it('persists the managed parameter block and applies defaults for absent fields', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    const initial = await harness.rpc('settings.read', null)
    expect(initial.agentMode.maxToolCalls).toBe(16)
    expect(initial.agentMode.toolExecution).toBe('sequential')
    expect(initial.agentMode.tools).toContain('data_bank_search')

    const updated = await harness.rpc('settings.update', {
      patch: {
        agentMode: {
          maxToolCalls: 4,
          toolExecution: 'parallel',
          tools: ['variable_get', 'memory_write'],
        },
      },
    })
    expect(updated.agentMode).toEqual({
      maxToolCalls: 4,
      toolExecution: 'parallel',
      tools: ['variable_get', 'memory_write'],
    })
    expect((await harness.rpc('settings.read', null)).agentMode.maxToolCalls).toBe(4)
  })

  it('blocks calls past the budget and then removes the tools for the answer turn', async () => {
    const budget = createToolBudget(2)
    const messages = [{ role: 'user' as const, content: 'hello', timestamp: 0 }]
    const turn = { context: { messages } } as unknown as PrepareNextTurnContext
    expect(budget.prepareNextTurnWithContext(turn)).toBeUndefined()
    expect(await budget.beforeToolCall()).toBeUndefined()
    expect(await budget.beforeToolCall()).toBeUndefined()
    const blocked = await budget.beforeToolCall()
    expect(blocked).toMatchObject({ block: true })
    const update = budget.prepareNextTurnWithContext(turn)
    expect(update?.context?.tools).toEqual([])
    expect(update?.messages?.[0]).toMatchObject({ role: 'system' })
  })
})
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '@dsh-soulmojito/format'
import type { ChatView } from '@dsc/contracts'
import { createProviderRuntime } from '../src/agent/providers.js'
import { createToolBudget, managedSeedOf, managedSystemPromptOf, TOOL_USE_DIRECTIVE } from '../src/tavern/managed-agent.js'
import { historyWindowOf } from '../src/tavern/request/stored.js'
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

/** A stored chat message for the window and seed tests. */
const chatMessage = (role: 'user' | 'assistant' | 'system', text: string): ChatMessage => ({
  name: role,
  is_user: role === 'user',
  is_system: role === 'system',
  send_date: '2026-01-01T00:00:00.000Z',
  mes: text,
})

describe('managed agent mode', () => {
  it('appends the tool policy only when tools are offered', () => {
    expect(managedSystemPromptOf('roleplay prompt', 0)).toBe('roleplay prompt')
    expect(managedSystemPromptOf('', 3)).toBe(TOOL_USE_DIRECTIVE)
    expect(managedSystemPromptOf('roleplay prompt', 3)).toBe(`roleplay prompt\n\n${TOOL_USE_DIRECTIVE}`)
  })

  it('windows history by visible assistant replies and keeps the round opener', () => {
    const history = [
      chatMessage('assistant', 'greeting'),
      chatMessage('user', 'one'),
      chatMessage('assistant', 'reply one'),
      chatMessage('user', 'two'),
      chatMessage('assistant', 'reply two'),
      chatMessage('user', 'three'),
    ]
    expect(historyWindowOf(history, 1).map((message) => message.mes)).toEqual(['two', 'reply two', 'three'])
    expect(historyWindowOf(history, 2).map((message) => message.mes)).toEqual([
      'one',
      'reply one',
      'two',
      'reply two',
      'three',
    ])
    expect(historyWindowOf(history, 0)).toHaveLength(history.length)
    expect(historyWindowOf(history, 9)).toHaveLength(history.length)
  })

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

    await harness.rpc('chat.send', {
      ...generationParams(created.chatId, 'run-default-managed'),
      provider: { kind: 'faux', scenario: 'tools' },
      text: 'use your tools',
    })
    const terminal = await harness.nextTerminal()
    if (terminal.type !== 'tavern.chat.finished') {
      throw new Error(`chat.send ended with ${terminal.type}: ${JSON.stringify(terminal)}`)
    }
    expect(terminal.chat.messages.at(-1)?.tools.length).toBeGreaterThan(0)
    expect(terminal.chat.messages.at(-1)?.trace.length).toBeGreaterThan(0)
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
    expect(initial.agentMode.historyRounds).toBe(0)
    expect(initial.agentMode.toolExecution).toBe('sequential')
    expect(initial.agentMode.tools).toContain('data_bank_search')

    const updated = await harness.rpc('settings.update', {
      patch: {
        agentMode: {
          maxToolCalls: 4,
          historyRounds: 12,
          toolExecution: 'parallel',
          tools: ['variable_get', 'memory_write'],
        },
      },
    })
    expect(updated.agentMode).toEqual({
      maxToolCalls: 4,
      historyRounds: 12,
      toolExecution: 'parallel',
      tools: ['variable_get', 'memory_write'],
    })
    expect((await harness.rpc('settings.read', null)).agentMode.historyRounds).toBe(12)
  })

  it('loads only the configured number of recent rounds into the managed request', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness
    const settings = await rpc('settings.read', null)
    await rpc('settings.update', {
      patch: { agentMode: { ...settings.agentMode, historyRounds: 1 } },
    })
    await rpc('chat.agentMode', { character: CARD.data.name, chatId, enabled: true })

    await send(harness, chatId, 'run-rounds-1', 'first managed turn')
    await send(harness, chatId, 'run-rounds-2', 'second managed turn')

    const views = await rpc('promptView.list', { character: CARD.data.name, chatId })
    const latest = views[0]
    if (latest === undefined) {
      throw new Error('no prompt view was recorded for the managed request')
    }
    const record = await rpc('promptView.read', { seq: latest.seq })
    const contents = record.messages.map((message) => message.content)
    expect(contents).not.toContain('First opening.')
    expect(contents).toContain('first managed turn')
    expect(contents).toContain('second managed turn')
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
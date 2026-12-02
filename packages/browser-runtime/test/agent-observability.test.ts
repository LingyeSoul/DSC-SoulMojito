/**
 * Managed-run observability and chat context: tool steps reach the live event
 * stream and the stored reply, variables and memories round-trip through their
 * RPCs, and memories reach the prompt as reference data only.
 */

import { describe, expect, it } from 'vitest'
import type { ChatView, TavernChatTool } from '@dsc/contracts'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { buildStoredRequest } from '../src/tavern/request/stored.js'
import { readChat } from '../src/tavern/store.js'
import { CARD, createHarness, generationParams, type Harness } from './tavern-harness.js'

const CHARACTER = CARD.data.name

/** A harness past `bootstrap`, with one chat open on the first greeting. */
const withChat = async (): Promise<{ harness: Harness; chatId: string }> => {
  const harness = await createHarness()
  await harness.rpc('bootstrap', null)
  await harness.rpc('character.import', { bytes: new TextEncoder().encode(JSON.stringify(CARD)) })
  const created = await harness.rpc('chat.create', {
    character: CHARACTER,
    greetingIndex: 0,
    preset: DEFAULT_PRESET_NAME,
    worlds: [],
  })
  return { harness, chatId: created.chatId }
}

const toolEvents = (harness: Harness): readonly TavernChatTool[] =>
  harness.events.filter((event): event is TavernChatTool => event.type === 'tavern.chat.tool')

const buildRequestOf = async (harness: Harness, chatId: string) =>
  buildStoredRequest({
    ctx: harness.context,
    character: CHARACTER,
    chatId,
    mode: 'send',
    messages: (await readChat(harness.context, CHARACTER, chatId)).messages,
    historyRounds: 0,
    maxContextTokens: 8192,
    maxResponseTokens: 256,
    feedback: null,
    model: 'faux-rp',
    consumeInjections: true,
  })

/** Runs one managed send with the tool-loop faux scenario and resolves with the finished chat. */
const sendWithTools = async (harness: Harness, chatId: string, runId: string): Promise<ChatView> => {
  await harness.rpc('chat.send', {
    ...generationParams(chatId, runId),
    provider: { kind: 'faux', scenario: 'tools' },
    text: 'use your tools',
  })
  const terminal = await harness.nextTerminal()
  if (terminal.type !== 'tavern.chat.finished') {
    throw new Error(`chat.send ended with ${terminal.type}: ${JSON.stringify(terminal)}`)
  }
  return terminal.chat
}

describe('managed tool observability', () => {
  it('streams tool steps and stores them on the assistant reply', async () => {
    const { harness, chatId } = await withChat()
    await harness.rpc('chat.agentMode', { character: CHARACTER, chatId, enabled: true })

    const finished = await sendWithTools(harness, chatId, 'run-tools')
    const reply = finished.messages.at(-1)
    expect(reply?.isUser).toBe(false)
    expect(reply?.text).toBe('faux tool loop complete')
    expect(reply?.trace.map((entry) => entry.kind)).toEqual(['reasoning', 'tool', 'tool', 'tool'])
    expect(reply?.trace.map((entry) => (entry.kind === 'tool' ? entry.step.toolName : ''))).toEqual([
      '',
      'store_write',
      'store_read',
      'store_hash',
    ])

    // The managed tool set has no store_write, so that call is recorded as a failed step.
    expect(reply?.tools.length).toBeGreaterThan(0)
    const storeWrite = reply?.tools.find((step) => step.toolName === 'store_write')
    expect(storeWrite).toBeDefined()
    expect(storeWrite?.isError).toBe(true)
    expect(storeWrite?.args).toContain('agent/faux.txt')
    expect(reply?.tools.every((step) => step.args === '' || step.args.startsWith('{'))).toBe(true)

    // The same steps were reported live, one start and one end per call.
    const live = toolEvents(harness)
    expect(live.filter((event) => event.phase === 'start').map((event) => event.toolName)).toEqual([
      'store_write',
      'store_read',
      'store_hash',
    ])
    expect(live.some((event) => event.phase === 'end' && event.toolName === 'store_write' && event.isError)).toBe(true)

    // And the stored swipe carries them, not only the projected view.
    const stored = await readChat(harness.context, CHARACTER, chatId)
    const storedMessage = stored.messages.at(-1)
    const storedSwipeExtra = storedMessage?.swipe_info?.[storedMessage.swipe_id ?? 0]?.['extra'] as
      | Record<string, unknown>
      | undefined
    expect(Array.isArray(storedSwipeExtra?.['tools'])).toBe(true)
    expect((storedSwipeExtra?.['tools'] as readonly unknown[]).length).toBe(3)
    expect(Array.isArray(storedSwipeExtra?.['trace'])).toBe(true)
    expect((storedSwipeExtra?.['trace'] as readonly unknown[]).length).toBe(4)
    // Nothing leaks onto the message, where every swipe would read it.
    expect(storedMessage?.extra?.['tools']).toBeUndefined()

    const reread = await harness.rpc('chat.read', { character: CHARACTER, chatId })
    expect(reread.messages.at(-1)?.tools.map((step) => step.toolName)).toEqual([
      'store_write',
      'store_read',
      'store_hash',
    ])
    expect(reread.messages.at(-1)?.trace.map((entry) => entry.kind)).toEqual(['reasoning', 'tool', 'tool', 'tool'])
  })

  it('keeps each swipe’s tool steps with that swipe', async () => {
    const { harness, chatId } = await withChat()
    await harness.rpc('chat.agentMode', { character: CHARACTER, chatId, enabled: true })
    const withTools = await sendWithTools(harness, chatId, 'run-tools')
    const messageIndex = withTools.messages.length - 1

    // A second version without tool calls becomes the selected swipe.
    await harness.rpc('chat.regenerate', {
      ...generationParams(chatId, 'run-second'),
      feedback: null,
    })
    const terminal = await harness.nextTerminal()
    if (terminal.type !== 'tavern.chat.finished') {
      throw new Error(`chat.regenerate ended with ${terminal.type}: ${JSON.stringify(terminal)}`)
    }
    const second = terminal.chat.messages[messageIndex]
    expect(second?.swipeId).toBe(1)
    expect(second?.tools).toEqual([])

    const stored = await readChat(harness.context, CHARACTER, chatId)
    const storedMessage = stored.messages[messageIndex]
    const firstSwipeExtra = storedMessage?.swipe_info?.[0]?.['extra'] as Record<string, unknown> | undefined
    const secondSwipeExtra = storedMessage?.swipe_info?.[1]?.['extra'] as Record<string, unknown> | undefined
    expect((firstSwipeExtra?.['tools'] as readonly unknown[] | undefined)?.length).toBe(3)
    expect(secondSwipeExtra?.['tools']).toBeUndefined()

    // Selecting the first version brings its calls back and drops the second's empty list.
    const back = await harness.rpc('chat.swipe', { character: CHARACTER, chatId, messageIndex, swipeIndex: 0 })
    expect(back.messages[messageIndex]?.tools.map((step) => step.toolName)).toEqual([
      'store_write',
      'store_read',
      'store_hash',
    ])
  })
})

describe('chat variables and memories', () => {
  it('round-trips variables and memories through their RPCs', async () => {
    const { harness, chatId } = await withChat()
    const variables = { hp: 12, alive: true, title: 'Aria' }
    const setVariables = await harness.rpc('chat.variables', { character: CHARACTER, chatId, variables })
    expect(setVariables.variables).toEqual(variables)
    expect((await harness.rpc('chat.read', { character: CHARACTER, chatId })).variables).toEqual(variables)

    const memories = [{ id: 'memory-1', text: 'The dragon is friendly.', createdAt: '2026-01-01T00:00:00.000Z' }]
    const setMemories = await harness.rpc('chat.memories', { character: CHARACTER, chatId, memories })
    expect(setMemories.memories).toEqual(memories)
    expect((await harness.rpc('chat.read', { character: CHARACTER, chatId })).memories).toEqual(memories)

    // Raw metadata is the store the tools read and write, in the same shape.
    const stored = await readChat(harness.context, CHARACTER, chatId)
    expect(stored.header.chat_metadata['variables']).toEqual(variables)
    expect(stored.header.chat_metadata['memories']).toEqual(memories)
  })

  it('refuses duplicate memory ids and leaves the stored list untouched', async () => {
    const { harness, chatId } = await withChat()
    const memories = [{ id: 'memory-1', text: 'First.', createdAt: '2026-01-01T00:00:00.000Z' }]
    await harness.rpc('chat.memories', { character: CHARACTER, chatId, memories })

    await expect(
      harness.rpc('chat.memories', {
        character: CHARACTER,
        chatId,
        memories: [
          ...memories,
          { id: 'memory-1', text: 'Second.', createdAt: '2026-01-02T00:00:00.000Z' },
        ],
      })
    ).rejects.toThrow(/duplicate memory id/)

    expect((await harness.rpc('chat.read', { character: CHARACTER, chatId })).memories).toEqual(memories)
  })
})

describe('memory prompt injection', () => {
  it('sends memories as a system block and never as a stored message', async () => {
    const { harness, chatId } = await withChat()
    await harness.rpc('chat.variables', {
      character: CHARACTER,
      chatId,
      variables: { hp: 12 },
    })
    await harness.rpc('chat.memories', {
      character: CHARACTER,
      chatId,
      memories: [
        { id: 'memory-1', text: 'The dragon is friendly.', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'memory-2', text: 'The innkeeper owes a favour.', createdAt: '2026-01-02T00:00:00.000Z' },
      ],
    })

    const request = await buildRequestOf(harness, chatId)
    expect(request.system).toContain('[Chat memories]')
    expect(request.system).toContain('- The dragon is friendly.')
    expect(request.system).toContain('- The innkeeper owes a favour.')
    expect(request.system).toContain('Reference data')

    const stored = await readChat(harness.context, CHARACTER, chatId)
    for (const message of stored.messages) {
      expect(message.mes).not.toContain('[Chat memories]')
      expect(message.mes).not.toContain('The dragon is friendly.')
      expect(message.mes).not.toContain('hp')
    }
  })
})
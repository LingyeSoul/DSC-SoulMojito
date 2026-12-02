import { describe, expect, it } from 'vitest'
import type { ChatView } from '@dsc/contracts'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { resetPromptViews } from '../src/tavern/prompt-views.js'
import { buildStoredRequest } from '../src/tavern/request/stored.js'
import { readChat } from '../src/tavern/store.js'
import { CARD, createHarness, FAUX_PROVIDER, type Harness } from './tavern-harness.js'

const encoder = new TextEncoder()
const CHARACTER = CARD.data.name

const setup = async (): Promise<{ harness: Harness; chatId: string }> => {
  const harness = await createHarness()
  await harness.rpc('bootstrap', null)
  await harness.rpc('character.import', { bytes: encoder.encode(JSON.stringify(CARD)) })
  const chat = await harness.rpc('chat.create', {
    character: CHARACTER,
    greetingIndex: 0,
    preset: DEFAULT_PRESET_NAME,
    worlds: [],
  })
  return { harness, chatId: chat.chatId }
}

const slash = (harness: Harness, chatId: string, command: string) =>
  harness.rpc('script.slash', { command, character: CHARACTER, chatId })

const requestFor = async (harness: Harness, chatId: string) => {
  const log = await readChat(harness.context, CHARACTER, chatId)
  return buildStoredRequest({
    ctx: harness.context,
    character: CHARACTER,
    chatId,
    mode: 'send',
    messages: log.messages,
    historyRounds: 0,
    maxContextTokens: 8192,
    maxResponseTokens: 256,
    feedback: null,
    model: 'faux-rp',
    consumeInjections: true,
  })
}

describe('STscript host commands', () => {
  it('appends /message with the role flags the store expects', async () => {
    const { harness, chatId } = await setup()

    await slash(harness, chatId, '/message Hello there')
    await slash(harness, chatId, '/message role=user Hello user')
    await slash(harness, chatId, '/message role=system Hello system')
    const chat = (await harness.rpc('chat.read', { character: CHARACTER, chatId })) as ChatView
    expect(chat.messages.slice(1).map(({ text, isUser, isSystem }) => ({ text, isUser, isSystem }))).toEqual([
      { text: 'Hello there', isUser: false, isSystem: false },
      { text: 'Hello user', isUser: true, isSystem: false },
      { text: 'Hello system', isUser: false, isSystem: true },
    ])

    await expect(slash(harness, chatId, '/message role=ghost Boo')).rejects.toThrow(
      '/message: role must be system, user or assistant, got "ghost"'
    )
    await expect(slash(harness, chatId, '/message')).rejects.toThrow('/message requires text')
  })

  it('appends /emote as an assistant message in asterisk form', async () => {
    const { harness, chatId } = await setup()

    await slash(harness, chatId, '/emote waves at the room')
    await slash(harness, chatId, '/emote *already wrapped*')
    const chat = (await harness.rpc('chat.read', { character: CHARACTER, chatId })) as ChatView
    expect(chat.messages.slice(1).map(({ text, isUser, isSystem }) => ({ text, isUser, isSystem }))).toEqual([
      { text: '*waves at the room*', isUser: false, isSystem: false },
      { text: '*already wrapped*', isUser: false, isSystem: false },
    ])

    await expect(slash(harness, chatId, '/emote   ')).rejects.toThrow('/emote requires text')
  })

  it('sends /inject only in the next request, then consumes it', async () => {
    const { harness, chatId } = await setup()

    await slash(harness, chatId, '/inject position=in_chat depth=0 role=user "Only in the request"')
    await slash(harness, chatId, '/inject position=before_prompt "Before the history"')

    const stored = (await harness.rpc('chat.read', { character: CHARACTER, chatId })) as ChatView
    expect(stored.messages.some((message) => message.text.includes('Only in the request'))).toBe(false)
    expect(stored.messages.some((message) => message.text.includes('Before the history'))).toBe(false)

    const request = await requestFor(harness, chatId)
    const requestText = request.messages.map((message) => message.content).join('\n')
    expect(requestText).toContain('Only in the request')
    expect(requestText).toContain('Before the history')
    expect(
      request.messages.some(
        (message) => message.role === 'user' && message.content === 'Only in the request'
      )
    ).toBe(true)

    const consumed = await readChat(harness.context, CHARACTER, chatId)
    expect(consumed.header.chat_metadata['stscriptInjections']).toBeUndefined()
    const second = await requestFor(harness, chatId)
    const secondText = second.messages.map((message) => message.content).join('\n')
    expect(secondText).not.toContain('Only in the request')
    expect(secondText).not.toContain('Before the history')
  })

  it('sends an injection in the next trigger request only', async () => {
    resetPromptViews()
    const { harness, chatId } = await setup()
    await slash(harness, chatId, '/inject depth=0 role=system "Trigger-only note"')

    const trigger = async (runId: string) => {
      await harness.rpc('chat.trigger', {
        runId,
        character: CHARACTER,
        chatId,
        provider: FAUX_PROVIDER,
        maxContextTokens: 8192,
        maxResponseTokens: 256,
        stream: true,
      })
      await harness.nextTerminal()
      const views = await harness.rpc('promptView.list', { character: CHARACTER, chatId })
      const last = views[0]
      if (last === undefined) {
        throw new Error('the trigger recorded no prompt view')
      }
      return harness.rpc('promptView.read', { seq: last.seq })
    }

    const first = await trigger('inject-first')
    expect(first.messages.some((message) => message.content === 'Trigger-only note')).toBe(true)
    const second = await trigger('inject-second')
    expect(second.messages.some((message) => message.content === 'Trigger-only note')).toBe(false)
  })

  it('rejects malformed /inject arguments with a specific error', async () => {
    const { harness, chatId } = await setup()

    await expect(slash(harness, chatId, '/inject position=elsewhere note')).rejects.toThrow(
      '/inject: position must be in_chat or before_prompt, got "elsewhere"'
    )
    await expect(slash(harness, chatId, '/inject depth=-1 note')).rejects.toThrow(
      '/inject: depth must be a non-negative integer, got "-1"'
    )
    await expect(slash(harness, chatId, '/inject role=ghost note')).rejects.toThrow(
      '/inject: role must be system, user or assistant, got "ghost"'
    )
    await expect(slash(harness, chatId, '/inject')).rejects.toThrow('/inject requires text')
  })

  it('requests a trigger generation through /gen, once per script', async () => {
    const { harness, chatId } = await setup()

    const generated = await slash(harness, chatId, '/gen')
    expect(generated.generation).toEqual({ mode: 'trigger', member: null })

    const named = await slash(harness, chatId, `/gen "${CHARACTER}"`)
    expect(named.generation).toEqual({ mode: 'trigger', member: CHARACTER })

    await expect(slash(harness, chatId, '/gen\n/trigger')).rejects.toThrow(
      '/trigger: this script already asked for a /gen generation'
    )
  })
})
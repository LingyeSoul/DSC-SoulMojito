import { describe, expect, it } from 'vitest'
import type { ChatView } from '@dsc/contracts'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { CARD, createHarness, generationParams, type Harness } from './tavern-harness.js'

/** A harness that went through `bootstrap` (which seeds the default preset), with one chat open on the first greeting. */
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

/** Sends a user message and waits for the reply to land. */
const send = async (harness: Harness, chatId: string, runId: string, text: string): Promise<ChatView> => {
  await harness.rpc('chat.send', { ...generationParams(chatId, runId), text })
  const terminal = await harness.nextTerminal()
  if (terminal.type !== 'tavern.chat.finished') {
    throw new Error(`chat.send ended with ${terminal.type}: ${JSON.stringify(terminal)}`)
  }
  return terminal.chat
}

const texts = (chat: ChatView): readonly string[] => chat.messages.map((message) => message.text)

describe('chat actions over RPC', () => {
  it('edits a message, hides it, moves it and deletes it, each returning the stored chat', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness
    await send(harness, chatId, 'run-1', 'first question')

    const edited = await rpc('message.edit', { character: CARD.data.name, chatId, messageIndex: 1, text: 'edited question', swipeIndex: null })
    expect(texts(edited)[1]).toBe('edited question')

    const hidden = await rpc('message.setHidden', { character: CARD.data.name, chatId, messageIndex: 1, hidden: true })
    expect(hidden.messages[1]?.isHidden).toBe(true)
    // Hiding keeps the message in the transcript; it only leaves the request.
    expect(hidden.messages).toHaveLength(3)

    const moved = await rpc('message.move', { character: CARD.data.name, chatId, messageIndex: 2, delta: -1 })
    expect(texts(moved)).toEqual(['First opening.', edited.messages[2]?.text, 'edited question'])

    const deleted = await rpc('message.delete', { character: CARD.data.name, chatId, messageIndex: 2 })
    expect(deleted.messages).toHaveLength(2)

    const reread = await rpc('chat.read', { character: CARD.data.name, chatId })
    expect(reread).toEqual(deleted)
  })

  it('stores nested JSON chat variables written by a frontend', async () => {
    const { harness, chatId } = await withChat()
    const setting = {
      difficulty: 'hard',
      flags: [1, true, null],
      nested: { money: 1200, name: 'ttk' },
    }
    const updated = await harness.rpc('chat.variables', {
      character: CARD.data.name,
      chatId,
      variables: { ttk_game_setting: setting },
    })
    expect(updated.variables).toEqual({ ttk_game_setting: setting })

    const reread = await harness.rpc('chat.read', { character: CARD.data.name, chatId })
    expect(reread.variables).toEqual({ ttk_game_setting: setting })
    const tree = await harness.rpc('chat.variableTree', { character: CARD.data.name, chatId })
    expect(tree.variables).toEqual({ ttk_game_setting: setting })
  })

  it('refuses to delete the opening message while it is the only one', async () => {
    const { harness, chatId } = await withChat()
    await expect(
      harness.rpc('message.delete', { character: CARD.data.name, chatId, messageIndex: 0 })
    ).rejects.toThrow(/greeting|opening|only/i)
  })

  it('switches the greeting and adds a manual message', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness

    const switched = await rpc('chat.greeting', { character: CARD.data.name, chatId, swipeIndex: 1 })
    expect(switched.messages[0]?.text).toBe('Second opening.')

    const added = await rpc('message.add', { character: CARD.data.name, chatId, text: 'A narrator line.', isUser: false, isSystem: true })
    expect(added.messages.at(-1)).toMatchObject({ text: 'A narrator line.', isSystem: true, isUser: false })

    await expect(
      rpc('message.add', { character: CARD.data.name, chatId, text: 'both', isUser: true, isSystem: true })
    ).rejects.toThrow(/both/)
  })

  it('moves a message to an absolute index and rotates a range', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness
    await rpc('message.add', { character: CARD.data.name, chatId, text: 'second', isUser: false, isSystem: true })
    await rpc('message.add', { character: CARD.data.name, chatId, text: 'third', isUser: false, isSystem: true })

    const moved = await rpc('message.moveTo', {
      character: CARD.data.name,
      chatId,
      messageIndex: 2,
      targetIndex: 0,
    })
    expect(texts(moved)).toEqual(['third', 'First opening.', 'second'])

    const rotated = await rpc('chat.rotateMessages', {
      character: CARD.data.name,
      chatId,
      begin: 0,
      middle: 1,
      end: 2,
    })
    expect(texts(rotated)).toEqual(['First opening.', 'second', 'third'])
  })

  it('branches at a message, copies the sidecars, and keeps the parent untouched', async () => {
    const { harness, chatId } = await withChat()
    const { rpc, context } = harness
    await send(harness, chatId, 'run-1', 'first question')
    await context.writer.write(`dsc/chats/${CARD.data.name}/${chatId}.worlds.json`, new TextEncoder().encode('{"pinned":[]}'))

    const branch = await rpc('chat.branch', { character: CARD.data.name, chatId, messageIndex: 1 })
    expect(branch.messageCount).toBe(2)
    expect(branch.checkpointParent).toEqual({ character: CARD.data.name, chatId, messageId: 1 })
    expect(branch.bookmarkLink).toBeNull()

    const branchChat = await rpc('chat.read', { character: CARD.data.name, chatId: branch.chatId })
    expect(texts(branchChat)).toEqual(['First opening.', 'first question'])

    const sidecar = await context.fs.readFile(`dsc/chats/${CARD.data.name}/${branch.chatId}.worlds.json`)
    expect(new TextDecoder().decode(sidecar)).toBe('{"pinned":[]}')

    expect((await rpc('chat.read', { character: CARD.data.name, chatId })).messages).toHaveLength(3)
    expect((await rpc('chat.list', { character: CARD.data.name })).map((summary) => summary.chatId).sort())
      .toEqual([branch.chatId, chatId].sort())
  })

  it('checkpoints the whole chat and duplicates it without the branch link', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness
    await send(harness, chatId, 'run-1', 'first question')

    const checkpoint = await rpc('chat.checkpoint', { character: CARD.data.name, chatId })
    expect(checkpoint.messageCount).toBe(3)
    expect(checkpoint.checkpointParent).toEqual({ character: CARD.data.name, chatId, messageId: 2 })

    const duplicate = await rpc('chat.duplicate', { character: CARD.data.name, chatId })
    expect(duplicate.messageCount).toBe(3)
    expect(duplicate.checkpointParent).toBeNull()
    expect(texts(await rpc('chat.read', { character: CARD.data.name, chatId: duplicate.chatId }))).toEqual(
      texts(await rpc('chat.read', { character: CARD.data.name, chatId }))
    )
  })

  it('triggers a reply without appending a user message', async () => {
    const { harness, chatId } = await withChat()
    await harness.rpc('chat.trigger', generationParams(chatId, 'run-trigger'))
    const terminal = await harness.nextTerminal()
    if (terminal.type !== 'tavern.chat.finished') {
      throw new Error(`chat.trigger ended with ${terminal.type}`)
    }
    // No user message was added: the reply lands as the second assistant message.
    expect(terminal.chat.messages).toHaveLength(2)
    expect(terminal.chat.messages[1]).toMatchObject({ isUser: false })
    expect(terminal.chat.messages[1]?.text).not.toBe('First opening.')
  })

  it('regenerates into a new swipe of the same message and selects a swipe', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness
    await send(harness, chatId, 'run-1', 'first question')
    const before = await rpc('chat.read', { character: CARD.data.name, chatId })

    await rpc('chat.regenerate', { ...generationParams(chatId, 'run-2'), feedback: null })
    const terminal = await harness.nextTerminal()
    if (terminal.type !== 'tavern.chat.finished') {
      throw new Error(`chat.regenerate ended with ${terminal.type}`)
    }
    // The faux provider answers the same text, so the swipe pool grows by one identical swipe.
    expect(terminal.chat.messages).toHaveLength(before.messages.length)
    expect(terminal.chat.messages[2]?.swipes).toHaveLength(2)

    const edited = await rpc('message.edit', { character: CARD.data.name, chatId, messageIndex: 2, text: 'an alternative take', swipeIndex: 0 })
    const selected = await rpc('chat.swipe', { character: CARD.data.name, chatId, messageIndex: 2, swipeIndex: 0 })
    expect(selected.messages[2]?.text).toBe('an alternative take')
    expect(edited.messages[2]?.swipeId).toBe(1)
  })

  it('records each generation in the prompt viewer with the exact messages sent', async () => {
    const { harness, chatId } = await withChat()
    await send(harness, chatId, 'run-1', 'viewer question')
    await send(harness, chatId, 'run-2', 'viewer follow-up')

    const list = await harness.rpc('promptView.list', { character: CARD.data.name, chatId })
    expect(list).toHaveLength(2)
    expect(list.map((record) => record.mode)).toEqual(['send', 'send'])

    const record = await harness.rpc('promptView.read', { seq: list[0]?.seq ?? 0 })
    expect(record.messages.some((message) => message.content.includes('viewer question'))).toBe(true)
    // The record carries what was sent, never how it was authenticated.
    expect(Object.keys(record.params)).toEqual([
      'model',
      'stream',
      'temperature',
      'top_p',
      'top_k',
      'min_p',
      'repetition_penalty',
      'max_tokens',
    ])
    expect(JSON.stringify(record)).not.toContain('apiKey')

    await expect(harness.rpc('promptView.read', { seq: 999 })).rejects.toThrow(/not recorded/)
  })

  it('stores notes on the chat and reports them on every later read', async () => {
    const { harness, chatId } = await withChat()
    const notes = {
      notePrompt: 'Keep the tone dry.',
      noteSettings: { position: 'at_depth' as const, depth: 2, role: 'system' as const, interval: 1 },
      summary: 'So far: a greeting and nothing else.',
      guides: [{ id: 'guide-1', text: 'Do not speak for the user.', createdAt: '2026-01-01T00:00:00.000Z' }],
    }
    const saved = await harness.rpc('chat.notes', { character: CARD.data.name, chatId, notes })
    expect(saved.notes).toEqual(notes)
    expect((await harness.rpc('chat.read', { character: CARD.data.name, chatId })).notes).toEqual(notes)
  })

  it('pins worlds and a preset on the chat and refuses a preset that does not exist', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness
    await rpc('world.create', { name: 'Harbor' })

    const withWorld = await rpc('chat.worlds', { character: CARD.data.name, chatId, worlds: ['Harbor'] })
    expect(withWorld.worlds).toEqual(['Harbor'])

    await expect(
      rpc('chat.preset', { character: CARD.data.name, chatId, preset: 'No Such Preset' })
    ).rejects.toThrow(/No Such Preset/)
  })

  it('exports a chat and imports it back under the same character', async () => {
    const { harness, chatId } = await withChat()
    await send(harness, chatId, 'run-1', 'export me')
    const exported = await harness.rpc('chat.export', { character: CARD.data.name, chatId })

    const imported = await harness.rpc('chat.import', { character: CARD.data.name, bytes: exported.bytes })
    expect(imported.messageCount).toBe(3)
    expect(texts(await harness.rpc('chat.read', { character: CARD.data.name, chatId: imported.chatId }))).toEqual(
      texts(await harness.rpc('chat.read', { character: CARD.data.name, chatId }))
    )
  })

  it('stores JSR message variables per swipe and reads them back', async () => {
    const { harness, chatId } = await withChat()
    const { rpc } = harness
    const written = await rpc('message.variables.replace', {
      character: CARD.data.name,
      chatId,
      messageIndex: 0,
      variables: { affection: 5, nested: { mood: 'calm' } },
    })
    expect(written.variables).toEqual({ affection: 5, nested: { mood: 'calm' } })

    const first = await rpc('chat.read', { character: CARD.data.name, chatId })
    expect(first.messages[0]?.variables).toEqual({ affection: 5, nested: { mood: 'calm' } })

    const switched = await rpc('chat.greeting', {
      character: CARD.data.name,
      chatId,
      swipeIndex: 1,
    })
    expect(switched.messages[0]?.text).toBe('Second opening.')
    expect(switched.messages[0]?.variables).toEqual({})

    await rpc('message.variables.replace', {
      character: CARD.data.name,
      chatId,
      messageIndex: 0,
      variables: { affection: 9 },
    })
    const back = await rpc('chat.greeting', {
      character: CARD.data.name,
      chatId,
      swipeIndex: 0,
    })
    expect(back.messages[0]?.variables).toEqual({ affection: 5, nested: { mood: 'calm' } })
  })
})

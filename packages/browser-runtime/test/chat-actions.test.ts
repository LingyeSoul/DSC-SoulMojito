import { describe, expect, it } from 'vitest'
import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { chatIdOf, parseChatLog, readCheckpointParent, serializeChatLog } from '@dsh-soulmojito/format'
import { RevisionConflictError, createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import type { TavernFs } from '../src/fs/types.js'
import type { TavernContext } from '../src/tavern/store.js'
import { readChat } from '../src/tavern/store.js'
import {
  ChatActionError,
  appendAssistantSwipe,
  branchChat,
  deleteMessage,
  plainSwipeWrite,
  selectSwipe,
} from '../src/tavern/chat-actions.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const CHARACTER = 'Hero'

const assistantMessage = (mes: string, swipes: readonly string[] = [mes]): ChatMessage => ({
  name: CHARACTER,
  is_user: false,
  is_system: false,
  send_date: '2026-01-01T00:00:00.000Z',
  mes,
  swipe_id: 0,
  swipes: [...swipes],
})

const userMessage = (mes: string): ChatMessage => ({
  name: 'User',
  is_user: true,
  is_system: false,
  send_date: '2026-01-01T00:00:01.000Z',
  mes,
})

const chatFixture = (messages: readonly ChatMessage[]): ChatLogIR => ({
  header: {
    user_name: 'User',
    character_name: CHARACTER,
    chat_metadata: { preset: '', world: '' },
  },
  messages: messages.map((message) => ({ ...message })),
})

interface Harness {
  readonly fs: TavernFs
  readonly ctx: TavernContext
  readonly path: string
}

const createHarness = async (log: ChatLogIR, chatId = 'main'): Promise<Harness> => {
  const fs = createMemoryFs()
  await fs.mkdir('tavern/chats/Hero')
  const writer = createAtomicWriter({
    fs,
    lockManager: createMemoryLockManager(),
    tabId: 'chat-actions-test',
  })
  const ctx: TavernContext = { fs, writer, root: 'tavern' }
  const path = `tavern/chats/${CHARACTER}/${chatIdOf(chatId)}`
  await writer.writeConditional(path, encoder.encode(serializeChatLog(log)), '')
  return { fs, ctx, path }
}

const readHarnessChat = async (harness: Harness): Promise<ChatLogIR> =>
  parseChatLog(decoder.decode(await harness.fs.readFile(harness.path)))

describe('appendAssistantSwipe', () => {
  it('appends to the swipes of a trailing assistant message', async () => {
    const harness = await createHarness(chatFixture([assistantMessage('Hello')]))
    const result = await appendAssistantSwipe(
      harness.ctx,
      CHARACTER,
      'main',
      'Hello again',
      plainSwipeWrite('2026-01-01T00:00:02.000Z')
    )

    expect(result.messages).toHaveLength(1)
    expect(result.messages[0]!.swipes).toEqual(['Hello', 'Hello again'])
    expect(result.messages[0]!.swipe_id).toBe(1)
    expect(result.messages[0]!.mes).toBe('Hello again')

    const persisted = await readHarnessChat(harness)
    expect(persisted.messages[0]!.swipes).toEqual(['Hello', 'Hello again'])
    expect(persisted.messages[0]!.swipe_id).toBe(1)
  })

  it('opens a new assistant message when the chat ends on a user message', async () => {
    const harness = await createHarness(chatFixture([assistantMessage('Hello'), userMessage('Hi')]))
    const result = await appendAssistantSwipe(
      harness.ctx,
      CHARACTER,
      'main',
      'Regenerated',
      plainSwipeWrite('2026-01-01T00:00:02.000Z')
    )

    expect(result.messages).toHaveLength(3)
    const last = result.messages[2]!
    expect(last.is_user).toBe(false)
    expect(last.mes).toBe('Regenerated')
    expect(last.swipes).toEqual(['Regenerated'])
    expect(last.swipe_id).toBe(0)

    const persisted = await readHarnessChat(harness)
    expect(persisted.messages).toHaveLength(3)
    expect(persisted.messages[2]!.swipes).toEqual(['Regenerated'])
  })

  it('seeds the swipe pool from the current text when the message has none', async () => {
    const bare: ChatMessage = {
      name: CHARACTER,
      is_user: false,
      is_system: false,
      send_date: '2026-01-01T00:00:00.000Z',
      mes: 'Only text',
    }
    const harness = await createHarness(chatFixture([bare]))
    const result = await appendAssistantSwipe(
      harness.ctx,
      CHARACTER,
      'main',
      'Alternate',
      plainSwipeWrite('2026-01-01T00:00:02.000Z')
    )

    expect(result.messages[0]!.swipes).toEqual(['Only text', 'Alternate'])
    expect(result.messages[0]!.swipe_id).toBe(1)
  })
})

describe('selectSwipe', () => {
  it('sets mes and swipe_id to the chosen swipe', async () => {
    const harness = await createHarness(
      chatFixture([assistantMessage('Hello', ['Hello', 'Hi there', 'Yo'])])
    )
    const result = await selectSwipe(harness.ctx, CHARACTER, 'main', 0, 2)

    expect(result.messages[0]!.mes).toBe('Yo')
    expect(result.messages[0]!.swipe_id).toBe(2)

    const persisted = await readHarnessChat(harness)
    expect(persisted.messages[0]!.mes).toBe('Yo')
    expect(persisted.messages[0]!.swipe_id).toBe(2)
  })

  it('rejects an out-of-range message index without touching the file', async () => {
    const log = chatFixture([assistantMessage('Hello', ['Hello', 'Alt'])])
    const harness = await createHarness(log)
    const before = await harness.fs.readFile(harness.path)

    await expect(selectSwipe(harness.ctx, CHARACTER, 'main', 4, 0)).rejects.toMatchObject({
      name: 'ChatActionError',
      code: 'message-index-out-of-range',
    })
    expect(decoder.decode(await harness.fs.readFile(harness.path))).toBe(decoder.decode(before))
  })

  it('rejects a message without a swipe pool', async () => {
    const harness = await createHarness(chatFixture([assistantMessage('Hello'), userMessage('Hi')]))
    await expect(selectSwipe(harness.ctx, CHARACTER, 'main', 1, 0)).rejects.toMatchObject({
      name: 'ChatActionError',
      code: 'missing-swipes',
    })
  })

  it('rejects a swipe index outside the pool', async () => {
    const harness = await createHarness(chatFixture([assistantMessage('Hello', ['Hello', 'Alt'])]))
    await expect(selectSwipe(harness.ctx, CHARACTER, 'main', 0, 2)).rejects.toMatchObject({
      name: 'ChatActionError',
      code: 'swipe-index-out-of-range',
    })
    expect(await readHarnessChat(harness).then((log) => log.messages[0]!.mes)).toBe('Hello')
  })
})

describe('branchChat', () => {
  const source = (): ChatLogIR =>
    chatFixture([
      assistantMessage('Hello', ['Hello', 'Hi']),
      userMessage('One'),
      assistantMessage('Two'),
    ])

  it('copies the prefix and stamps the checkpoint parent', async () => {
    const harness = await createHarness(source())
    const result = await branchChat(harness.ctx, CHARACTER, 'main', 'main - branch 1', 1)

    expect(result.messages).toHaveLength(2)
    expect(result.messages.map((message) => message.mes)).toEqual(['Hello', 'One'])
    expect(readCheckpointParent(result.header)).toEqual({
      character: CHARACTER,
      chatId: 'main.jsonl',
      messageId: 1,
    })

    const persisted = parseChatLog(
      decoder.decode(await harness.fs.readFile('tavern/chats/Hero/main - branch 1.jsonl'))
    )
    expect(persisted.messages).toHaveLength(2)
    expect(readCheckpointParent(persisted.header)?.messageId).toBe(1)

    const original = await readChat(harness.ctx, CHARACTER, 'main')
    expect(original.messages).toHaveLength(3)
  })

  it('copies alive sidecars and skips missing ones', async () => {
    const harness = await createHarness(source())
    const worlds = encoder.encode('{"alive":true}')
    await harness.ctx.writer.write(`${harness.path}.worlds.json`, worlds)

    await branchChat(harness.ctx, CHARACTER, 'main', 'sidecar branch', 0)

    expect(
      decoder.decode(await harness.fs.readFile('tavern/chats/Hero/sidecar branch.jsonl.worlds.json'))
    ).toBe('{"alive":true}')
    await expect(
      harness.fs.readFile('tavern/chats/Hero/sidecar branch.jsonl.scripts.json')
    ).rejects.toThrow()
  })

  it('refuses to overwrite an existing target (create-only)', async () => {
    const harness = await createHarness(source())
    await branchChat(harness.ctx, CHARACTER, 'main', 'branch', 1)

    await expect(branchChat(harness.ctx, CHARACTER, 'main', 'branch', 2)).rejects.toBeInstanceOf(
      RevisionConflictError
    )
    const persisted = parseChatLog(
      decoder.decode(await harness.fs.readFile('tavern/chats/Hero/branch.jsonl'))
    )
    expect(persisted.messages).toHaveLength(2)
    expect(readCheckpointParent(persisted.header)?.messageId).toBe(1)
  })

  it('rejects an out-of-range message index', async () => {
    const harness = await createHarness(source())
    await expect(branchChat(harness.ctx, CHARACTER, 'main', 'bad branch', 9)).rejects.toBeInstanceOf(
      ChatActionError
    )
    await expect(harness.fs.readFile('tavern/chats/Hero/bad branch.jsonl')).rejects.toThrow()
  })
})

describe('deleteMessage', () => {
  it('removes exactly one message', async () => {
    const harness = await createHarness(
      chatFixture([assistantMessage('Hello'), userMessage('One'), assistantMessage('Two')])
    )
    const result = await deleteMessage(harness.ctx, CHARACTER, 'main', 1)

    expect(result.messages.map((message) => message.mes)).toEqual(['Hello', 'Two'])
    const persisted = await readHarnessChat(harness)
    expect(persisted.messages).toHaveLength(2)
  })

  it('rejects an out-of-range index', async () => {
    const harness = await createHarness(chatFixture([assistantMessage('Hello')]))
    await expect(deleteMessage(harness.ctx, CHARACTER, 'main', 3)).rejects.toMatchObject({
      name: 'ChatActionError',
      code: 'message-index-out-of-range',
    })
  })

  it('refuses to delete the greeting when it is the only message', async () => {
    const log = chatFixture([assistantMessage('Hello')])
    const harness = await createHarness(log)
    const before = await harness.fs.readFile(harness.path)

    await expect(deleteMessage(harness.ctx, CHARACTER, 'main', 0)).rejects.toMatchObject({
      name: 'ChatActionError',
      code: 'delete-greeting',
    })
    expect(decoder.decode(await harness.fs.readFile(harness.path))).toBe(decoder.decode(before))
  })
})

describe('compare-and-swap retries', () => {
  it('re-reads and retries when another writer lands between read and write', async () => {
    const harness = await createHarness(chatFixture([assistantMessage('Hello')]))
    const external = serializeChatLog(
      chatFixture([assistantMessage('Hello'), userMessage('Landed externally')])
    )
    let injectOnce = true
    const racyFs: TavernFs = {
      ...harness.fs,
      readFile: async (path) => {
        const bytes = await harness.fs.readFile(path)
        if (injectOnce && path === harness.path) {
          injectOnce = false
          await harness.fs.writeFile(path, encoder.encode(external))
        }
        return bytes
      },
    }
    const ctx: TavernContext = {
      fs: racyFs,
      writer: createAtomicWriter({
        fs: racyFs,
        lockManager: createMemoryLockManager(),
        tabId: 'chat-actions-racy',
      }),
      root: 'tavern',
    }

    const result = await appendAssistantSwipe(
      ctx,
      CHARACTER,
      'main',
      'Retried',
      plainSwipeWrite('2026-01-01T00:00:02.000Z')
    )

    expect(injectOnce).toBe(false)
    expect(result.messages.map((message) => message.mes)).toEqual([
      'Hello',
      'Landed externally',
      'Retried',
    ])
    const persisted = await readHarnessChat(harness)
    expect(persisted.messages).toHaveLength(3)
    expect(persisted.messages[1]!.mes).toBe('Landed externally')
    expect(persisted.messages[2]!.swipes).toEqual(['Retried'])
  })
})

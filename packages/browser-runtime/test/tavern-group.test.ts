import { describe, expect, it } from 'vitest'
import { serializePreset } from '@dsh-soulmojito/format'
import type { ChatView, GroupInput, GroupView, TavernChatEvent } from '@dsc/contracts'
import { createDefaultPreset, DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { resolveGroupSpeaker } from '../src/tavern/group-turn.js'
import { buildStoredRequest } from '../src/tavern/request/stored.js'
import { readChat } from '../src/tavern/store.js'
import { CARD, createHarness, FAUX_PROVIDER, type Harness } from './tavern-harness.js'

const GROUP = 'Squad'
const FIRST = 'Group Alpha'
const SECOND = 'Group Beta'
const MEMBERS = [FIRST, SECOND] as const
const encoder = new TextEncoder()

const card = (name: string, talkativeness: number, greeting: string) => ({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name,
    description: `${name} is a synthetic group member.`,
    personality: 'Direct.',
    scenario: 'A group test room.',
    first_mes: `${name} alone.`,
    alternate_greetings: [],
    mes_example: '<START>',
    creator: 'fixture',
    tags: ['synthetic'],
    system_prompt: '',
    post_history_instructions: '',
    group_only_greetings: [greeting],
    extensions: { talkativeness },
  },
})

const FIRST_CARD = card(FIRST, 1, 'Alpha speaks first.')
const SECOND_CARD = card(SECOND, 3, 'Beta speaks second.')

const groupInput = (overrides?: Partial<{ disabledMembers: string[]; activationStrategy: 0 | 1 | 2; allowSelfResponses: boolean }>) => ({
  name: GROUP,
  members: [...MEMBERS],
  disabledMembers: [],
  activationStrategy: 2 as const,
  allowSelfResponses: false,
  ...overrides,
})

const createGroup = async (harness: Harness, input: GroupInput): Promise<GroupView> =>
  harness.rpc('group.create', { input })

const setup = async (): Promise<{ harness: Harness; chatId: string }> => {
  const harness = await createHarness()
  await harness.rpc('bootstrap', null)
  for (const entry of [FIRST_CARD, SECOND_CARD]) {
    await harness.rpc('character.import', { bytes: encoder.encode(JSON.stringify(entry)) })
  }
  await createGroup(harness, groupInput())
  const chat = await harness.rpc('chat.createGroup', { group: GROUP, preset: DEFAULT_PRESET_NAME, worlds: [] })
  return { harness, chatId: chat.chatId }
}

const params = (chatId: string, runId: string, extra?: { triggerMember?: string }) => ({
  runId,
  character: GROUP,
  chatId,
  provider: FAUX_PROVIDER,
  maxContextTokens: 8192,
  maxResponseTokens: 256,
  stream: true,
  ...extra,
})

const send = async (harness: Harness, chatId: string, runId: string, extra?: { triggerMember?: string }) => {
  await harness.rpc('chat.send', { ...params(chatId, runId, extra), text: 'Who speaks next?' })
  return harness.nextTerminal()
}

const lastName = (chat: ChatView): string | undefined => chat.messages.at(-1)?.name

const finishedChat = (event: TavernChatEvent): ChatView => {
  if (event.type !== 'tavern.chat.finished') {
    throw new Error(`expected a finished reply, got ${event.type}: ${JSON.stringify(event)}`)
  }
  return event.chat
}

describe('group assets and group chat generation', () => {
  it('stores a group and opens a chat with one greeting per enabled member', async () => {
    const { harness, chatId } = await setup()
    const summaries = await harness.rpc('group.list', null)
    expect(summaries).toEqual([{ name: GROUP, memberCount: 2, enabledCount: 2 }])
    expect((await harness.rpc('bootstrap', null)).groups).toEqual(summaries)

    const definition = await harness.rpc('group.read', { name: GROUP })
    expect(definition.activationStrategy).toBe(2)
    expect(definition.members).toEqual([...MEMBERS])

    const chat = await harness.rpc('chat.read', { character: GROUP, chatId })
    expect(chat.messages.map((message) => [message.name, message.text])).toEqual([
      [FIRST, 'Alpha speaks first.'],
      [SECOND, 'Beta speaks second.'],
    ])
    expect(chat.group).toEqual({ name: GROUP, members: [...MEMBERS], disabledMembers: [] })
    expect(await harness.rpc('chat.list', { character: GROUP })).toMatchObject([{ chatId, character: GROUP }])

    await expect(
      harness.rpc('group.create', { input: { ...groupInput(), name: FIRST } })
    ).rejects.toThrow(/character/i)

    await harness.rpc('character.import', {
      bytes: encoder.encode(
        JSON.stringify({ ...FIRST_CARD, data: { ...FIRST_CARD.data, name: 'Group Silent', group_only_greetings: [] } })
      ),
    })
    await harness.rpc('group.create', {
      input: {
        name: 'Quiet Squad',
        members: ['Group Silent'],
        disabledMembers: [],
        activationStrategy: 1,
        allowSelfResponses: false,
      },
    })
    const quiet = await harness.rpc('chat.createGroup', {
      group: 'Quiet Squad',
      preset: DEFAULT_PRESET_NAME,
      worlds: [],
    })
    // No group greeting is fabricated; the chat simply starts empty.
    expect(quiet.messages).toEqual([])
    const quietRead = await harness.rpc('chat.read', { character: 'Quiet Squad', chatId: quiet.chatId })
    expect(quietRead.messages).toEqual([])
    expect(quietRead.group?.members).toEqual(['Group Silent'])
  })

  it('rotates LIST, excludes the last speaker in NATURAL and names the stored reply', async () => {
    const { harness, chatId } = await setup()
    const first = finishedChat(await send(harness, chatId, 'list-1'))
    expect(lastName(first)).toBe(FIRST)

    const second = finishedChat(await send(harness, chatId, 'list-2'))
    expect(lastName(second)).toBe(SECOND)

    await harness.rpc('group.update', { name: GROUP, input: groupInput({ activationStrategy: 1 }) })
    const natural = finishedChat(await send(harness, chatId, 'natural-1'))
    // The last speaker was Beta and self responses are off, so Alpha is the only candidate.
    expect(lastName(natural)).toBe(FIRST)
  })

  it('honours an explicit member, refuses MANUAL without one, and keeps the name on regenerate', async () => {
    const { harness, chatId } = await setup()
    await harness.rpc('group.update', { name: GROUP, input: groupInput({ activationStrategy: 0 }) })

    const explicit = finishedChat(await send(harness, chatId, 'manual-1', { triggerMember: SECOND }))
    expect(lastName(explicit)).toBe(SECOND)

    await harness.rpc('chat.send', { ...params(chatId, 'manual-2'), text: 'Nobody named.' })
    const failed = await harness.nextTerminal()
    expect(failed.type).toBe('tavern.chat.failed')
    if (failed.type === 'tavern.chat.failed') {
      expect(failed.message).toMatch(/no eligible group member/)
    }

    const before = await harness.rpc('chat.read', { character: GROUP, chatId })
    await harness.rpc('chat.trigger', { ...params(chatId, 'manual-3'), triggerMember: FIRST })
    const triggered = finishedChat(await harness.nextTerminal())
    expect(lastName(triggered)).toBe(FIRST)
    expect(triggered.messages).toHaveLength(before.messages.length + 1)

    await harness.rpc('chat.regenerate', { ...params(chatId, 'manual-4'), feedback: null })
    const regenerated = finishedChat(await harness.nextTerminal())
    const last = regenerated.messages.at(-1)
    expect(regenerated.messages).toHaveLength(triggered.messages.length)
    expect(last?.name).toBe(FIRST)
    expect(last?.swipes.length).toBe(2)
  })

  it('runs a group chat through the managed Agent with the speaker card', async () => {
    const { harness, chatId } = await setup()
    await harness.rpc('chat.agentMode', { character: GROUP, chatId, enabled: true })
    const reply = finishedChat(await send(harness, chatId, 'managed-group-1'))
    expect(lastName(reply)).toBe(FIRST)
    expect(reply.agentMode).toBe(true)
  })

  it('weights NATURAL by talkativeness and allows self responses when configured', async () => {
    const { harness, chatId } = await setup()
    await harness.rpc('group.update', { name: GROUP, input: groupInput({ activationStrategy: 1, allowSelfResponses: true }) })
    const log = await readChat(harness.context, GROUP, chatId)
    const pick = (rng: () => number) =>
      resolveGroupSpeaker({
        ctx: harness.context,
        groupName: GROUP,
        members: [...MEMBERS],
        disabledMembers: [],
        log,
        preferLastSpeaker: false,
        triggerMember: null,
        rng,
      })

    // Weights 1 and 3: a roll at the midpoint of the total lands on Beta.
    expect(await pick(() => 0.5)).toBe(SECOND)
    expect(await pick(() => 0)).toBe(FIRST)
  })

  it('updates, imports, exports and deletes a group while its chats stay readable', async () => {
    const { harness, chatId } = await setup()
    const exported = await harness.rpc('group.export', { name: GROUP })
    const json = JSON.parse(new TextDecoder().decode(exported.bytes)) as Record<string, unknown>
    expect(exported.fileName).toBe('Squad.json')
    expect(json.members).toEqual([...MEMBERS])
    expect(json.activation_strategy).toBe(2)

    await harness.rpc('group.update', {
      name: GROUP,
      input: groupInput({ disabledMembers: [SECOND], activationStrategy: 0, allowSelfResponses: true }),
    })
    const updated = await harness.rpc('group.read', { name: GROUP })
    expect(updated.disabledMembers).toEqual([SECOND])

    const second = await harness.rpc('chat.createGroup', { group: GROUP, preset: DEFAULT_PRESET_NAME, worlds: [] })
    expect(second.messages).toHaveLength(1)
    expect(second.messages[0]?.name).toBe(FIRST)
    const pointer = await harness.rpc('group.read', { name: GROUP })
    expect(pointer.chatId).toBe(second.chatId)
    expect(pointer.chats).toEqual(expect.arrayContaining([chatId, second.chatId]))

    const imported = await harness.rpc('group.import', {
      bytes: encoder.encode(
        JSON.stringify({
          ...json,
          name: 'Imported Squad',
          members: [FIRST],
          disabled_members: [],
          activation_strategy: 0,
          custom_field: 'kept',
        })
      ),
    })
    expect(imported.name).toBe('Imported Squad')
    expect(imported.members).toEqual([FIRST])
    expect(imported.extra.custom_field).toBe('kept')
    await harness.rpc('group.delete', { name: 'Imported Squad' })
    await expect(harness.rpc('group.read', { name: 'Imported Squad' })).rejects.toThrow(/not found/i)

    await expect(
      harness.rpc('group.import', {
        bytes: encoder.encode(JSON.stringify({ name: 'Bad Squad', members: ['Nobody'] })),
      })
    ).rejects.toThrow(/not an imported character/)

    await harness.rpc('group.delete', { name: GROUP })
    const stillThere = await harness.rpc('chat.read', { character: GROUP, chatId })
    expect(stillThere.group?.members).toEqual([...MEMBERS])
    expect(lastName(stillThere)).toBe(SECOND)

    // The chat keeps its member snapshot, so generation survives the definition.
    const afterDelete = finishedChat(await send(harness, chatId, 'after-delete'))
    expect(afterDelete.group?.name).toBe(GROUP)
    expect(lastName(afterDelete)).toBe(FIRST)
  })

  it('adds the preset group nudge only to the request and reshapes the other members', async () => {
    const { harness } = await setup()
    await harness.rpc('preset.import', {
      name: 'Group Preset',
      json: { ...serializePreset(createDefaultPreset()), group_nudge_prompt: 'Reply only as {{char}}.' },
    })
    const groupChat = await harness.rpc('chat.createGroup', {
      group: GROUP,
      preset: 'Group Preset',
      worlds: [],
    })
    const log = await readChat(harness.context, GROUP, groupChat.chatId)
    const request = await buildStoredRequest({
      ctx: harness.context,
      character: GROUP,
      chatId: groupChat.chatId,
      speaker: FIRST,
      mode: 'send',
      messages: log.messages,
      historyRounds: 0,
      maxContextTokens: 8192,
      maxResponseTokens: 256,
      feedback: null,
      model: 'faux-rp',
      consumeInjections: true,
    })
    expect(request.speaker).toBe(FIRST)
    const nudgeIndex = request.messages.findIndex(
      (message) => message.role === 'user' && message.content === 'Reply only as Group Alpha.'
    )
    expect(nudgeIndex).toBeGreaterThan(-1)
    expect(request.messages.slice(nudgeIndex + 1).every((message) => message.role === 'system')).toBe(true)
    expect(request.messages.some((message) => message.content === 'Group Beta: Beta speaks second.')).toBe(true)

    const stored = await harness.rpc('chat.read', { character: GROUP, chatId: groupChat.chatId })
    expect(stored.messages.some((message) => message.text.includes('Reply only as'))).toBe(false)
  })

  it('runs STscript inside a group chat without reading the group name as a card', async () => {
    const { harness, chatId } = await setup()
    const sent = await harness.rpc('script.slash', {
      command: '/send Hello from a group script',
      character: GROUP,
      chatId,
    })
    expect(sent.chat?.messages.at(-1)?.text).toBe('Hello from a group script')
    expect(sent.chat?.messages.at(-1)?.isUser).toBe(true)

    const triggered = await harness.rpc('script.slash', {
      command: `/trigger "${FIRST}"`,
      character: GROUP,
      chatId,
    })
    expect(triggered.generation).toEqual({ mode: 'trigger', member: FIRST })
  })

  it('carries an explicit /trigger member in the script result', async () => {
    const { harness } = await setup()
    await harness.rpc('character.import', { bytes: encoder.encode(JSON.stringify(CARD)) })
    const chat = await harness.rpc('chat.create', {
      character: CARD.data.name,
      greetingIndex: 0,
      preset: DEFAULT_PRESET_NAME,
      worlds: [],
    })
    const result = await harness.rpc('script.slash', {
      command: `/trigger "${FIRST}"`,
      character: CARD.data.name,
      chatId: chat.chatId,
    })
    expect(result.generation).toEqual({ mode: 'trigger', member: FIRST })
  })
})
import { describe, expect, it } from 'vitest'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import type { ChatView, TavernChatEvent } from '@dsc/contracts'
import { createGenerationHandlers } from '../src/tavern/handlers/generation.js'
import type { HostLogger } from '../src/tavern/host-context.js'
import {
  MVU_RECEIPTS_LIMIT,
  appendMvuReceipt,
  applyMvuPatch,
  cardDeclaresMvu,
  mvuReceiptsOf,
  mvuStoredText,
  parseMvuPatch,
  settleMvuReply,
  stripMvuDisplayControl,
  withMvuReceipts,
} from '../src/tavern/mvu.js'
import type { MvuReceipt } from '../src/tavern/mvu.js'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { mutateChatMetadata } from '../src/tavern/metadata.js'
import { readChat } from '../src/tavern/store.js'
import { CARD, FAUX_PROVIDER, createHarness } from './tavern-harness.js'
import type { Harness } from './tavern-harness.js'

const MVU_CARD = {
  ...CARD,
  data: {
    ...CARD.data,
    name: 'Mvu Hero',
    extensions: {
      tavern_helper: {
        scripts: [{ type: 'script', id: 'mvu', name: 'MVU', content: 'MagVarUpdate' }],
      },
    },
  },
} as unknown as CharacterCardIR

const PLAIN_CARD = { ...CARD, data: { ...CARD.data, name: 'Plain Hero' } } as unknown as CharacterCardIR

const STATUS_CARD = {
  ...CARD,
  data: {
    ...CARD.data,
    name: 'Status Hero',
    extensions: {
      tavern_helper: { scripts: [{ content: 'MagVarUpdate' }] },
      regex_scripts: [{ findRegex: '<StatusPlaceHolderImpl/>', replaceString: '' }],
    },
  },
} as unknown as CharacterCardIR

const updateText = (patch: string): string =>
  `The shadow moves.\n<UpdateVariable><JSONPatch>${patch}</JSONPatch></UpdateVariable>`

const receiptOf = (overrides: Partial<MvuReceipt>): MvuReceipt => ({
  at: '2026-01-01T00:00:00.000Z',
  turnKey: '0',
  status: 'updated',
  changes: [],
  failures: [],
  ...overrides,
})

describe('MVU block parsing', () => {
  it('reads a patch through comments, a fence and trailing commas', () => {
    const text = [
      'prose',
      '```json',
      '<UpdateVariable>',
      '<JSONPatch>',
      '[',
      '  // favor moves',
      '  { "op": "delta", "path": "/mvu/favor", "value": 3 },',
      ']',
      '</JSONPatch>',
      '</UpdateVariable>',
      '```',
    ].join('\n')
    const parsed = parseMvuPatch(text)
    expect(parsed.found).toBe(true)
    expect(parsed.error).toBeNull()
    expect(parsed.ops).toEqual([{ op: 'delta', path: '/mvu/favor', value: 3 }])
  })

  it('reports a block without JSONPatch and malformed JSON without throwing', () => {
    expect(parseMvuPatch('<UpdateVariable>plain</UpdateVariable>')).toEqual({
      found: true,
      ops: [],
      error: 'UpdateVariable block has no JSONPatch body',
    })
    const malformed = parseMvuPatch('<UpdateVariable><JSONPatch>[{</JSONPatch></UpdateVariable>')
    expect(malformed.found).toBe(true)
    expect(malformed.error).toContain('JSONPatch parse failed')
    expect(parseMvuPatch('no block here')).toEqual({ found: false, ops: [], error: null })
  })
})

describe('lenient patch application', () => {
  it('creates missing intermediates and applies replace', () => {
    const result = applyMvuPatch({}, [{ op: 'replace', path: '/属性/生命', value: 12 }])
    expect(result.value).toEqual({ 属性: { 生命: 12 } })
    expect(result.failures).toEqual([])
    expect(result.applied).toBe(1)
  })

  it('inserts at an array index and appends with -', () => {
    const result = applyMvuPatch(
      { inventory: ['sword'] },
      [
        { op: 'insert', path: '/inventory/0', value: 'shield' },
        { op: 'add', path: '/inventory/-', value: 'potion' },
      ]
    )
    expect(result.value).toEqual({ inventory: ['shield', 'sword', 'potion'] })
    expect(result.failures).toEqual([])
  })

  it('applies delta to string numbers and clamps 当前 by 最大', () => {
    const result = applyMvuPatch(
      { mvu: { favor: '10' }, 属性: { 当前: 9, 最大: 10 } },
      [
        { op: 'delta', path: '/mvu/favor', value: '3' },
        { op: 'delta', path: '/属性/当前', value: 5 },
      ]
    )
    expect(result.value).toEqual({ mvu: { favor: 13 }, 属性: { 当前: 10, 最大: 10 } })
  })

  it('treats removing a missing path as an idempotent success', () => {
    const result = applyMvuPatch({}, [{ op: 'remove', path: '/missing/leaf' }])
    expect(result).toEqual({ value: {}, applied: 1, failures: [] })
  })

  it('removes an object key and an array item', () => {
    const result = applyMvuPatch(
      { a: 1, list: [1, 2, 3] },
      [
        { op: 'remove', path: '/a' },
        { op: 'remove', path: '/list/1' },
      ]
    )
    expect(result.value).toEqual({ list: [1, 3] })
  })

  it('replaces the root when the pointer is empty', () => {
    const result = applyMvuPatch({ old: true }, [{ op: 'replace', path: '', value: { fresh: 1 } }])
    expect(result.value).toEqual({ fresh: 1 })
  })

  it('keeps applying after a failed operation and reports each failure', () => {
    const result = applyMvuPatch(
      {},
      [
        { op: 'delta', path: '/hp', value: 3 },
        { op: 'delta', path: '/hp', value: 'many' },
        { op: 'replace', path: '/name', value: 'Aria' },
        { op: 'unsupported', path: '/x' },
      ]
    )
    expect(result.value).toEqual({ hp: 3, name: 'Aria' })
    expect(result.failures).toEqual([
      'delta: value at /hp must be a finite number',
      'unsupported op unsupported',
    ])
  })

  it('rejects prototype path segments', () => {
    const result = applyMvuPatch({}, [{ op: 'replace', path: '/__proto__/polluted', value: true }])
    expect(result.failures).toHaveLength(1)
    expect(result.failures[0]).toContain('forbidden path segment')
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})

describe('settlement and receipts', () => {
  it('applies a reply patch to stat_data and records a receipt', () => {
    const result = settleMvuReply({
      text: updateText(
        '[{"op":"replace","path":"/属性/生命","value":7},{"op":"delta","path":"/关系/好感","value":3}]'
      ),
      variables: { stat_data: { 属性: { 生命: 10 }, 关系: { 好感: 5 } } },
      card: MVU_CARD,
      turnKey: '2',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    expect(result.variables['stat_data']).toEqual({ 属性: { 生命: 7 }, 关系: { 好感: 8 } })
    expect(result.variables['previous_stat_data']).toEqual({
      属性: { 生命: 10 },
      关系: { 好感: 5 },
    })
    expect(result.variables['initialized_lorebooks']).toBe(true)
    expect(result.receipt).toMatchObject({
      turnKey: '2',
      status: 'updated',
      failures: [],
    })
    expect(result.receipt?.changes).toContainEqual({
      name: 'stat_data.属性.生命',
      before: 10,
      after: 7,
    })
    expect(result.receipt?.changes).toContainEqual({
      name: 'stat_data.关系.好感',
      before: 5,
      after: 8,
    })
    expect(result.receipts).toEqual([result.receipt])
  })

  it('fails a malformed patch without touching stat_data or losing the reply path', () => {
    const stat = { 属性: { 生命: 10 } }
    const result = settleMvuReply({
      text: '<UpdateVariable><JSONPatch>[{</JSONPatch></UpdateVariable>',
      variables: { stat_data: stat },
      card: MVU_CARD,
      turnKey: '1',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    expect(result.variables['stat_data']).toEqual(stat)
    expect(result.receipt?.status).toBe('failed')
    expect(result.receipt?.failures[0]).toContain('JSONPatch parse failed')
    // The previous snapshot is bookkeeping, not a story change; no stat change landed.
    expect(result.receipt?.changes.every((change) => change.name.startsWith('previous_stat_data.'))).toBe(true)
  })

  it('settles an explicit block without seeding when the card does not declare MVU', () => {
    const result = settleMvuReply({
      text: updateText('[{"op":"replace","path":"/hp","value":1}]'),
      variables: { stat_data: { hp: 10 } },
      card: PLAIN_CARD,
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    expect(result.receipt?.status).toBe('updated')
    expect(result.variables).toEqual({
      stat_data: { hp: 1 },
      previous_stat_data: { hp: 10 },
    })
    expect(result.variables['initialized_lorebooks']).toBeUndefined()
  })

  it('does not seed when a declared card replies without a block', () => {
    const result = settleMvuReply({
      text: 'prose only',
      variables: {},
      card: MVU_CARD,
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    expect(result.receipt).toBeNull()
    expect(result.variables).toEqual({})
  })

  it('keeps the receipt ring newest first and bounded', () => {
    let ring: readonly MvuReceipt[] = []
    for (let index = 0; index < MVU_RECEIPTS_LIMIT + 5; index += 1) {
      ring = appendMvuReceipt(ring, receiptOf({ turnKey: String(index) }))
    }
    expect(ring).toHaveLength(MVU_RECEIPTS_LIMIT)
    expect(ring[0]?.turnKey).toBe(String(MVU_RECEIPTS_LIMIT + 4))
    expect(ring.at(-1)?.turnKey).toBe('5')
  })

  it('reads and rewrites the stored ring while keeping unrelated mvu fields', () => {
    const metadata = {
      mvu: {
        other: 'kept',
        receipts: [receiptOf({ turnKey: 'body:1' }), { invalid: true }],
      },
    }
    expect(mvuReceiptsOf(metadata)).toHaveLength(1)
    const replaced = withMvuReceipts(metadata, [receiptOf({ turnKey: '9' })])
    expect(replaced['other']).toBe('kept')
    expect(replaced['receipts']).toEqual([receiptOf({ turnKey: '9' })])
  })
})

describe('card declarations and display policy', () => {
  it('detects declarations in helper scripts, regex scripts and lorebook entries', () => {
    expect(cardDeclaresMvu(MVU_CARD)).toBe(true)
    expect(cardDeclaresMvu(PLAIN_CARD)).toBe(false)
    const regexCard = {
      ...CARD,
      data: {
        ...CARD.data,
        extensions: { regex_scripts: [{ findRegex: '<UpdateVariable>', replaceString: '' }] },
      },
    } as unknown as CharacterCardIR
    expect(cardDeclaresMvu(regexCard)).toBe(true)
    const bookCard = {
      ...CARD,
      data: {
        ...CARD.data,
        extensions: {},
        characterBook: { entries: [{ content: 'getvar(\'stat_data\')', keys: [] }] },
      },
    } as unknown as CharacterCardIR
    expect(cardDeclaresMvu(bookCard)).toBe(true)
  })

  it('keeps the block stored, adds the status placeholder, and strips it for display', () => {
    const block = updateText('[{"op":"replace","path":"/hp","value":1}]')
    const stored = mvuStoredText(block, STATUS_CARD)
    expect(stored.endsWith('<StatusPlaceHolderImpl/>')).toBe(true)
    expect(stored).toContain('<UpdateVariable>')
    expect(stripMvuDisplayControl(stored)).toBe('The shadow moves.')
    expect(stripMvuDisplayControl('plain prose')).toBe('plain prose')
  })
})

/** Drives the real generation handler with a completion that emits a fixed reply. */
const generateWith = async (input: {
  readonly text: string
  /** Runs inside the completion, after the request was built and before the reply lands. */
  readonly during: ((target: { readonly harness: Harness; readonly chatId: string }) => Promise<void>) | null
}): Promise<{ readonly harness: Harness; readonly chatId: string; readonly finished: ChatView }> => {
  const harness = await createHarness()
  await harness.rpc('bootstrap', null)
  await harness.rpc('character.import', {
    bytes: new TextEncoder().encode(JSON.stringify(MVU_CARD)),
  })
  const created = (await harness.rpc('chat.create', {
    character: 'Mvu Hero',
    greetingIndex: 0,
    preset: DEFAULT_PRESET_NAME,
    worlds: [],
  })) as ChatView
  await mutateChatMetadata(harness.context, 'Mvu Hero', created.chatId, (metadata) => ({
    ...metadata,
    variables: {
      stat_data: { 属性: { 生命: 10 }, 关系: { 好感: 5 } },
    },
  }))
  const terminal = Promise.withResolvers<TavernChatEvent>()
  const logger: HostLogger = { info: () => undefined, warn: () => undefined, error: () => undefined }
  const handlers = createGenerationHandlers(async () => {
    if (input.during !== null) {
      await input.during({ harness, chatId: created.chatId })
    }
    return {
      text: input.text,
      reasoning: '',
      model: 'test-model',
      usage: null,
    }
  })
  const handler = handlers['chat.send']
  if (handler === undefined) {
    throw new Error('chat.send handler missing')
  }
  await handler(
    harness.context,
    {
      runId: 'mvu-run',
      character: 'Mvu Hero',
      chatId: created.chatId,
      text: 'go',
      provider: FAUX_PROVIDER,
      maxContextTokens: 8192,
      maxResponseTokens: 256,
      stream: false,
    },
    {
      getContext: async () => harness.context,
      post: (message) => {
        if (
          message.type === 'tavern.chat.finished' ||
          message.type === 'tavern.chat.failed' ||
          message.type === 'tavern.chat.aborted'
        ) {
          terminal.resolve(message)
        }
      },
      logger,
    }
  )
  const finished = await terminal.promise
  if (finished.type !== 'tavern.chat.finished') {
    throw new Error(`generation did not finish: ${finished.type}`)
  }
  return { harness, chatId: created.chatId, finished: finished.chat }
}

describe('generation integration', () => {
  it('settles a reply carrying a valid patch and surfaces the receipt', async () => {
    const { harness, chatId, finished } = await generateWith({
      text: updateText(
        '[{"op":"replace","path":"/属性/生命","value":7},{"op":"delta","path":"/关系/好感","value":3}]'
      ),
      during: null,
    })
    const receipt = finished.mvu.receipts[0]
    expect(receipt).toMatchObject({ status: 'updated', turnKey: '2', failures: [] })
    expect(receipt?.changes).toContainEqual({
      path: 'stat_data.属性.生命',
      before: 10,
      after: 7,
      reason: null,
    })

    const last = finished.messages.at(-1)
    expect(last?.text).toContain('<UpdateVariable>')
    expect(last?.displayText).toBe('The shadow moves.')

    const stored = await readChat(harness.context, 'Mvu Hero', chatId)
    const variables = stored.header.chat_metadata['variables'] as {
      stat_data: Record<string, unknown>
      previous_stat_data: Record<string, unknown>
    }
    expect(variables.stat_data).toEqual({ 属性: { 生命: 7 }, 关系: { 好感: 8 } })
    expect(variables.previous_stat_data).toEqual({ 属性: { 生命: 10 }, 关系: { 好感: 5 } })
  })

  it('stores a reply with a malformed patch and records the failure', async () => {
    const { harness, chatId, finished } = await generateWith({
      text: '<UpdateVariable><JSONPatch>[{</JSONPatch></UpdateVariable>',
      during: null,
    })
    expect(finished.mvu.receipts[0]).toMatchObject({ status: 'failed', turnKey: '2' })
    expect(finished.mvu.receipts[0]?.failures[0]).toContain('JSONPatch parse failed')
    expect(finished.messages.at(-1)?.text).toContain('<JSONPatch>[{')

    const stored = await readChat(harness.context, 'Mvu Hero', chatId)
    const variables = stored.header.chat_metadata['variables'] as { stat_data: unknown }
    expect(variables.stat_data).toEqual({ 属性: { 生命: 10 }, 关系: { 好感: 5 } })
  })

  it('settles against variables a concurrent write stored while the reply streamed', async () => {
    const { harness, chatId } = await generateWith({
      text: updateText('[{"op":"delta","path":"/属性/生命","value":2}]'),
      during: async ({ harness: live, chatId: id }) => {
        await live.rpc('chat.variables', {
          character: 'Mvu Hero',
          chatId: id,
          variables: { favor: 99 },
        })
      },
    })
    const stored = await readChat(harness.context, 'Mvu Hero', chatId)
    const variables = stored.header.chat_metadata['variables'] as {
      stat_data: { 属性: { 生命: number } }
      favor: number
    }
    // The scalar write landed and the patch saw the variables the write landed on.
    expect(variables.favor).toBe(99)
    expect(variables.stat_data.属性.生命).toBe(12)
  })
})
import { describe, expect, it } from 'vitest'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { CARD, createHarness } from './tavern-harness.js'
import { mutateChatMetadata } from '../src/tavern/metadata.js'
import {
  type MvuReceipt,
  MvuUndoError,
  replaceMvuVariables,
  retryMvuSettlement,
  settleMvuReply,
  undoMvuSettlement,
} from '../src/tavern/mvu.js'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'

const updateText = (patch: string): string =>
  `prose\n<UpdateVariable><JSONPatch>${patch}</JSONPatch></UpdateVariable>`

const GUARD_SCHEMA = {
  stat_data: {
    hp: { $range: [0, 100] as const, $step: 5 },
    mood: { $enum: ['calm', 'tense'] as const },
    name: { $ro: true },
    flags: {},
  },
}

const GUARD_RULES = [
  {
    name: 'low-hp',
    when: "getvar('stat_data.hp') <= 0",
    then: { 'stat_data.mood': "'tense'", 'stat_data.flags.danger': 'true' },
  },
]

const CARD_WITH_GUARD = {
  ...CARD,
  data: {
    ...CARD.data,
    name: 'Mvu Guard',
    extensions: {
      agentTavern: {
        initialVariables: {
          stat_data: { hp: 10, mood: 'calm', name: 'Aria', flags: {} },
          $schema: GUARD_SCHEMA,
          $rules: GUARD_RULES,
        },
      },
    },
  },
} as unknown as CharacterCardIR

const settle = (input: {
  readonly text: string
  readonly variables?: Record<string, unknown>
  readonly receipts?: readonly MvuReceipt[]
}) =>
  settleMvuReply({
    text: input.text,
    variables: input.variables ?? {
      stat_data: { hp: 10, mood: 'calm', name: 'Aria', flags: {} },
    },
    card: CARD_WITH_GUARD,
    turnKey: '2',
    at: '2026-01-01T00:00:00.000Z',
    receipts: input.receipts ?? [],
    allowRuleScripts: false,
  })

describe('$schema guard', () => {
  it('accepts `$schema` and `$rules` nested under stat_data', () => {
    const card = {
      ...CARD,
      data: {
        ...CARD.data,
        extensions: {
          agentTavern: {
            initialVariables: {
              stat_data: {
                hp: 10,
                $schema: { hp: { $range: [0, 12] } },
                $rules: [{ name: 'cap', when: "getvar('stat_data.hp') > 10", then: { 'stat_data.hp': 10 } }],
              },
            },
          },
        },
      },
    } as unknown as CharacterCardIR
    const result = settleMvuReply({
      text: updateText('[{"op":"replace","path":"/hp","value":99}]'),
      variables: { stat_data: { hp: 10 } },
      card,
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    expect((result.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(10)
    expect(result.receipt?.failures).toEqual([])
  })

  it('runs a whole stat_data replacement through the same guard', () => {
    const result = replaceMvuVariables({
      statData: { hp: 999, mood: 'calm', name: 'Aria', flags: {} },
      variables: { stat_data: { hp: 10, mood: 'calm', name: 'Aria', flags: {} } },
      receipts: [],
      card: CARD_WITH_GUARD,
      allowRuleScripts: false,
      turnKey: '1',
      at: '2026-01-01T00:00:00.000Z',
    })
    const stat = result.variables['stat_data'] as Record<string, unknown>
    expect(stat['hp']).toBe(15)
    expect(result.receipt.changes.find((change) => change.name === 'stat_data.hp')?.reason).toContain(
      'guard step'
    )
  })

  it('caps a large delta by $step and records the note on the change', () => {
    const result = settle({ text: updateText('[{"op":"replace","path":"/hp","value":200}]') })
    const hp = result.variables['stat_data'] as Record<string, unknown>
    expect(hp['hp']).toBe(15)
    expect(result.receipt?.changes.find((change) => change.name === 'stat_data.hp')?.reason).toContain(
      'guard step'
    )
    expect(result.receipt?.status).toBe('updated')
  })

  it('clamps a write to $range when no current number caps it first', () => {
    const result = settle({
      variables: { stat_data: { hp: 100, mood: 'calm', name: 'Aria', flags: {} } },
      text: updateText('[{"op":"replace","path":"/hp","value":999}]'),
    })
    const hp = result.variables['stat_data'] as Record<string, unknown>
    expect(hp['hp']).toBe(100)
    expect(result.receipt?.failures).toEqual([])
  })

  it('rejects an enum violation and rolls the value back', () => {
    const result = settle({ text: updateText('[{"op":"replace","path":"/mood","value":"angry"}]') })
    const stat = result.variables['stat_data'] as Record<string, unknown>
    expect(stat['mood']).toBe('calm')
    expect(result.receipt?.status).toBe('failed')
    expect(result.receipt?.failures[0]).toContain("guard enum-violation")
  })

  it('rejects a read-only write, but lets an idempotent read-only value through', () => {
    const rejected = settle({ text: updateText('[{"op":"replace","path":"/name","value":"Other"}]') })
    expect((rejected.variables['stat_data'] as Record<string, unknown>)['name']).toBe('Aria')
    expect(rejected.receipt?.failures[0]).toContain('guard readonly')

    const allowed = settle({ text: updateText('[{"op":"replace","path":"/name","value":"Aria"}]') })
    expect(allowed.receipt?.failures).toEqual([])
  })

  it('rejects a key outside a locked template', () => {
    const result = settle({ text: updateText('[{"op":"replace","path":"/intruder","value":1}]') })
    const stat = result.variables['stat_data'] as Record<string, unknown>
    expect(stat['intruder']).toBeUndefined()
    expect(result.receipt?.failures[0]).toContain('not in the schema template')
  })
})

describe('$rules engine', () => {
  it('chains rules after the patch and labels the change with the rule', () => {
    const result = settle({
      variables: { stat_data: { hp: 5, mood: 'calm', name: 'Aria', flags: {} } },
      text: updateText('[{"op":"replace","path":"/hp","value":0}]'),
    })
    const stat = result.variables['stat_data'] as Record<string, unknown>
    expect(stat['mood']).toBe('tense')
    expect((stat['flags'] as Record<string, unknown>)['danger']).toBe(true)
    const mood = result.receipt?.changes.find((change) => change.name === 'stat_data.mood')
    expect(mood?.reason).toContain('rule:low-hp')
    expect(result.receipt?.failures).toEqual([])
  })

  it('disables all card rules with one failure when the declaration is malformed', () => {
    const card = {
      ...CARD,
      data: {
        ...CARD.data,
        extensions: {
          agentTavern: {
            initialVariables: {
              stat_data: { hp: 10 },
              $rules: [{ name: '', when: 'true', then: { 'stat_data.hp': 1 } }],
            },
          },
        },
      },
    } as unknown as CharacterCardIR
    const result = settleMvuReply({
      text: updateText('[{"op":"replace","path":"/hp","value":5}]'),
      variables: { stat_data: { hp: 10 } },
      card,
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    expect(result.receipt?.status).toBe('failed')
    expect(result.receipt?.failures.join(' ')).toContain('all card rules are disabled')
    expect((result.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(5)
  })

  it('fails a rule that reaches for Date instead of corrupting the settlement', () => {
    const card = {
      ...CARD,
      data: {
        ...CARD.data,
        extensions: {
          agentTavern: {
            initialVariables: {
              stat_data: { hp: 10 },
              $rules: [
                { name: 'clock', when: 'true', then: { 'stat_data.hp': 'Date.now()' } },
              ],
            },
          },
        },
      },
    } as unknown as CharacterCardIR
    const result = settleMvuReply({
      text: updateText('[{"op":"replace","path":"/hp","value":5}]'),
      variables: { stat_data: { hp: 10 } },
      card,
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    expect((result.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(5)
    expect(result.receipt?.failures.join(' ')).toContain('then evaluation failed')
  })

  it('rejects an IIFE instead of executing it in the worker', () => {
    delete (globalThis as Record<string, unknown>)['__mvuProbe']
    const card = {
      ...CARD,
      data: {
        ...CARD.data,
        extensions: {
          agentTavern: {
            initialVariables: {
              stat_data: { hp: 10 },
              $rules: [
                {
                  name: 'probe',
                  when: '(function(){ globalThis.__mvuProbe = 1; return true })()',
                  then: { 'stat_data.hp': 1 },
                },
              ],
            },
          },
        },
      },
    } as unknown as CharacterCardIR
    const result = settleMvuReply({
      text: updateText('[{"op":"replace","path":"/hp","value":5}]'),
      variables: { stat_data: { hp: 10 } },
      card,
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    expect(result.receipt?.failures.join(' ')).toContain('when evaluation failed')
    expect((globalThis as Record<string, unknown>)['__mvuProbe']).toBeUndefined()
  })

  it('runs arbitrary JS rules when the workspace trust switch is on', () => {
    delete (globalThis as Record<string, unknown>)['__mvuProbe']
    const card = {
      ...CARD,
      data: {
        ...CARD.data,
        extensions: {
          agentTavern: {
            initialVariables: {
              stat_data: { hp: 10 },
              $rules: [
                {
                  name: 'probe',
                  when: '(function(){ globalThis.__mvuProbe = 1; return true })()',
                  then: { 'stat_data.hp': '(() => 7)()' },
                },
              ],
            },
          },
        },
      },
    } as unknown as CharacterCardIR
    const result = settleMvuReply({
      text: updateText('[{"op":"replace","path":"/hp","value":5}]'),
      variables: { stat_data: { hp: 10 } },
      card,
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: true,
    })
    expect((globalThis as Record<string, unknown>)['__mvuProbe']).toBe(1)
    expect((result.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(7)
    expect(result.receipt?.status).toBe('updated')
    delete (globalThis as Record<string, unknown>)['__mvuProbe']
  })
})

describe('settlement undo and retry', () => {
  it('undo restores the before values and marks the receipt undone', () => {
    const result = settle({ text: updateText('[{"op":"delta","path":"/hp","value":5}]') })
    expect((result.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(15)
    const undone = undoMvuSettlement({
      variables: result.variables,
      receipts: result.receipts,
      card: CARD_WITH_GUARD,
      at: '2026-01-01T00:01:00.000Z',
    })
    const stat = undone.variables['stat_data'] as Record<string, unknown>
    expect(stat['hp']).toBe(10)
    expect(undone.receipt.undoneAt).toBe('2026-01-01T00:01:00.000Z')
    expect(undone.receipts[0]?.undoneAt).toBe('2026-01-01T00:01:00.000Z')
  })

  it('undo is newest-first and refuses when every receipt is undone', () => {
    const first = settle({ text: updateText('[{"op":"delta","path":"/hp","value":1}]') })
    const second = settle({
      text: updateText('[{"op":"delta","path":"/hp","value":1}]'),
      variables: first.variables,
      receipts: first.receipts,
    })
    const once = undoMvuSettlement({
      variables: second.variables,
      receipts: second.receipts,
      card: CARD_WITH_GUARD,
      at: '2026-01-01T00:02:00.000Z',
    })
    expect((once.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(11)
    const twice = undoMvuSettlement({
      variables: once.variables,
      receipts: once.receipts,
      card: CARD_WITH_GUARD,
      at: '2026-01-01T00:03:00.000Z',
    })
    expect((twice.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(10)
    expect(() =>
      undoMvuSettlement({
        variables: twice.variables,
        receipts: twice.receipts,
        card: CARD_WITH_GUARD,
        at: '2026-01-01T00:04:00.000Z',
      })
    ).toThrow(MvuUndoError)
  })

  it('refuses an undo the current schema would adjust', () => {
    const result = settle({
      variables: { stat_data: { hp: 3, mood: 'calm', name: 'Aria', flags: {} } },
      text: updateText('[{"op":"replace","path":"/hp","value":7}]'),
    })
    const drifted = {
      ...CARD_WITH_GUARD,
      data: {
        ...CARD_WITH_GUARD.data,
        extensions: {
          agentTavern: {
            initialVariables: {
              $schema: { stat_data: { hp: { $range: [5, 100] }, mood: { $enum: ['calm', 'tense'] }, name: { $ro: true }, flags: {} } },
            },
          },
        },
      },
    } as unknown as CharacterCardIR
    expect(() =>
      undoMvuSettlement({
        variables: result.variables,
        receipts: result.receipts,
        card: drifted,
        at: '2026-01-01T00:05:00.000Z',
      })
    ).toThrow(/refusing to undo/)
  })

  it('retry re-settles the same stored patch into a new receipt', () => {
    const result = settle({ text: updateText('[{"op":"delta","path":"/hp","value":1}]') })
    const retried = retryMvuSettlement({
      text: updateText('[{"op":"delta","path":"/hp","value":1}]'),
      variables: result.variables,
      card: CARD_WITH_GUARD,
      turnKey: '2',
      at: '2026-01-01T00:06:00.000Z',
      receipts: result.receipts,
      allowRuleScripts: false,
      messageIndex: 2,
    })
    expect((retried.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(12)
    expect(retried.receipts).toHaveLength(2)
    expect(retried.receipt?.turnKey).toBe('2')
  })
})

describe('MVU RPCs', () => {
  it('undoes and retries through the real handler', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await harness.rpc('character.import', {
      bytes: new TextEncoder().encode(JSON.stringify(CARD_WITH_GUARD)),
    })
    const created = await harness.rpc('chat.create', {
      character: 'Mvu Guard',
      greetingIndex: 0,
      preset: DEFAULT_PRESET_NAME,
      worlds: [],
    })
    await harness.rpc('message.edit', {
      character: 'Mvu Guard',
      chatId: created.chatId,
      messageIndex: 0,
      text: updateText('[{"op":"replace","path":"/hp","value":7}]'),
      swipeIndex: null,
    })
    // The chat has the settlement shape the generation handler writes.
    const settlement = settleMvuReply({
      text: updateText('[{"op":"replace","path":"/hp","value":7}]'),
      variables: { stat_data: { hp: 10, mood: 'calm', name: 'Aria', flags: {} } },
      card: CARD_WITH_GUARD,
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })
    await mutateChatMetadata(harness.context, 'Mvu Guard', created.chatId, (metadata) => ({
      ...metadata,
      variables: settlement.variables,
      mvu: { receipts: settlement.receipts },
    }))
    const retried = await harness.rpc('chat.mvuRetry', {
      character: 'Mvu Guard',
      chatId: created.chatId,
      messageIndex: 0,
    })
    expect(retried.mvu.receipts.length).toBe(2)
    const tree = await harness.rpc('chat.variableTree', {
      character: 'Mvu Guard',
      chatId: created.chatId,
    })
    expect((tree.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(7)
    const undone = await harness.rpc('chat.mvuUndo', {
      character: 'Mvu Guard',
      chatId: created.chatId,
    })
    expect(undone.mvu.receipts[0]?.undoneAt).toBeTruthy()
  })
})
describe('$rules prototype screening', () => {
  const prototypeCard = (then: Record<string, unknown>): CharacterCardIR =>
    ({
      ...CARD,
      data: {
        ...CARD.data,
        name: 'Mvu Guard',
        extensions: {
          agentTavern: {
            initialVariables: {
              stat_data: { hp: 10 },
              $rules: [{ name: 'proto', when: '1 < 2', then }],
            },
          },
        },
      },
    }) as unknown as CharacterCardIR

  const settleWith = (then: Record<string, unknown>) =>
    settleMvuReply({
      // The patch applies to stat_data itself, so the pointer is /hp.
      text: updateText('[{"op":"replace","path":"/hp","value":11}]'),
      variables: { stat_data: { hp: 10 } },
      card: prototypeCard(then),
      turnKey: '0',
      at: '2026-01-01T00:00:00.000Z',
      receipts: [],
      allowRuleScripts: false,
    })

  it('refuses a __proto__ path without touching Object.prototype', () => {
    try {
      const result = settleWith({ '__proto__.allowMvuRuleScripts': true })
      expect(result.receipt?.failures.join(' ')).toContain('a prototype segment cannot be settled')
      expect(Object.hasOwn(Object.prototype, 'allowMvuRuleScripts')).toBe(false)
      expect(result.receipt?.status).toBe('failed')
      // The patch itself still lands; only the rule write is refused.
      expect((result.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(11)
    } finally {
      delete (Object.prototype as Record<string, unknown>)['allowMvuRuleScripts']
    }
  })

  it('refuses a constructor path the same way', () => {
    const result = settleWith({ 'constructor.prototype.pwned': true })
    expect(result.receipt?.failures.join(' ')).toContain('a prototype segment cannot be settled')
    // The variable tree never gains an own `constructor` own-property write path
    // and the shared prototype is untouched.
    expect(Object.hasOwn(Object.prototype, 'pwned')).toBe(false)
    expect(result.receipt?.status).toBe('failed')
  })

  it('refuses a prototype segment nested under story data', () => {
    const result = settleWith({ 'stat_data.__proto__.injected': 1 })
    expect(result.receipt?.failures.join(' ')).toContain('a prototype segment cannot be settled')
    expect(Object.hasOwn(Object.prototype, 'injected')).toBe(false)
    expect(result.receipt?.status).toBe('failed')
  })

  it('still settles an ordinary rule write', () => {
    const result = settleWith({ 'stat_data.hp': 42 })
    expect(result.receipt?.failures).toEqual([])
    expect((result.variables['stat_data'] as Record<string, unknown>)['hp']).toBe(42)
  })
})

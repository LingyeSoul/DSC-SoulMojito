import { describe, expect, it } from 'vitest'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { collectRequestWorlds } from '../src/tavern/request/worlds.js'
import { readTavernState } from '../src/tavern/state.js'
import { readCharacter } from '../src/tavern/store.js'
import { createHarness, type Harness } from './tavern-harness.js'

const encoder = new TextEncoder()

const regexScript = (patch: {
  readonly id: string
  readonly scriptName: string
  readonly findRegex: string
  readonly replaceString: string
}) => ({
  id: patch.id,
  scriptName: patch.scriptName,
  findRegex: patch.findRegex,
  replaceString: patch.replaceString,
  trimStrings: [],
  placement: [2],
  disabled: false,
  markdownOnly: false,
  promptOnly: false,
  runOnEdit: false,
  substituteRegex: false,
  minDepth: null,
  maxDepth: null,
})

const embeddedBook = {
  name: 'Embedded Lore',
  entries: [
    {
      keys: ['harbor'],
      content: 'The harbor is fogged in before dawn.',
      enabled: true,
      insertion_order: 10,
    },
  ],
}

interface CardExtras {
  readonly character_book?: unknown
  readonly extensions?: Readonly<Record<string, unknown>>
}

const card = (name: string, extras: CardExtras = {}) => ({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name,
    description: `${name} for the asset import tests.`,
    personality: '',
    scenario: '',
    first_mes: 'Hello.',
    alternate_greetings: [],
    mes_example: '',
    creator: 'fixture',
    tags: [],
    ...extras,
  },
})

const importCard = async (harness: Harness, source: unknown) =>
  harness.rpc('character.import', {
    bytes: encoder.encode(JSON.stringify(source)),
  })

const regexEntry = async (harness: Harness, scriptName: string) =>
  (await harness.rpc('regex.list', { character: null })).find(
    (entry) => entry.script.scriptName === scriptName
  )

describe('asset import brings embedded assets and their auto toggles', () => {
  it('materializes the character book and card regex with a character owner', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await importCard(
      harness,
      card('Owned Hero', {
        character_book: embeddedBook,
        extensions: {
          regex_scripts: [
            regexScript({
              id: 'card-regex',
              scriptName: 'Card Strip',
              findRegex: '\\*[^*]+\\*',
              replaceString: '',
            }),
          ],
        },
      })
    )
    await importCard(harness, card('Bystander'))

    const worlds = await harness.rpc('world.list', null)
    expect(worlds.map((world) => world.name)).toContain('Embedded Lore')
    const world = await harness.rpc('world.read', { name: 'Embedded Lore' })
    expect(world.entries[0]?.content).toBe('The harbor is fogged in before dawn.')

    const all = await regexEntry(harness, 'Card Strip')
    expect(all?.owner).toEqual({ kind: 'character', name: 'Owned Hero' })
    expect(all?.active).toBe(true)

    const heroScripts = await harness.rpc('regex.list', { character: 'Owned Hero' })
    expect(heroScripts.some((entry) => entry.script.scriptName === 'Card Strip')).toBe(true)
    const bystanderScripts = await harness.rpc('regex.list', { character: 'Bystander' })
    expect(bystanderScripts.some((entry) => entry.script.scriptName === 'Card Strip')).toBe(false)

    await harness.rpc('settings.update', { patch: { activeCharacter: 'Bystander' } })
    const afterSwitch = await regexEntry(harness, 'Card Strip')
    expect(afterSwitch?.active).toBe(false)
  })

  it('materializes preset regex and follows the active preset', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await harness.rpc('preset.import', {
      name: 'Owned Preset',
      json: {
        extensions: {
          regex_scripts: [
            regexScript({
              id: 'preset-regex',
              scriptName: 'Preset Strip',
              findRegex: '\\[\\[.*?\\]\\]',
              replaceString: '',
            }),
          ],
        },
      },
    })
    await importCard(harness, card('Preset Hero'))

    const stored = await regexEntry(harness, 'Preset Strip')
    expect(stored?.owner).toEqual({ kind: 'preset', name: 'Owned Preset' })
    expect(stored?.active).toBe(false)

    await harness.rpc('settings.update', { patch: { activePreset: 'Owned Preset' } })
    expect((await regexEntry(harness, 'Preset Strip'))?.active).toBe(true)
    const withPreset = await harness.rpc('regex.list', { character: 'Preset Hero' })
    expect(withPreset.some((entry) => entry.script.scriptName === 'Preset Strip')).toBe(true)

    await harness.rpc('settings.update', { patch: { activePreset: DEFAULT_PRESET_NAME } })
    expect((await regexEntry(harness, 'Preset Strip'))?.active).toBe(false)
    const withoutPreset = await harness.rpc('regex.list', { character: 'Preset Hero' })
    expect(withoutPreset.some((entry) => entry.script.scriptName === 'Preset Strip')).toBe(false)
  })

  it('keeps same-name scripts of two cards apart and applies each card its own', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await importCard(
      harness,
      card('Card A', {
        extensions: {
          regex_scripts: [
            regexScript({
              id: 'shared-a',
              scriptName: 'Shared Strip',
              findRegex: 'alpha',
              replaceString: 'A',
            }),
          ],
        },
      })
    )
    await importCard(
      harness,
      card('Card B', {
        extensions: {
          regex_scripts: [
            regexScript({
              id: 'shared-b',
              scriptName: 'Shared Strip',
              findRegex: 'beta',
              replaceString: 'B',
            }),
          ],
        },
      })
    )

    const shared = (await harness.rpc('regex.list', { character: null })).filter(
      (entry) => entry.script.scriptName === 'Shared Strip'
    )
    expect(shared).toHaveLength(2)
    expect(shared.map((entry) => entry.owner?.name).sort()).toEqual(['Card A', 'Card B'])

    const cardA = await harness.rpc('regex.list', { character: 'Card A' })
    const aScript = cardA.find((entry) => entry.script.scriptName === 'Shared Strip')
    expect(aScript?.script.replaceString).toBe('A')
    const cardB = await harness.rpc('regex.list', { character: 'Card B' })
    const bScript = cardB.find((entry) => entry.script.scriptName === 'Shared Strip')
    expect(bScript?.script.replaceString).toBe('B')
  })

  it('follows the card-linked world and stops it without falling back to the embedded book', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await importCard(harness, card('World Hero', { character_book: embeddedBook }))

    const { card: imported } = await readCharacter(harness.context, 'World Hero')
    const firstState = await readTavernState(harness.context)
    const first = await collectRequestWorlds(harness.context, firstState, imported, {})
    expect(first.names).toEqual(['Embedded Lore'])
    expect(first.embeddedBook).toBe(false)

    await harness.rpc('settings.update', {
      patch: { disabledAutoWorlds: ['Embedded Lore'] },
    })
    const secondState = await readTavernState(harness.context)
    const second = await collectRequestWorlds(harness.context, secondState, imported, {})
    expect(second.names).toEqual([])
    expect(second.embeddedBook).toBe(false)
  })

  it('does not leave the previous card linked world in the manual selection', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await importCard(harness, card('World Hero', { character_book: embeddedBook }))
    await importCard(harness, card('Bystander'))
    await harness.rpc('settings.update', { patch: { activeWorlds: ['Embedded Lore'] } })

    const settings = await harness.rpc('settings.update', { patch: { activeCharacter: 'Bystander' } })
    expect(settings.activeWorlds).toEqual([])
  })

  it('keeps ownership and allows same-name scripts when the library saves the table', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await importCard(
      harness,
      card('Card A', {
        extensions: {
          regex_scripts: [
            regexScript({ id: 'shared-a', scriptName: 'Shared Strip', findRegex: 'alpha', replaceString: 'A' }),
          ],
        },
      })
    )
    await importCard(
      harness,
      card('Card B', {
        extensions: {
          regex_scripts: [
            regexScript({ id: 'shared-b', scriptName: 'Shared Strip', findRegex: 'beta', replaceString: 'B' }),
          ],
        },
      })
    )

    const stored = (await harness.rpc('regex.list', { character: null })).filter(
      (entry) => entry.script.scriptName === 'Shared Strip'
    )
    const edited = stored.map((entry) =>
      entry.owner?.name === 'Card B'
        ? { ...entry.script, replaceString: 'B edited' }
        : entry.script
    )
    await harness.rpc('regex.save', { scripts: edited })

    const after = (await harness.rpc('regex.list', { character: null })).filter(
      (entry) => entry.script.scriptName === 'Shared Strip'
    )
    expect(after.map((entry) => entry.owner?.name).sort()).toEqual(['Card A', 'Card B'])
    expect(
      after.find((entry) => entry.owner?.name === 'Card B')?.script.replaceString
    ).toBe('B edited')
  })

  it('refreshes an embedded world and a preset-owned script on re-import', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await importCard(harness, card('World Hero', { character_book: embeddedBook }))

    const world = await harness.rpc('world.read', { name: 'Embedded Lore' })
    await harness.rpc('world.update', {
      name: 'Embedded Lore',
      entries: world.entries.map((entry) => ({ ...entry, content: 'Edited locally.' })),
    })
    expect((await harness.rpc('world.read', { name: 'Embedded Lore' })).entries[0]?.content).toBe(
      'Edited locally.'
    )
    await importCard(harness, card('World Hero', { character_book: embeddedBook }))
    expect((await harness.rpc('world.read', { name: 'Embedded Lore' })).entries[0]?.content).toBe(
      'The harbor is fogged in before dawn.'
    )

    const preset = (replaceString: string) => ({
      extensions: {
        regex_scripts: [
          regexScript({
            id: 'preset-refresh',
            scriptName: 'Preset Refresh',
            findRegex: 'epsilon',
            replaceString,
          }),
        ],
      },
    })
    await harness.rpc('preset.import', { name: 'Refresh Preset', json: preset('old') })
    await harness.rpc('preset.import', { name: 'Refresh Preset', json: preset('new') })
    const refreshed = (await harness.rpc('regex.list', { character: null })).filter(
      (entry) => entry.script.scriptName === 'Preset Refresh'
    )
    expect(refreshed).toHaveLength(1)
    expect(refreshed[0]?.script.replaceString).toBe('new')
    expect(refreshed[0]?.owner).toEqual({ kind: 'preset', name: 'Refresh Preset' })
  })

  it('attaches an old unowned script to the card that still embeds its body', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    const legacy = regexScript({
      id: 'legacy-regex',
      scriptName: 'Legacy Strip',
      findRegex: 'delta',
      replaceString: '',
    })
    await harness.context.writer.write(
      'dsc/characters/Legacy Hero.json',
      encoder.encode(
        JSON.stringify(
          card('Legacy Hero', {
            extensions: { regex_scripts: [legacy] },
          })
        )
      )
    )
    await harness.context.writer.write(
      'dsc/regex-scripts.json',
      encoder.encode(JSON.stringify([legacy]))
    )

    expect((await regexEntry(harness, 'Legacy Strip'))?.owner).toEqual({
      kind: 'character',
      name: 'Legacy Hero',
    })
  })

  it('moves and removes card regex ownership with the card lifecycle', async () => {
    const harness = await createHarness()
    await harness.rpc('bootstrap', null)
    await importCard(
      harness,
      card('Lifecycle Hero', {
        extensions: {
          regex_scripts: [
            regexScript({
              id: 'lifecycle-regex',
              scriptName: 'Lifecycle Strip',
              findRegex: 'gamma',
              replaceString: '',
            }),
          ],
        },
      })
    )

    const view = await harness.rpc('character.read', { name: 'Lifecycle Hero' })
    await harness.rpc('character.update', {
      name: 'Lifecycle Hero',
      card: { ...view.card, name: 'Renamed Hero' },
    })
    expect((await regexEntry(harness, 'Lifecycle Strip'))?.owner?.name).toBe('Renamed Hero')

    await harness.rpc('character.delete', { name: 'Renamed Hero' })
    expect(await regexEntry(harness, 'Lifecycle Strip')).toBeUndefined()
  })
})
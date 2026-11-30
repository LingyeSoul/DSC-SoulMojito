import { describe, expect, it } from 'vitest'
import type { RegexScriptView, WorldEntry } from '@dsc/contracts'
import { DEFAULT_PRESET_NAME } from '../src/tavern/default-preset.js'
import { CARD, createHarness } from './tavern-harness.js'

/** A world entry with every declared field, in the ST defaults; `patch` overrides what a test cares about. */
const worldEntry = (patch: Partial<WorldEntry> = {}): WorldEntry => ({
  uid: 0,
  key: [],
  keysecondary: [],
  comment: '',
  content: '',
  constant: false,
  vectorized: false,
  selective: false,
  selectiveLogic: 0,
  addMemo: true,
  order: 100,
  position: 0,
  disable: false,
  ignoreBudget: false,
  excludeRecursion: false,
  preventRecursion: false,
  delayUntilRecursion: 0,
  probability: 100,
  useProbability: true,
  depth: 4,
  outletName: '',
  group: '',
  groupOverride: false,
  groupWeight: 100,
  scanDepth: null,
  caseSensitive: null,
  matchWholeWords: null,
  useGroupScoring: null,
  automationId: '',
  role: 0,
  sticky: null,
  cooldown: null,
  delay: null,
  triggers: [],
  matchPersonaDescription: false,
  matchCharacterDescription: false,
  matchCharacterPersonality: false,
  matchCharacterDepthPrompt: false,
  matchScenario: false,
  matchCreatorNotes: false,
  extra: {},
  ...patch,
})

const regexScript = (patch: Partial<RegexScriptView> = {}): RegexScriptView => ({
  id: 'regex-1',
  scriptName: 'Strip stage directions',
  findRegex: '\\*[^*\\n]+\\*',
  replaceString: '',
  trimStrings: [],
  placement: [2],
  disabled: false,
  markdownOnly: true,
  promptOnly: false,
  runOnEdit: true,
  substituteRegex: false,
  minDepth: null,
  maxDepth: null,
  extra: {},
  ...patch,
})

/** A fresh harness whose workspace went through `bootstrap`, as the page always does before anything else. */
const bootstrapped = async () => {
  const harness = await createHarness()
  await harness.rpc('bootstrap', null)
  return harness
}

describe('library assets over RPC', () => {
  it('creates, updates, renames and deletes a world, keeping entry uids stable', async () => {
    const { rpc } = await createHarness()

    const created = await rpc('world.create', { name: 'Harbor' })
    expect(created.entries).toEqual([])

    const updated = await rpc('world.update', {
      name: 'Harbor',
      entries: [worldEntry({ key: ['dock'], content: 'The dock is empty at night.' })],
    })
    const first = updated.entries[0]
    if (first === undefined) {
      throw new Error('world.update returned no entry')
    }
    expect(first.content).toBe('The dock is empty at night.')
    expect(first.uid).toBeTypeOf('number')

    const kept = await rpc('world.update', {
      name: 'Harbor',
      entries: [
        worldEntry({ uid: first.uid, key: ['dock'], content: 'The dock is empty at night.' }),
        worldEntry({ key: ['tavern'], content: 'The tavern never closes.' }),
      ],
    })
    // A stored entry keeps its uid; a new one receives the next free uid.
    expect(kept.entries.map((entry) => entry.uid)).toEqual([first.uid, first.uid + 1])

    expect(await rpc('world.list', null)).toEqual([expect.objectContaining({ name: 'Harbor', entryCount: 2 })])

    const renamed = await rpc('world.rename', { name: 'Harbor', next: 'Night Harbor' })
    expect(renamed.name).toBe('Night Harbor')
    expect((await rpc('world.list', null)).map((world) => world.name)).toEqual(['Night Harbor'])
    expect((await rpc('world.read', { name: 'Night Harbor' })).entries).toHaveLength(2)

    await rpc('world.delete', { name: 'Night Harbor' })
    expect(await rpc('world.list', null)).toEqual([])
  })

  it('refuses a duplicate world name instead of overwriting', async () => {
    const { rpc } = await createHarness()
    await rpc('world.create', { name: 'Harbor' })
    await expect(rpc('world.create', { name: 'Harbor' })).rejects.toThrow(/already exists/)
  })

  it('imports an ST world file and exports it back in the ST shape', async () => {
    const { rpc } = await createHarness()
    const imported = await rpc('world.import', {
      name: 'Imported',
      json: {
        entries: {
          0: {
            uid: 0,
            key: ['harbor'],
            keysecondary: [],
            comment: 'Harbor',
            content: 'Fog rolls in from the sea.',
            constant: false,
            selective: true,
            order: 100,
            position: 0,
            disable: false,
            probability: 100,
            useProbability: true,
            depth: 4,
          },
        },
      },
    })
    expect(imported.entries.map((entry) => entry.content)).toEqual(['Fog rolls in from the sea.'])

    const exported = await rpc('world.export', { name: 'Imported' })
    expect(exported.fileName).toBe('Imported.json')
    const entries = exported.json['entries']
    if (typeof entries !== 'object' || entries === null) {
      throw new Error('world.export returned no entries object')
    }
    expect(entries).toHaveProperty(['0', 'content'], 'Fog rolls in from the sea.')
  })

  it('round-trips a preset through update and duplicate, and renames it without breaking the active setting', async () => {
    const { rpc } = await bootstrapped()
    expect((await rpc('preset.list', null)).map((preset) => preset.name)).toContain(DEFAULT_PRESET_NAME)

    const detail = await rpc('preset.read', { name: DEFAULT_PRESET_NAME })
    const updated = await rpc('preset.update', {
      name: DEFAULT_PRESET_NAME,
      body: {
        prompts: detail.prompts,
        promptOrder: detail.promptOrder,
        sampler: { ...detail.sampler, temperature: 0.35, maxResponseTokens: 222 },
      },
    })
    expect(updated.sampler.temperature).toBe(0.35)
    expect(updated.sampler.maxResponseTokens).toBe(222)

    const copy = await rpc('preset.duplicate', { name: DEFAULT_PRESET_NAME })
    expect(copy.name).not.toBe(DEFAULT_PRESET_NAME)
    expect((await rpc('preset.list', null)).map((preset) => preset.name)).toContain(copy.name)

    await rpc('settings.update', { patch: { activePreset: copy.name } })
    const renamedTo = `${copy.name} renamed`
    await rpc('preset.rename', { name: copy.name, next: renamedTo })
    // Renaming follows the active setting so no chat is left pointing at a preset that no longer exists.
    expect((await rpc('settings.read', null)).activePreset).toBe(renamedTo)

    const exported = await rpc('preset.export', { name: renamedTo })
    expect(exported.json).toHaveProperty('temperature', 0.35)

    await rpc('preset.delete', { name: renamedTo })
    expect((await rpc('settings.read', null)).activePreset).toBe('')
  })

  it('drops a preset seed on import and export instead of carrying it', async () => {
    const { rpc } = await createHarness()
    const json = {
      prompts: [{ name: 'Main', identifier: 'main', role: 'system', content: 'Stay in character.' }],
      prompt_order: [],
      temperature: 0.7,
      seed: -1,
    }
    await rpc('preset.import', { name: 'Seeded', json })

    const detail = await rpc('preset.read', { name: 'Seeded' })
    expect(detail.sampler.temperature).toBe(0.7)
    expect(detail.sampler.extra).not.toHaveProperty('seed')

    const exported = await rpc('preset.export', { name: 'Seeded' })
    expect(exported.json).not.toHaveProperty('seed')
  })

  it('reads a preset whose prompt uses the Gemini "model" role', async () => {
    const { rpc } = await createHarness()
    const json = {
      prompts: [{ name: 'Reply', identifier: 'reply', role: 'model', content: 'Reply as {{char}}.' }],
      prompt_order: [],
    }
    await rpc('preset.import', { name: 'Gemini', json })

    const detail = await rpc('preset.read', { name: 'Gemini' })
    expect(detail.prompts).toHaveLength(1)
    expect(detail.prompts[0]?.role).toBe('assistant')
    expect(detail.prompts[0]?.content).toBe('Reply as {{char}}.')
  })

  it('manages personas and reports the active one in the settings', async () => {
    const { rpc } = await createHarness()
    const created = await rpc('persona.create', {
      input: { name: 'Wanderer', description: 'A traveller with a worn coat.', position: 0, depth: null, role: 0, title: null },
    })
    expect(created.name).toBe('Wanderer')

    const updated = await rpc('persona.update', {
      name: 'Wanderer',
      input: { name: 'Wanderer', description: 'A traveller with a red coat.', position: 4, depth: 2, role: 0, title: null },
    })
    expect(updated.description).toBe('A traveller with a red coat.')
    expect(updated.position).toBe(4)

    await rpc('persona.activate', { name: 'Wanderer' })
    expect((await rpc('settings.read', null)).activePersona).toBe('Wanderer')

    expect((await rpc('persona.list', null)).map((persona) => persona.name)).toEqual(['Wanderer'])

    await rpc('persona.delete', { name: 'Wanderer' })
    expect(await rpc('persona.list', null)).toEqual([])
    expect((await rpc('settings.read', null)).activePersona).toBe('')
  })

  it('saves, lists and exports global regex scripts', async () => {
    const { rpc } = await createHarness()
    const saved = await rpc('regex.save', { scripts: [regexScript()] })
    expect(saved.map((entry) => entry.script.scriptName)).toEqual(['Strip stage directions'])

    const listed = await rpc('regex.list', { character: null })
    expect(listed[0]?.script.findRegex).toBe('\\*[^*\\n]+\\*')
    expect(listed[0]?.sourceName).toBeNull()

    const exported = await rpc('regex.export', null)
    expect(exported.json).toHaveLength(1)
  })

  it('rejects a world entry that is missing a required field', async () => {
    const { rpc } = await createHarness()
    await rpc('world.create', { name: 'Broken' })
    const { content: _dropped, ...incomplete } = worldEntry({ key: ['dock'] })
    await expect(
      rpc('world.update', { name: 'Broken', entries: [incomplete as unknown as WorldEntry] })
    ).rejects.toThrow(/entries\[0\]\.content/)
  })

  it('rejects a settings patch that is out of range', async () => {
    const { rpc } = await createHarness()
    await expect(rpc('settings.update', { patch: { defaultContextTokens: 4 } })).rejects.toThrow(
      /defaultContextTokens/
    )
    const settings = await rpc('settings.read', null)
    await expect(
      rpc('settings.update', {
        patch: { agentMode: { ...settings.agentMode, historyRounds: 501 } },
      })
    ).rejects.toThrow(/historyRounds/)
    expect((await rpc('settings.read', null)).defaultContextTokens).toBeGreaterThan(4)
    expect((await rpc('settings.read', null)).agentMode.historyRounds).toBe(0)
  })

  it('imports a character, keeps its original snapshot and follows favorites into the settings', async () => {
    const { rpc } = await createHarness()
    await rpc('character.import', { bytes: new TextEncoder().encode(JSON.stringify(CARD)) })
    expect((await rpc('character.list', null)).map((character) => character.name)).toEqual([CARD.data.name])

    const view = await rpc('character.read', { name: CARD.data.name })
    expect(view.card.alternateGreetings).toEqual(['Second opening.'])
    // The imported bytes are kept as they arrived, so the card can be restored after edits.
    expect(view.hasOriginal).toBe(true)

    const favorited = await rpc('character.favorite', { name: CARD.data.name, favorite: true })
    expect(favorited.favorite).toBe(true)
    expect((await rpc('settings.read', null)).characterFavorites).toEqual([CARD.data.name])
  })

  it('saves quick reply sets into the settings file and reads them back', async () => {
    const { rpc } = await createHarness()
    await rpc('quickReplies.save', {
      sets: [{ id: 'set-1', name: 'Dice', enabled: true, isGlobal: true, automationId: '', commands: ['/echo 4'] }],
    })
    expect(await rpc('quickReplies.list', null)).toEqual([
      { id: 'set-1', name: 'Dice', enabled: true, isGlobal: true, automationId: '', commands: ['/echo 4'] },
    ])
  })

  it('persists global and per-script variable tables', async () => {
    const { rpc } = await createHarness()
    const global = await rpc('script.variables.replace', {
      scriptId: null,
      variables: { hp: 12, name: 'Aria' },
    })
    expect(global.variables).toEqual({ hp: 12, name: 'Aria' })
    const local = await rpc('script.variables.replace', {
      scriptId: 'script-1',
      variables: { seen: true },
    })
    expect(local.variables).toEqual({ seen: true })
    expect(await rpc('script.variables', null)).toEqual({
      globals: { hp: 12, name: 'Aria' },
      locals: { 'script-1': { seen: true } },
    })
    // Runtime validation is the behavior under test, so the shape is cast past the contract.
    const invalid = { bad: { nested: true } } as unknown as Readonly<Record<string, string>>
    await expect(
      rpc('script.variables.replace', { scriptId: null, variables: invalid })
    ).rejects.toThrow(/variables\.bad/)
  })

  it('writes and patches a card script tree without disturbing the rest of the card', async () => {
    const { rpc } = await createHarness()
    await rpc('character.import', { bytes: new TextEncoder().encode(JSON.stringify(CARD)) })
    const scripts = [
      {
        type: 'folder',
        id: 'folder-1',
        name: 'Folder',
        scripts: [{ type: 'script', id: 'one', name: 'One', content: 'console.log(1)' }],
      },
    ]
    const put = await rpc('character.scripts.put', { name: CARD.data.name, scripts })
    expect(put.scripts).toEqual(scripts)

    const patched = await rpc('character.scripts.patch', {
      name: CARD.data.name,
      scriptId: 'one',
      patch: { info: 'edited', button: { buttons: [{ name: 'Go' }] } },
    })
    const folder = patched.scripts[0] as {
      scripts: readonly { id: string; info: string; button: { buttons: { name: string }[] } }[]
    }
    expect(folder.scripts[0]).toMatchObject({
      id: 'one',
      info: 'edited',
      button: { buttons: [{ name: 'Go' }] },
    })

    const raw = await rpc('character.raw', { name: CARD.data.name })
    const data = raw.json['data'] as {
      first_mes: string
      extensions: { tavern_helper: { scripts: unknown[] } }
    }
    expect(data.first_mes).toBe(CARD.data.first_mes)
    expect(data.extensions.tavern_helper.scripts).toEqual(patched.scripts)

    await expect(
      rpc('character.scripts.patch', { name: CARD.data.name, scriptId: 'missing', patch: { info: '' } })
    ).rejects.toThrow(/no script with id/)
  })

  it('creates, patches and deletes a JSR-shaped character asset', async () => {
    const { rpc } = await createHarness()
    const created = await rpc('character.createFromSt', {
      name: 'JSR Hero.png',
      character: {
        description: 'Created from the JSR bridge.',
        first_messages: ['First JSR greeting.', 'Second JSR greeting.'],
        version: '3.1',
        creator: 'jsr',
        creator_notes: 'Synthetic.',
        extensions: {
          tavern_helper: {
            scripts: [{ type: 'script', id: 'jsr-script', name: 'JSR', content: 'void 0' }],
            variables: { hp: 5, nested: { mood: 'calm' } },
          },
          custom: { flag: true },
        },
      },
      avatar: Uint8Array.from(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64'
        )
      ),
    })
    expect(created.created).toBe(true)
    expect((await rpc('character.avatar', { name: 'JSR Hero' })).bytes.length).toBeGreaterThan(0)

    const raw = await rpc('character.raw', { name: 'JSR Hero' })
    const data = raw.json['data'] as {
      name: string
      description: string
      first_mes: string
      alternate_greetings: string[]
      character_version: string
      extensions: {
        tavern_helper: { scripts: unknown[]; variables: unknown }
        custom: { flag: boolean }
      }
    }
    expect(data.name).toBe('JSR Hero')
    expect(data.description).toBe('Created from the JSR bridge.')
    expect(data.first_mes).toBe('First JSR greeting.')
    expect(data.alternate_greetings).toEqual(['Second JSR greeting.'])
    expect(data.character_version).toBe('3.1')
    expect(data.extensions.tavern_helper.variables).toEqual({ hp: 5, nested: { mood: 'calm' } })
    expect(data.extensions.custom).toEqual({ flag: true })

    expect(
      await rpc('character.createFromSt', {
        name: 'JSR Hero',
        character: { description: 'duplicate' },
        avatar: null,
      })
    ).toEqual({ created: false })

    const variables = await rpc('character.variables', { name: 'JSR Hero' })
    expect(variables.variables).toEqual({ hp: 5, nested: { mood: 'calm' } })
    expect(
      await rpc('character.variables.replace', {
        name: 'JSR Hero',
        variables: { hp: 9, nested: { mood: 'tense' } },
      })
    ).toEqual({ variables: { hp: 9, nested: { mood: 'tense' } } })

    const replaced = await rpc('character.replaceFromSt', {
      name: 'JSR Hero',
      character: {
        description: 'Replaced from the JSR bridge.',
        worldbook: 'JSR Lore',
        extensions: { custom: { flag: false } },
      },
      avatar: null,
    })
    expect(replaced.card.description).toBe('Replaced from the JSR bridge.')
    const afterReplace = await rpc('character.raw', { name: 'JSR Hero' })
    const replacedData = afterReplace.json['data'] as {
      description: string
      extensions: {
        world: string
        custom: { flag: boolean }
        tavern_helper: { variables: unknown }
      }
    }
    expect(replacedData.description).toBe('Replaced from the JSR bridge.')
    expect(replacedData.extensions.world).toBe('JSR Lore')
    expect(replacedData.extensions.custom).toEqual({ flag: false })
    expect(replacedData.extensions.tavern_helper.variables).toEqual({
      hp: 9,
      nested: { mood: 'tense' },
    })

    expect(await rpc('character.deleteAsset', { name: 'JSR Hero', deleteChats: true })).toEqual({
      deleted: true,
    })
    expect(await rpc('character.deleteAsset', { name: 'JSR Hero', deleteChats: true })).toEqual({
      deleted: false,
    })
  })

  it('stores preset and workspace-wide JSR script trees', async () => {
    const { rpc } = await createHarness()
    await rpc('bootstrap', null)
    const presetTrees = [
      { type: 'folder', id: 'preset-folder', name: 'Preset', scripts: [] },
    ]
    expect(await rpc('preset.scripts', { name: 'Default' })).toEqual({ scriptTrees: [] })
    expect(await rpc('preset.scripts.put', { name: 'Default', scriptTrees: presetTrees })).toEqual({
      scriptTrees: presetTrees,
    })
    expect(await rpc('preset.scripts', { name: 'Default' })).toEqual({ scriptTrees: presetTrees })
    const exported = await rpc('preset.export', { name: 'Default' })
    const extensions = exported.json['extensions'] as {
      tavern_helper: { scripts: unknown[] }
    }
    expect(extensions.tavern_helper.scripts).toEqual(presetTrees)

    const globalTrees = [{ type: 'script', id: 'global-script', name: 'Global', content: 'void 0' }]
    expect(await rpc('script.globalTrees', null)).toEqual({ scriptTrees: [] })
    expect(await rpc('script.globalTrees.put', { scriptTrees: globalTrees })).toEqual({
      scriptTrees: globalTrees,
    })
    await rpc('settings.update', { patch: { userName: 'Ada' } })
    expect(await rpc('script.globalTrees', null)).toEqual({ scriptTrees: globalTrees })
  })
})

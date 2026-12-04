import { describe, expect, it } from 'vitest'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { unzipArchive, zipArchive } from '@dsh-soulmojito/format'
import { exportTavernBackup, importTavernBackup } from '../src/tavern/backup.js'
import type { TavernContext } from '../src/tavern/store.js'
import {
  SchemaVersionError,
  createChat,
  ensureTavernDirs,
  importCharacter,
  listCharacters,
  readChat,
} from '../src/tavern/store.js'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Backup Hero',
    description: 'Backup test.',
    personality: '',
    scenario: '',
    first_mes: 'Hello backup.',
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    alternate_greetings: [],
    tags: [],
    creator: '',
    character_version: '',
    extensions: {},
  },
}

const createContext = async (): Promise<TavernContext> => {
  const fs = createMemoryFs()
  const context: TavernContext = {
    fs,
    writer: createAtomicWriter({ fs, lockManager: createMemoryLockManager(), tabId: 'backup-test' }),
    root: 'dsc',
  }
  await ensureTavernDirs(context)
  return context
}

describe('tavern backup', () => {
  it('exports the full root and restores it into a fresh store', async () => {
    const source = await createContext()
    await importCharacter(source, new TextEncoder().encode(JSON.stringify(CARD)))
    await createChat(source, {
      character: 'Backup Hero',
      chatId: 'backup-chat',
      userName: 'User',
      preset: 'Default',
      worlds: [],
      greetingIndex: 0,
    })

    const archive = await exportTavernBackup(source)
    expect(archive.fileName.endsWith('.zip')).toBe(true)
    expect(archive.bytes.byteLength).toBeGreaterThan(0)

    const target = await createContext()
    const oldCard = { ...CARD, data: { ...CARD.data, name: 'Old Hero' } }
    await importCharacter(target, new TextEncoder().encode(JSON.stringify(oldCard)))
    const result = await importTavernBackup(target, archive.bytes, true)
    expect(result.imported).toBeGreaterThan(0)
    expect((await listCharacters(target)).map((entry) => entry.name)).toEqual(['Backup Hero'])
    expect((await readChat(target, 'Backup Hero', 'backup-chat')).messages[0]?.mes).toBe('Hello backup.')
  })

  it('writes a pre-import snapshot that survives a replace import', async () => {
    const source = await createContext()
    await importCharacter(source, new TextEncoder().encode(JSON.stringify(CARD)))
    const archive = await exportTavernBackup(source)

    const target = await createContext()
    const oldCard = { ...CARD, data: { ...CARD.data, name: 'Old Hero' } }
    await importCharacter(target, new TextEncoder().encode(JSON.stringify(oldCard)))
    await target.fs.writeFile('dsc/backups/older.zip', new TextEncoder().encode('older'))

    await importTavernBackup(target, archive.bytes, true)

    const backupNames = await target.fs.readdir('dsc/backups')
    expect(backupNames).toContain('older.zip')
    const snapshotName = backupNames.find((name) => name.startsWith('pre-import-'))
    expect(snapshotName).toBeDefined()
    if (snapshotName === undefined) {
      throw new Error('the import snapshot was not written')
    }
    const snapshot = unzipArchive(await target.fs.readFile(`dsc/backups/${snapshotName}`))
    expect(Object.keys(snapshot)).toContain('characters/Old Hero.json')
    expect(Object.keys(snapshot).some((name) => name.startsWith('backups/'))).toBe(false)
  })
})
describe('tavern backup guards', () => {
  it('rejects an illegal entry name before replacing the store', async () => {
    const target = await createContext()
    const oldCard = { ...CARD, data: { ...CARD.data, name: 'Old Hero' } }
    await importCharacter(target, new TextEncoder().encode(JSON.stringify(oldCard)))

    const archive = zipArchive({ 'aa/x.txt': new TextEncoder().encode('x') })
    const from = new TextEncoder().encode('aa/x.txt')
    const to = new TextEncoder().encode('../x.txt')
    for (let index = 0; index <= archive.length - from.length; index += 1) {
      if (from.every((byte, offset) => archive[index + offset] === byte)) {
        archive.set(to, index)
      }
    }

    await expect(importTavernBackup(target, archive, true)).rejects.toThrow()
    expect((await listCharacters(target)).map((entry) => entry.name)).toEqual(['Old Hero'])
  })

  it('rejects an archive for another schema version before replacing the store', async () => {
    const target = await createContext()
    const oldCard = { ...CARD, data: { ...CARD.data, name: 'Old Hero' } }
    await importCharacter(target, new TextEncoder().encode(JSON.stringify(oldCard)))

    const archive = zipArchive({
      'schema.json': new TextEncoder().encode(JSON.stringify({ version: 2 })),
    })

    await expect(importTavernBackup(target, archive, true)).rejects.toBeInstanceOf(SchemaVersionError)
    expect((await listCharacters(target)).map((entry) => entry.name)).toEqual(['Old Hero'])
  })

  it('rejects a restored card whose name is not a safe path segment', async () => {
    const target = await createContext()
    const oldCard = { ...CARD, data: { ...CARD.data, name: 'Old Hero' } }
    await importCharacter(target, new TextEncoder().encode(JSON.stringify(oldCard)))

    const evilCard = { ...CARD, data: { ...CARD.data, name: '../../x' } }
    const archive = zipArchive({
      'characters/evil.json': new TextEncoder().encode(JSON.stringify(evilCard)),
    })

    await expect(importTavernBackup(target, archive, true)).rejects.toThrow(/unsafe path segment/)
    expect((await listCharacters(target)).map((entry) => entry.name)).toEqual(['Old Hero'])
  })
})

describe('tavern backup content validation', () => {
  const withOldHero = async (): Promise<TavernContext> => {
    const target = await createContext()
    const oldCard = { ...CARD, data: { ...CARD.data, name: 'Old Hero' } }
    await importCharacter(target, new TextEncoder().encode(JSON.stringify(oldCard)))
    return target
  }

  const schema = { 'schema.json': new TextEncoder().encode(JSON.stringify({ version: 1 })) }

  const expectRejected = async (entry: string, payload: string, message: string): Promise<void> => {
    const target = await withOldHero()
    const archive = zipArchive({ ...schema, [entry]: new TextEncoder().encode(payload) })

    await expect(importTavernBackup(target, archive, true)).rejects.toThrow(message)
    expect((await listCharacters(target)).map((card) => card.name)).toEqual(['Old Hero'])
  }

  it('rejects a state.json whose fields do not decode', async () => {
    await expectRejected(
      'state.json',
      JSON.stringify({ userName: 5 }),
      'state.json: field "userName" must be a string'
    )
  })

  it('rejects a world file without an entries object', async () => {
    await expectRejected(
      'worlds/Lore.json',
      JSON.stringify({ name: 'Lore' }),
      "world info file has no 'entries' object"
    )
  })

  it('rejects a chat-completion preset with a malformed prompt', async () => {
    await expectRejected(
      'presets/Broken.json',
      JSON.stringify({ prompts: ['not an object'], prompt_order: [] }),
      'prompts[0] is not an object'
    )
  })

  it('rejects a group file that is not a JSON object', async () => {
    await expectRejected(
      'groups/Broken.json',
      JSON.stringify(['Old Hero']),
      'backup entry "groups/Broken.json" must be a JSON object'
    )
  })

  it('rejects a persona file the persona decoder refuses', async () => {
    await expectRejected(
      'personas/Broken.json',
      JSON.stringify({ name: 'Broken', description: 5, position: 0, depth: null, role: 0, title: null }),
      'persona "Broken"'
    )
  })

  it('accepts a well-formed persona file', async () => {
    const persona = { name: 'Narrator', description: 'd', position: 0, depth: null, role: 0, title: null }
    const archive = zipArchive({
      ...schema,
      'personas/Narrator.json': new TextEncoder().encode(JSON.stringify(persona)),
    })
    const target = await withOldHero()
    const result = await importTavernBackup(target, archive, false)
    expect(result.imported).toBeGreaterThan(0)
    expect((await listCharacters(target)).map((card) => card.name)).toEqual(['Old Hero'])
  })

  it('rejects an entry whose file stem is not a safe asset name', async () => {
    await expectRejected(
      'worlds/..json',
      JSON.stringify({ entries: {} }),
      'worlds name contains an unsafe path segment'
    )
  })

  it('rejects a persona entry whose stem is a parent segment', async () => {
    await expectRejected(
      'personas/..json',
      JSON.stringify({ name: 'x', description: '', position: 0, depth: null, role: 0, title: null }),
      'personas name contains an unsafe path segment'
    )
  })

  it('rejects a chat log whose lines do not parse', async () => {
    await expectRejected(
      'chats/chars/Old Hero/unreadable.jsonl',
      'not a json line',
      'is not a readable chat log'
    )
  })

  it('rejects a regex script table that is not an array', async () => {
    await expectRejected(
      'regex-scripts.json',
      JSON.stringify({ scripts: [] }),
      'must be an array'
    )
  })

  it('rejects a stored entry that is not valid JSON', async () => {
    await expectRejected(
      'worlds/Lore.json',
      'not json',
      'backup entry "worlds/Lore.json" is not valid JSON'
    )
  })

  it('imports a valid archive whose non-chat-completion preset keeps a bare prompts string', async () => {
    const preset = { story_string: '{{char}}', prompts: 'tolerated by the readers' }
    const archive = zipArchive({
      ...schema,
      'characters/Backup Hero.json': new TextEncoder().encode(JSON.stringify(CARD)),
      'presets/Context.json': new TextEncoder().encode(JSON.stringify(preset)),
    })

    const target = await withOldHero()
    await importTavernBackup(target, archive, true)

    expect((await listCharacters(target)).map((entry) => entry.name)).toEqual(['Backup Hero'])
    const stored = await target.fs.readFile('dsc/presets/Context.json')
    expect(JSON.parse(new TextDecoder().decode(stored))).toEqual(preset)
  })
})

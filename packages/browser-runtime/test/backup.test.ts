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

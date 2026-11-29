import { describe, expect, it } from 'vitest'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { exportTavernBackup, importTavernBackup } from '../src/tavern/backup.js'
import type { TavernContext } from '../src/tavern/store.js'
import { createChat, ensureTavernDirs, importCharacter, listCharacters, readChat } from '../src/tavern/store.js'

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
})
import { describe, expect, it } from 'vitest'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import {
  SchemaVersionError,
  TAVERN_SCHEMA_VERSION,
  ensureTavernDirs,
} from '../src/tavern/store.js'
import type { TavernContext } from '../src/tavern/store.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const createContext = (): TavernContext => {
  const fs = createMemoryFs()
  return {
    fs,
    writer: createAtomicWriter({ fs, lockManager: createMemoryLockManager(), tabId: 'schema-test' }),
    root: 'dsc',
  }
}

describe('tavern schema', () => {
  it('writes the current version on first use', async () => {
    const ctx = createContext()
    await ensureTavernDirs(ctx)
    const bytes = await ctx.fs.readFile('dsc/schema.json')
    expect(JSON.parse(decoder.decode(bytes))).toEqual({ version: TAVERN_SCHEMA_VERSION })
  })

  it('rejects an unsupported version instead of reading it as v1', async () => {
    const ctx = createContext()
    await ensureTavernDirs(ctx)
    await ctx.fs.writeFile(
      'dsc/schema.json',
      encoder.encode(JSON.stringify({ version: TAVERN_SCHEMA_VERSION + 1 }))
    )
    await expect(ensureTavernDirs(ctx)).rejects.toBeInstanceOf(SchemaVersionError)
  })

  it('rejects a malformed schema file', async () => {
    const ctx = createContext()
    await ensureTavernDirs(ctx)
    await ctx.fs.writeFile('dsc/schema.json', encoder.encode('not json'))
    await expect(ensureTavernDirs(ctx)).rejects.toThrow('schema.json is not valid JSON')
  })
})
import { describe, expect, it } from 'vitest'
import { DEFAULT_WORLD_INFO_SETTINGS } from '@dsc/contracts'
import { createAtomicWriter } from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import {
  decodeTavernState,
  defaultTavernState,
  patchTavernState,
  readTavernState,
  StateFormatError,
} from '../src/tavern/state.js'
import type { TavernContext } from '../src/tavern/store.js'

const encoder = new TextEncoder()

const createContext = async (stateJson: string | null): Promise<TavernContext> => {
  const fs = createMemoryFs()
  await fs.mkdir('dsc')
  const writer = createAtomicWriter({ fs, lockManager: createMemoryLockManager(), tabId: 'state-test' })
  if (stateJson !== null) {
    await fs.writeFile('dsc/state.json', encoder.encode(stateJson))
  }
  return { fs, writer, root: 'dsc' }
}

describe('tavern state', () => {
  it('returns the defaults for a workspace without a settings file', async () => {
    expect(await readTavernState(await createContext(null))).toEqual(defaultTavernState())
    expect(defaultTavernState().worldInfo).toEqual(DEFAULT_WORLD_INFO_SETTINGS)
    expect(defaultTavernState().allowPresetTemplates).toBe(false)
    expect(defaultTavernState().allowMvuRuleScripts).toBe(false)
    expect(defaultTavernState().allowMessageFrontendWrites).toBe(false)
  })

  it('reads the preset template opt-in and keeps it off when absent', () => {
    expect(decodeTavernState(encoder.encode('{"allowPresetTemplates":true}')).allowPresetTemplates).toBe(true)
    expect(decodeTavernState(encoder.encode('{}')).allowPresetTemplates).toBe(false)
  })

  it('reads the MVU and message-frontend trust switches and keeps them off when absent', () => {
    const enabled = decodeTavernState(
      encoder.encode('{"allowMvuRuleScripts":true,"allowMessageFrontendWrites":true}')
    )
    expect(enabled.allowMvuRuleScripts).toBe(true)
    expect(enabled.allowMessageFrontendWrites).toBe(true)
    const absent = decodeTavernState(encoder.encode('{}'))
    expect(absent.allowMvuRuleScripts).toBe(false)
    expect(absent.allowMessageFrontendWrites).toBe(false)
  })

  it('migrates the single world of older builds into the world list', () => {
    const state = decodeTavernState(encoder.encode(JSON.stringify({ userName: 'Ada', activeWorld: 'Lore' })))
    expect(state.userName).toBe('Ada')
    expect(state.activeWorlds).toEqual(['Lore'])
    expect(decodeTavernState(encoder.encode('{"activeWorlds":["A","B"]}')).activeWorlds).toEqual(['A', 'B'])
  })

  it('ignores values inherited from the object prototype', () => {
    const prototype = Object.prototype as unknown as Record<string, unknown>
    try {
      prototype.allowMvuRuleScripts = true
      prototype.userName = 'Polluted'
      const state = decodeTavernState(encoder.encode('{}'))
      expect(state.allowMvuRuleScripts).toBe(false)
      expect(state.userName).toBe('User')
    } finally {
      delete prototype.allowMvuRuleScripts
      delete prototype.userName
    }
  })

  it('ignores unknown keys and fills absent fields with defaults', () => {
    const state = decodeTavernState(encoder.encode('{"futureKey":{"x":1},"streamReplies":false}'))
    expect(state.streamReplies).toBe(false)
    expect(state.worldFollowsCharacter).toBe(true)
  })

  it('fails with the offending field instead of resetting a mistyped value', () => {
    expect(() => decodeTavernState(encoder.encode('{"userName":42}'))).toThrow(StateFormatError)
    try {
      decodeTavernState(encoder.encode('{"worldInfo":{"scanDepth":"deep"}}'))
    } catch (error) {
      expect(error).toBeInstanceOf(StateFormatError)
      expect((error as StateFormatError).field).toBe('worldInfo.scanDepth')
    }
    expect(() => decodeTavernState(encoder.encode('[]'))).toThrow(StateFormatError)
    expect(() => decodeTavernState(encoder.encode('not json'))).toThrow('not valid JSON')
  })

  it('reads and validates the managed history window', () => {
    const state = decodeTavernState(encoder.encode('{"agentMode":{"historyRounds":12}}'))
    expect(state.agentMode.historyRounds).toBe(12)
    expect(state.agentMode.maxToolCalls).toBe(defaultTavernState().agentMode.maxToolCalls)
    expect(() => decodeTavernState(encoder.encode('{"agentMode":{"historyRounds":-1}}'))).toThrow(
      StateFormatError
    )
  })

  it('patches only the given fields and persists the merged result', async () => {
    const ctx = await createContext('{"userName":"Ada","activePreset":"Default"}')
    const patched = await patchTavernState(ctx, { activeWorlds: ['A'], defaultResponseTokens: 2048 })
    expect(patched.userName).toBe('Ada')
    expect(patched.activePreset).toBe('Default')
    expect(patched.activeWorlds).toEqual(['A'])
    expect(patched.defaultResponseTokens).toBe(2048)
    const reread = await readTavernState(ctx)
    expect(reread.activeWorlds).toEqual(['A'])
    expect(reread.userName).toBe('Ada')
  })

  it('keeps the legacy single-world key in sync for readers that predate the list', async () => {
    const ctx = await createContext(null)
    const patched = await patchTavernState(ctx, { activeWorlds: ['A', 'B'] })
    expect(patched.activeWorld).toBe('A')
    expect((await patchTavernState(ctx, { activeWorlds: [] })).activeWorld).toBe('')
  })
})

import { describe, expect, it } from 'vitest'
import {
  RevisionConflictError,
  createAtomicWriter,
  hashBytes,
} from '../src/fs/atomic.js'
import { createMemoryFs, createMemoryLockManager } from '../src/fs/memory.js'
import { splitPath } from '../src/fs/types.js'
import { copyChatBranch, readRevision, saveRevision } from '../src/store/chat.js'
import { safeSegment } from '../src/tavern/store.js'
import { readPngSize } from '../src/store/png.js'
import { CONTEXT_MARKERS, buildCanonicalPrompt, comparePrompts } from '../src/context/canonical.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const createHarness = async () => {
  const fs = createMemoryFs()
  await fs.mkdir('probe')
  const lockManager = createMemoryLockManager()
  const writer = createAtomicWriter({ fs, lockManager, tabId: 'test' })
  return { fs, writer }
}

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const pngBytes = (): Uint8Array =>
  Uint8Array.from(atob(PNG_1X1_BASE64), (character) => character.charCodeAt(0))

describe('atomic writer', () => {
  it('writes, verifies, and leaves no temporary files', async () => {
    const { fs, writer } = await createHarness()
    const bytes = encoder.encode('payload')
    await writer.write('probe/note.txt', bytes)
    expect(decoder.decode(await fs.readFile('probe/note.txt'))).toBe('payload')
    expect(await fs.readdir('probe')).toEqual(['note.txt'])
  })

  it('rejects stale revisions and accepts the current one', async () => {
    const { writer } = await createHarness()
    const created = await saveRevision(writer, 'probe/cas.txt', encoder.encode('v1'), '')
    const updated = await saveRevision(writer, 'probe/cas.txt', encoder.encode('v2'), created)
    expect(updated).not.toBe(created)
    await expect(
      saveRevision(writer, 'probe/cas.txt', encoder.encode('v3'), created)
    ).rejects.toBeInstanceOf(RevisionConflictError)
  })

  it('rejects a journal that targets another file', async () => {
    const { fs, writer } = await createHarness()
    const victim = 'probe/victim.txt'
    const temp = `${victim}.tmp.crash.1`
    const bytes = encoder.encode('malicious')
    await fs.writeFile(temp, bytes)
    await fs.writeFile(
      'probe/decoy.json.journal',
      encoder.encode(
        JSON.stringify({ target: victim, temp, expectedHash: hashBytes(bytes) })
      )
    )
    const report = await writer.recover('probe')
    expect(report.corrupt).toContain('probe/decoy.json.journal')
    await expect(fs.readFile(victim)).rejects.toThrow()
  })

  it('restores a target from a crash journal', async () => {
    const { fs, writer } = await createHarness()
    const target = 'probe/chat.jsonl'
    const temp = `${target}.tmp.crash.1`
    const bytes = encoder.encode('{"recovered":true}')
    const expectedHash = hashBytes(bytes)
    await fs.writeFile(temp, bytes)
    await fs.writeFile(`${target}.journal`, encoder.encode(JSON.stringify({ target, temp, expectedHash })))
    const report = await writer.recover('probe')
    expect(report.restored).toEqual([target])
    expect(decoder.decode(await fs.readFile(target))).toBe('{"recovered":true}')
    expect(await fs.readdir('probe')).toEqual(['chat.jsonl'])
  })

  it('clears a journal left empty by an interrupted write and leaves the target as it was', async () => {
    const { fs, writer } = await createHarness()
    const target = 'probe/card.json'
    await writer.write(target, encoder.encode('before'))
    // The page went away after the journal's entry was created and before its content was written.
    await fs.writeFile(`${target}.tmp.crash.1`, new Uint8Array())
    await fs.writeFile(`${target}.journal`, new Uint8Array())
    const report = await writer.recover('probe')
    expect(report.corrupt).toEqual([])
    expect(report.cleaned).toEqual([`${target}.journal`, `${target}.tmp.crash.1`])
    expect(decoder.decode(await fs.readFile(target))).toBe('before')
    expect(await fs.readdir('probe')).toEqual(['card.json'])
  })

  it('still reports a journal whose content cannot be read as corrupt', async () => {
    const { fs, writer } = await createHarness()
    await fs.writeFile('probe/card.json.journal', encoder.encode('not a journal'))
    const report = await writer.recover('probe')
    expect(report.corrupt).toEqual(['probe/card.json.journal'])
    expect(await fs.readdir('probe')).toEqual(['card.json.journal'])
  })
})

describe('chat store', () => {
  it('copies the chat and alive sidecars', async () => {
    const { fs, writer } = await createHarness()
    await fs.mkdir('probe/chats/hero')
    await writer.write('probe/chats/hero/main.jsonl', encoder.encode('{"role":"user"}\n'))
    await writer.write('probe/chats/hero/main.jsonl.worlds.json', encoder.encode('{}'))
    const copied = await copyChatBranch({
      fs,
      writer,
      fromBase: 'probe/chats/hero/main',
      toBase: 'probe/chats/hero/branch',
    })
    expect(copied).toEqual([
      'probe/chats/hero/branch.jsonl',
      'probe/chats/hero/branch.jsonl.worlds.json',
    ])
    expect((await readRevision(fs, 'probe/chats/hero/branch.jsonl')).bytes).not.toBeNull()
  })
})

describe('png', () => {
  it('reads IHDR dimensions and rejects non-PNG input', () => {
    expect(readPngSize(pngBytes())).toEqual({ width: 1, height: 1 })
    expect(() => readPngSize(encoder.encode('not a png'))).toThrow('signature mismatch')
  })
})

describe('canonical context', () => {
  const input = {
    characterName: 'Test Oracle',
    persona: 'Synthetic persona.',
    worldInfo: 'Synthetic world.',
    instructions: 'Use tools first.',
  }

  it('renders stable markers', () => {
    const prompt = buildCanonicalPrompt(input)
    expect(prompt).toContain(CONTEXT_MARKERS.persona)
    expect(prompt).toContain(CONTEXT_MARKERS.world)
    expect(prompt).toContain(CONTEXT_MARKERS.instructions)
  })

  it('reports exact and drifted prompts', () => {
    const prompt = buildCanonicalPrompt(input)
    expect(comparePrompts(prompt, prompt).exact).toBe(true)
    const drifted = buildCanonicalPrompt({ ...input, persona: 'Changed persona.' })
    const report = comparePrompts(drifted, prompt)
    expect(report.exact).toBe(false)
    expect(report.charRatio).toBeLessThan(1)
  })
})

describe('path guard', () => {
  it('rejects traversal', () => {
    expect(() => splitPath('../secret')).toThrow('Path traversal')
  })
})
describe('store path segments', () => {
  it('rejects control characters that the archive guard also refuses', () => {
    expect(() => safeSegment('Aria\u0000', 'character name')).toThrow(/control character/)
    expect(() => safeSegment('Aria\nB', 'character name')).toThrow(/control character/)
    expect(safeSegment('Aria', 'character name')).toBe('Aria')
  })
})

import type { StorageProbeCheck } from '@dsc/contracts'
import type { AtomicWriter } from '../fs/atomic.js'
import { RevisionConflictError, hashBytes } from '../fs/atomic.js'
import type { TavernFs } from '../fs/types.js'
import { copyChatBranch } from '../store/chat.js'
import { readPngSize } from '../store/png.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const pngBytes = (): Uint8Array =>
  Uint8Array.from(atob(PNG_1X1_BASE64), (character) => character.charCodeAt(0))

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const runCheck = async (
  name: string,
  operation: () => Promise<string>
): Promise<StorageProbeCheck> => {
  try {
    return { name, passed: true, detail: await operation() }
  } catch (error) {
    return { name, passed: false, detail: errorText(error) }
  }
}

export const runStorageProbe = async (
  fs: TavernFs,
  writer: AtomicWriter
): Promise<StorageProbeCheck[]> => {
  const checks: StorageProbeCheck[] = []

  checks.push(
    await runCheck('atomic-write', async () => {
      await fs.mkdir('probe')
      const bytes = encoder.encode('atomic-write-payload')
      await writer.write('probe/atomic.txt', bytes)
      const readBack = await fs.readFile('probe/atomic.txt')
      if (hashBytes(readBack) !== hashBytes(bytes)) {
        throw new Error('read-back hash differs from written bytes')
      }
      return `${bytes.length} bytes verified`
    })
  )

  let revision = ''
  checks.push(
    await runCheck('cas-create', async () => {
      await fs.rm('probe/cas.txt', { recursive: false, force: true })
      revision = await writer.writeConditional('probe/cas.txt', encoder.encode('v1'), '')
      return `revision ${revision.slice(0, 12)}`
    })
  )

  checks.push(
    await runCheck('cas-update', async () => {
      if (revision.length === 0) {
        throw new Error('cas-create did not produce a revision')
      }
      revision = await writer.writeConditional('probe/cas.txt', encoder.encode('v2'), revision)
      return `revision ${revision.slice(0, 12)}`
    })
  )

  checks.push(
    await runCheck('cas-conflict', async () => {
      if (revision.length === 0) {
        throw new Error('cas-update did not produce a revision')
      }
      try {
        await writer.writeConditional('probe/cas.txt', encoder.encode('v3'), 'stale-revision')
      } catch (error) {
        if (error instanceof RevisionConflictError) {
          return 'stale write rejected with RevisionConflictError'
        }
        throw error
      }
      throw new Error('stale write was accepted')
    })
  )

  checks.push(
    await runCheck('branch-copy', async () => {
      await fs.mkdir('probe/chats/hero')
      await writer.write('probe/chats/hero/main.jsonl', encoder.encode('{"role":"user"}\n'))
      await writer.write('probe/chats/hero/main.jsonl.worlds.json', encoder.encode('{"activated":[]}'))
      const copied = await copyChatBranch({
        fs,
        writer,
        fromBase: 'probe/chats/hero/main',
        toBase: 'probe/chats/hero/branch',
      })
      if (copied.length !== 2) {
        throw new Error(`expected 2 copied files, got ${copied.length}`)
      }
      const branchBytes = await fs.readFile('probe/chats/hero/branch.jsonl')
      if (decoder.decode(branchBytes) !== '{"role":"user"}\n') {
        throw new Error('branch JSONL content mismatch')
      }
      return `${copied.length} files copied`
    })
  )

  checks.push(
    await runCheck('png-roundtrip', async () => {
      const bytes = pngBytes()
      await writer.write('probe/card.png', bytes)
      const readBack = await fs.readFile('probe/card.png')
      const size = readPngSize(readBack)
      if (size.width !== 1 || size.height !== 1) {
        throw new Error(`unexpected PNG size ${size.width}x${size.height}`)
      }
      if (hashBytes(readBack) !== hashBytes(bytes)) {
        throw new Error('PNG read-back hash mismatch')
      }
      return `1x1 PNG verified, ${readBack.length} bytes`
    })
  )

  checks.push(
    await runCheck('crash-recovery', async () => {
      await fs.rm('probe/recovery', { recursive: true, force: true })
      await fs.mkdir('probe/recovery')
      const target = 'probe/recovery/chat.jsonl'
      const temp = `${target}.tmp.crash.1`
      const bytes = encoder.encode('{"recovered":true}\n')
      const expectedHash = hashBytes(bytes)
      await fs.writeFile(temp, bytes)
      await fs.writeFile(
        `${target}.journal`,
        encoder.encode(JSON.stringify({ target, temp, expectedHash }))
      )
      const report = await writer.recover('probe/recovery')
      if (report.corrupt.length > 0) {
        throw new Error(`recovery reported corrupt targets: ${report.corrupt.join(', ')}`)
      }
      const recovered = await fs.readFile(target)
      if (hashBytes(recovered) !== expectedHash) {
        throw new Error('recovered target hash mismatch')
      }
      const leftovers = await fs.readdir('probe/recovery')
      if (leftovers.length !== 1) {
        throw new Error(`unexpected leftover files: ${leftovers.join(', ')}`)
      }
      return `restored ${report.restored.length}, cleaned ${report.cleaned.length}`
    })
  )

  return checks
}
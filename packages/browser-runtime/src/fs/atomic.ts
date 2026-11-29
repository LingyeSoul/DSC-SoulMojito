import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { TavernFs } from './types.js'
import type { LockManagerLike } from './types.js'
import { splitPath } from './types.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const hashBytes = (bytes: Uint8Array): string => bytesToHex(sha256(bytes))

export class RevisionConflictError extends Error {
  readonly path: string
  readonly expected: string
  readonly actual: string

  constructor(path: string, expected: string, actual: string) {
    super(`Revision conflict for ${path}: expected ${expected}, found ${actual}`)
    this.name = 'RevisionConflictError'
    this.path = path
    this.expected = expected
    this.actual = actual
  }
}

export class AtomicWriteError extends Error {
  readonly path: string

  constructor(path: string, message: string, cause?: unknown) {
    super(`Atomic write failed for ${path}: ${message}`, { cause })
    this.name = 'AtomicWriteError'
    this.path = path
  }
}

interface Journal {
  readonly target: string
  readonly temp: string
  readonly expectedHash: string
}

interface AtomicWriterOptions {
  readonly fs: TavernFs
  readonly lockManager: LockManagerLike
  readonly tabId: string
}

export interface RecoveryReport {
  readonly restored: readonly string[]
  readonly cleaned: readonly string[]
  readonly corrupt: readonly string[]
}

export interface AtomicWriter {
  write(path: string, bytes: Uint8Array): Promise<void>
  writeConditional(path: string, bytes: Uint8Array, expectedRevision: string): Promise<string>
  recover(directory: string): Promise<RecoveryReport>
}

const parseJournal = (path: string, bytes: Uint8Array): Journal => {
  const raw: unknown = JSON.parse(decoder.decode(bytes))
  if (
    raw === null ||
    typeof raw !== 'object' ||
    !('target' in raw) ||
    !('temp' in raw) ||
    !('expectedHash' in raw) ||
    typeof raw.target !== 'string' ||
    typeof raw.temp !== 'string' ||
    typeof raw.expectedHash !== 'string'
  ) {
    throw new AtomicWriteError(path, 'journal has an invalid shape')
  }
  return { target: raw.target, temp: raw.temp, expectedHash: raw.expectedHash }
}

const isMissing = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === 'NotFoundError' || error.name === 'ENOENT' || error.name === 'ENOTDIR')

const isDirectoryReadError = (error: unknown): boolean =>
  error instanceof TypeError ||
  (error instanceof Error && (error.name === 'TypeMismatchError' || error.name === 'ENOTDIR'))

const readIfPresent = async (fs: TavernFs, path: string): Promise<Uint8Array | null> => {
  try {
    return await fs.readFile(path)
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw error
  }
}

const removeIfPresent = async (fs: TavernFs, path: string): Promise<boolean> => {
  try {
    await fs.unlink(path)
    return true
  } catch (error) {
    if (isMissing(error)) {
      return false
    }
    throw error
  }
}

const listFiles = async (fs: TavernFs, directory: string): Promise<string[]> => {
  const names = await fs.readdir(directory)
  const files: string[] = []
  for (const name of names) {
    const child = directory.length === 0 ? name : `${directory}/${name}`
    try {
      const nested = await listFiles(fs, child)
      files.push(...nested)
    } catch (error) {
      if (isDirectoryReadError(error)) {
        files.push(child)
        continue
      }
      throw error
    }
  }
  return files
}

const journalPath = (target: string): string => `${target}.journal`

export const createAtomicWriter = (options: AtomicWriterOptions): AtomicWriter => {
  const { fs, lockManager, tabId } = options
  let sequence = 0

  const verify = async (path: string, expectedHash: string): Promise<boolean> => {
    const bytes = await readIfPresent(fs, path)
    return bytes !== null && hashBytes(bytes) === expectedHash
  }

  const writeLocked = async (path: string, bytes: Uint8Array): Promise<void> => {
    sequence += 1
    const temp = `${path}.tmp.${tabId}.${sequence}`
    const journalFile = journalPath(path)
    const expectedHash = hashBytes(bytes)
    const journal: Journal = { target: path, temp, expectedHash }
    await fs.writeFile(temp, bytes)
    await fs.writeFile(journalFile, encoder.encode(JSON.stringify(journal)))
    try {
      await fs.writeFile(path, bytes)
      if (!(await verify(path, expectedHash))) {
        throw new AtomicWriteError(path, 'read-back hash mismatch')
      }
    } catch (error) {
      throw new AtomicWriteError(path, 'target write or verification failed', error)
    }
    if (!(await removeIfPresent(fs, journalFile))) {
      throw new AtomicWriteError(path, 'journal disappeared before cleanup')
    }
    if (!(await removeIfPresent(fs, temp))) {
      throw new AtomicWriteError(path, 'temporary file disappeared before cleanup')
    }
  }

  const recoverJournal = async (
    journalFile: string,
    report: { restored: string[]; cleaned: string[]; corrupt: string[] },
    referenced: Set<string>
  ): Promise<void> => {
    const bytes = await readIfPresent(fs, journalFile)
    if (bytes === null) {
      return
    }
    if (bytes.length === 0) {
      // Creating the journal's entry came before its content was written, and the target is only
      // written once the journal is complete: an empty journal means the write never reached the
      // target. Nothing is to be redone or undone, only the empty journal taken away.
      await removeIfPresent(fs, journalFile)
      report.cleaned.push(journalFile)
      return
    }
    let journal: Journal
    try {
      journal = parseJournal(journalFile, bytes)
      splitPath(journal.target)
      if (journalFile !== `${journal.target}.journal`) {
        throw new AtomicWriteError(journalFile, 'journal path does not match its target')
      }
      if (!journal.temp.startsWith(`${journal.target}.tmp.`)) {
        throw new AtomicWriteError(journalFile, 'temporary file is outside the target namespace')
      }
    } catch (error) {
      report.corrupt.push(journalFile)
      return
    }
    referenced.add(journal.temp)
    if (await verify(journal.target, journal.expectedHash)) {
      await removeIfPresent(fs, journalFile)
      await removeIfPresent(fs, journal.temp)
      report.cleaned.push(journal.target)
      return
    }
    const tempBytes = await readIfPresent(fs, journal.temp)
    if (tempBytes === null || hashBytes(tempBytes) !== journal.expectedHash) {
      report.corrupt.push(journal.target)
      return
    }
    await fs.writeFile(journal.target, tempBytes)
    if (!(await verify(journal.target, journal.expectedHash))) {
      report.corrupt.push(journal.target)
      return
    }
    await removeIfPresent(fs, journalFile)
    await removeIfPresent(fs, journal.temp)
    report.restored.push(journal.target)
  }

  const recoverLocked = async (directory: string): Promise<RecoveryReport> => {
    const report = { restored: [] as string[], cleaned: [] as string[], corrupt: [] as string[] }
    const files = await listFiles(fs, directory)
    const referenced = new Set<string>()
    for (const file of files) {
      if (file.endsWith('.journal')) {
        await recoverJournal(file, report, referenced)
      }
    }
    for (const file of files) {
      if (/\.tmp\.[A-Za-z0-9._-]+\.[0-9]+$/.test(file) && !referenced.has(file)) {
        if (await removeIfPresent(fs, file)) {
          report.cleaned.push(file)
        }
      }
    }
    return report
  }

  return {
    write: async (path, bytes) => {
      await lockManager.request(`file:${path}`, () => writeLocked(path, bytes))
    },
    writeConditional: async (path, bytes, expectedRevision) => {
      return lockManager.request(`file:${path}`, async () => {
        const current = await readIfPresent(fs, path)
        const actual = current === null ? '' : hashBytes(current)
        if (actual !== expectedRevision) {
          throw new RevisionConflictError(path, expectedRevision, actual)
        }
        await writeLocked(path, bytes)
        return hashBytes(bytes)
      })
    },
    recover: (directory) => lockManager.request('recovery', () => recoverLocked(directory)),
  }
}
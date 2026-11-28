import type { AtomicWriter } from '../fs/atomic.js'
import { hashBytes } from '../fs/atomic.js'
import type { TavernFs } from '../fs/types.js'

export interface RevisionSnapshot {
  readonly bytes: Uint8Array | null
  readonly revision: string
}

const readOptional = async (fs: TavernFs, path: string): Promise<Uint8Array | null> => {
  try {
    return await fs.readFile(path)
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')) {
      return null
    }
    throw error
  }
}

export const readRevision = async (fs: TavernFs, path: string): Promise<RevisionSnapshot> => {
  const bytes = await readOptional(fs, path)
  return { bytes, revision: bytes === null ? '' : hashBytes(bytes) }
}

export const saveRevision = async (
  writer: AtomicWriter,
  path: string,
  bytes: Uint8Array,
  expectedRevision: string
): Promise<string> => writer.writeConditional(path, bytes, expectedRevision)

export interface CopyBranchOptions {
  readonly fs: TavernFs
  readonly writer: AtomicWriter
  readonly fromBase: string
  readonly toBase: string
}

/** Copies a chat JSONL and its alive sidecars; missing sidecars are skipped. */
export const copyChatBranch = async (options: CopyBranchOptions): Promise<string[]> => {
  const { fs, writer, fromBase, toBase } = options
  const candidates = [`${fromBase}.jsonl`, `${fromBase}.jsonl.worlds.json`, `${fromBase}.jsonl.scripts.json`]
  const copied: string[] = []
  for (const source of candidates) {
    const bytes = await readOptional(fs, source)
    if (bytes === null) {
      continue
    }
    const suffix = source.slice(fromBase.length)
    const target = `${toBase}${suffix}`
    await writer.write(target, bytes)
    copied.push(target)
  }
  return copied
}
import {
  assertZipEntryPath,
  chatIdOf,
  unzipArchive,
  zipArchive,
  type ZipLimits,
} from '@dsh-soulmojito/format'
import type { BackupArchiveView } from '@dsc/contracts'
import type { TavernContext } from './store.js'
import { decodeCardInput, ensureTavernDirs, safeSegment } from './store.js'

const BACKUP_LIMITS: ZipLimits = {
  maxEntries: 20_000,
  maxFileBytes: 64 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
}

const isNotDirectory = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === 'ENOTDIR' || error.name === 'TypeMismatchError' || error.name === 'NotFoundError')

const skipEntry = (name: string): boolean => name.includes('.tmp.') || name.endsWith('.journal')

const join = (prefix: string, name: string): string =>
  prefix === '' ? name : `${prefix}/${name}`

const walk = async (
  ctx: TavernContext,
  path: string,
  prefix: string,
  files: Record<string, Uint8Array>
): Promise<void> => {
  let names: string[]
  try {
    names = await ctx.fs.readdir(path)
  } catch (error) {
    if (!isNotDirectory(error)) {
      throw error
    }
    files[prefix] = await ctx.fs.readFile(path)
    return
  }
  for (const name of names) {
    if (skipEntry(name)) {
      continue
    }
    await walk(ctx, `${path}/${name}`, join(prefix, name), files)
  }
}

/** Packs the whole tavern root into a deterministic ZIP for migration. */
export const exportTavernBackup = async (ctx: TavernContext): Promise<BackupArchiveView> => {
  const files: Record<string, Uint8Array> = {}
  await walk(ctx, ctx.root, '', files)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return {
    fileName: `dsc-backup-${stamp}.zip`,
    bytes: zipArchive(files, BACKUP_LIMITS),
  }
}

/** Restores archive entries under the tavern root, optionally replacing the existing store. */
export const importTavernBackup = async (
  ctx: TavernContext,
  bytes: Uint8Array,
  replace: boolean
): Promise<{ readonly imported: number }> => {
  const entries = unzipArchive(bytes, BACKUP_LIMITS)
  const files = Object.entries(entries).filter(([name]) => !name.endsWith('/'))
  // Validate every entry before the destructive replace: an illegal path or a
  // payload name the store cannot read must fail with the old library intact.
  for (const [name] of files) {
    assertZipEntryPath(name)
    const card = /^characters\/([^/]+)\.(?:json|png|charx)$/.exec(name)
    if (card !== null) {
      safeSegment(decodeCardInput(entries[name] as Uint8Array).data.name, 'character name')
    }
    if (name.endsWith('.jsonl')) {
      const slash = name.lastIndexOf('/')
      chatIdOf(name.slice(slash + 1))
    }
  }
  if (replace) {
    await ctx.fs.rm(ctx.root, { recursive: true, force: true })
    await ensureTavernDirs(ctx)
  }
  let imported = 0
  for (const [name, content] of files) {
    const target = `${ctx.root}/${name}`
    const slash = target.lastIndexOf('/')
    if (slash > 0) {
      await ctx.fs.mkdir(target.slice(0, slash))
    }
    await ctx.writer.write(target, content)
    imported += 1
  }
  return { imported }
}
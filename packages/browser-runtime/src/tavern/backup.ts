import {
  assertZipEntryPath,
  chatIdOf,
  unzipArchive,
  zipArchive,
  type ZipLimits,
} from '@dsh-soulmojito/format'
import type { BackupArchiveView } from '@dsc/contracts'
import type { TavernContext } from './store.js'
import {
  SchemaVersionError,
  TAVERN_SCHEMA_VERSION,
  decodeCardInput,
  ensureTavernDirs,
  safeSegment,
} from './store.js'

const decoder = new TextDecoder()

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
  files: Record<string, Uint8Array>,
  skipBackups: boolean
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
    if (skipBackups && path === ctx.root && name === 'backups') {
      continue
    }
    await walk(ctx, `${path}/${name}`, join(prefix, name), files, skipBackups)
  }
}

/** Packs the whole tavern root into a deterministic ZIP for migration. */
export const exportTavernBackup = async (ctx: TavernContext): Promise<BackupArchiveView> => {
  const files: Record<string, Uint8Array> = {}
  await walk(ctx, ctx.root, '', files, false)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return {
    fileName: `dsc-backup-${stamp}.zip`,
    bytes: zipArchive(files, BACKUP_LIMITS),
  }
}

/**
 * Packs the store without its `backups/` subtree. The snapshot is written back
 * under `backups/` before a replace import clears the rest of the root, so the
 * recovery copy survives the operation and does not include older snapshots.
 */
const snapshotTavernRoot = async (ctx: TavernContext): Promise<BackupArchiveView> => {
  const files: Record<string, Uint8Array> = {}
  await walk(ctx, ctx.root, '', files, true)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return {
    fileName: `pre-import-${stamp}.zip`,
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
  for (const [name, content] of files) {
    assertZipEntryPath(name)
    if (name === 'schema.json') {
      let parsed: unknown
      try {
        parsed = JSON.parse(decoder.decode(content))
      } catch (error) {
        throw new Error('backup schema.json is not valid JSON', { cause: error })
      }
      const version =
        typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)['version']
          : parsed
      if (version !== TAVERN_SCHEMA_VERSION) {
        throw new SchemaVersionError(version)
      }
    }
    const card = /^characters\/([^/]+)\.(?:json|png|charx)$/.exec(name)
    if (card !== null) {
      safeSegment(decodeCardInput(content).data.name, 'character name')
    }
    if (name.endsWith('.jsonl')) {
      const slash = name.lastIndexOf('/')
      chatIdOf(name.slice(slash + 1))
    }
  }
  await ensureTavernDirs(ctx)
  const snapshot = await snapshotTavernRoot(ctx)
  await ctx.writer.write(`${ctx.root}/backups/${snapshot.fileName}`, snapshot.bytes)
  if (replace) {
    const names = await ctx.fs.readdir(ctx.root)
    for (const name of names) {
      if (name === 'backups') {
        continue
      }
      await ctx.fs.rm(`${ctx.root}/${name}`, { recursive: true, force: true })
    }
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
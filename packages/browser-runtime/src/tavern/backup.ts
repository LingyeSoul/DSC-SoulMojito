import {
  assertZipEntryPath,
  chatIdOf,
  detectPresetKind,
  parseChatLog,
  parseGroupFile,
  parsePreset,
  parseWorldInfoFile,
  unzipArchive,
  zipArchive,
  type ZipLimits,
} from '@dsh-soulmojito/format'
import { isRecord, type BackupArchiveView } from '@dsc/contracts'
import type { TavernContext } from './store.js'
import {
  SchemaVersionError,
  TAVERN_SCHEMA_VERSION,
  decodeCardInput,
  ensureTavernDirs,
  safeSegment,
} from './store.js'
import { decodeTavernState } from './state.js'
import { personaSchema } from './personas.js'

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
      // Opening a chat parses every line, so one malformed line makes the chat
      // unreadable after a restore; validate the content, not just the id.
      try {
        parseChatLog(decoder.decode(content))
      } catch (error) {
        throw new Error(`backup entry "${name}" is not a readable chat log`, { cause: error })
      }
      continue
    }
    if (name === 'state.json') {
      decodeTavernState(content)
      continue
    }
    if (name === 'regex-scripts.json') {
      // The generation path parses this table strictly before every request.
      let table: unknown
      try {
        table = JSON.parse(decoder.decode(content))
      } catch (error) {
        throw new Error(`backup entry "${name}" is not valid JSON`, { cause: error })
      }
      if (!Array.isArray(table)) {
        throw new Error(`backup entry "${name}" must be an array`)
      }
      continue
    }
    const stored = /^(worlds|presets|groups|personas)\/([^/]+)\.json$/.exec(name)
    if (stored === null) {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(decoder.decode(content))
    } catch (error) {
      throw new Error(`backup entry "${name}" is not valid JSON`, { cause: error })
    }
    if (!isRecord(parsed)) {
      throw new Error(`backup entry "${name}" must be a JSON object`)
    }
    const stem = name.slice(name.lastIndexOf('/') + 1, -'.json'.length)
    // The file stem becomes the asset name every later read resolves, so it must
    // pass the same invariant the store applies on write. A bare `..` would
    // otherwise import cleanly and make the next bootstrap listing throw.
    safeSegment(stem, `${stored[1]} name`)
    if (stored[1] === 'worlds') {
      parseWorldInfoFile(stem, parsed)
    } else if (stored[1] === 'presets') {
      if (detectPresetKind(parsed) === 'chat-completion') {
        parsePreset(parsed)
      }
    } else if (stored[1] === 'personas') {
      // listPersonas is part of bootstrap, so one bad persona file fails the
      // whole workspace load exactly like a bad state.json would.
      personaSchema.read(parsed, `persona "${stem}"`)
    } else {
      parseGroupFile(parsed, stem)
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
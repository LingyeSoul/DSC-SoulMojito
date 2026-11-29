/**
 * Write-once snapshots of imported cards. `characters/originals/<name>.json`
 * keeps the card exactly as it was imported: later edits only touch the working
 * copy under `characters/`, and `character.restore` writes the snapshot back
 * over it. The snapshot follows the card when it is renamed and dies with it.
 */

import type { FileJson } from '@dsc/contracts'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { encodeCharacterCardJson } from '@dsh-soulmojito/format'
import {
  ensureDir,
  isMissing,
  moveFile,
  readJson,
  readOptional,
  removeFileIfPresent,
  safeSegment,
  writeJson,
} from './store.js'
import type { TavernContext } from './store.js'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const originalsDirectory = (ctx: TavernContext): string => `${ctx.root}/characters/originals`

const snapshotPath = (ctx: TavernContext, name: string): string =>
  `${originalsDirectory(ctx)}/${safeSegment(name, 'character name')}.json`

/** The snapshot exactly as stored; null when the card has none. */
export const readOriginalSnapshot = async (ctx: TavernContext, name: string): Promise<FileJson | null> => {
  const safe = safeSegment(name, 'character name')
  const path = snapshotPath(ctx, safe)
  let raw: unknown
  try {
    raw = await readJson(ctx.fs, path)
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw error
  }
  if (!isRecord(raw)) {
    throw new Error(`Original snapshot of "${safe}" must be a JSON object`)
  }
  return { fileName: `${safe}.json`, json: raw }
}

export const hasOriginalSnapshot = async (ctx: TavernContext, name: string): Promise<boolean> =>
  (await readOptional(ctx.fs, snapshotPath(ctx, name))) !== null

/** Saves the snapshot unless the card already has one; returns whether this call wrote it. */
export const saveOriginalSnapshot = async (
  ctx: TavernContext,
  name: string,
  card: CharacterCardIR
): Promise<boolean> => {
  const path = snapshotPath(ctx, name)
  await ensureDir(ctx.fs, originalsDirectory(ctx))
  if ((await readOptional(ctx.fs, path)) !== null) {
    return false
  }
  await writeJson(ctx.writer, path, encodeCharacterCardJson(card))
  return true
}

/** Deletes the snapshot; returns whether it existed. */
export const deleteOriginalSnapshot = async (ctx: TavernContext, name: string): Promise<boolean> =>
  removeFileIfPresent(ctx.fs, snapshotPath(ctx, name))

/** Moves the snapshot of a renamed card; returns whether the card had one. */
export const moveOriginalSnapshot = (ctx: TavernContext, from: string, to: string): Promise<boolean> =>
  moveFile(ctx, snapshotPath(ctx, from), snapshotPath(ctx, to))

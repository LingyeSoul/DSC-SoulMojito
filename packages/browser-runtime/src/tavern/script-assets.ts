/**
 * JSR script trees stored on presets. The preset file is the authority: only
 * `extensions.tavern_helper.scripts` is replaced and every other preset field
 * survives the round trip.
 */

import { isRecord } from '@dsc/contracts'
import type { ScriptTreeNode } from '@dsc/contracts'
import { readPresetRaw, writePresetRaw } from './store.js'
import type { TavernContext } from './store.js'

const scriptTreesOfPreset = (raw: Readonly<Record<string, unknown>>): readonly ScriptTreeNode[] => {
  const extensions = raw['extensions']
  if (!isRecord(extensions)) {
    return []
  }
  const helper = extensions['tavern_helper']
  if (!isRecord(helper) || !Array.isArray(helper['scripts'])) {
    return []
  }
  return structuredClone(helper['scripts']) as readonly ScriptTreeNode[]
}

/** Reads one preset's JSR script tree; a preset without the extension has an empty tree. */
export const readPresetScriptTrees = async (
  ctx: TavernContext,
  name: string
): Promise<readonly ScriptTreeNode[]> => scriptTreesOfPreset(await readPresetRaw(ctx, name))

/** Replaces one preset's JSR script tree and returns the stored nodes. */
export const replacePresetScriptTrees = async (
  ctx: TavernContext,
  name: string,
  scriptTrees: readonly ScriptTreeNode[]
): Promise<readonly ScriptTreeNode[]> => {
  const raw = structuredClone(await readPresetRaw(ctx, name))
  const extensions: Record<string, unknown> = isRecord(raw['extensions'])
    ? { ...raw['extensions'] }
    : {}
  const helper = isRecord(extensions['tavern_helper']) ? extensions['tavern_helper'] : {}
  extensions['tavern_helper'] = { ...helper, scripts: structuredClone(scriptTrees) }
  raw['extensions'] = extensions
  await writePresetRaw(ctx, name, raw)
  return scriptTrees
}
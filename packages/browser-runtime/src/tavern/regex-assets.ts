/**
 * Writes the `extensions.regex_scripts` half of a card or preset. The global
 * table and its ownership maps are updated by `saveSourceRegexScripts`; this
 * module keeps the asset export round-tripping in the original shape.
 */

import { isRecord } from '@dsc/contracts'
import { decodeCharacterCard, encodeCharacterCardJson } from '@dsh-soulmojito/format'
import { replaceCharacterCard } from './characters.js'
import { readCharacterFile, readPresetRaw, writePresetRaw } from './store.js'
import type { TavernContext } from './store.js'

const withRegexScripts = (
  extensions: Record<string, unknown>,
  scripts: readonly Readonly<Record<string, unknown>>[]
): Record<string, unknown> => {
  const next = { ...extensions }
  if (scripts.length === 0) {
    Reflect.deleteProperty(next, 'regex_scripts')
  } else {
    next['regex_scripts'] = structuredClone(scripts)
  }
  return next
}

export const writeCharacterRegexScripts = async (
  ctx: TavernContext,
  character: string,
  scripts: readonly Readonly<Record<string, unknown>>[]
): Promise<void> => {
  const file = await readCharacterFile(ctx, character)
  const raw = structuredClone(encodeCharacterCardJson(file.card)) as Record<string, unknown>
  const data = isRecord(raw['data']) ? { ...raw['data'] } : {}
  const extensions = isRecord(data['extensions']) ? { ...data['extensions'] } : {}
  data['extensions'] = withRegexScripts(extensions, scripts)
  raw['data'] = data
  await replaceCharacterCard(ctx, character, decodeCharacterCard(raw))
}

export const writePresetRegexScripts = async (
  ctx: TavernContext,
  preset: string,
  scripts: readonly Readonly<Record<string, unknown>>[]
): Promise<void> => {
  const raw = structuredClone(await readPresetRaw(ctx, preset))
  const extensions = isRecord(raw['extensions']) ? { ...raw['extensions'] } : {}
  raw['extensions'] = withRegexScripts(extensions, scripts)
  await writePresetRaw(ctx, preset, raw)
}
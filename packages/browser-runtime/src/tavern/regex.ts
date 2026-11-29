/**
 * Regex scripts. The global table lives in `regex-scripts.json`; character cards
 * and presets embed their own in `extensions.regex_scripts`. A chat sees the
 * global scripts plus the embedded ones of its card and active preset, in that
 * order, keeping the first script of each name.
 */

import type { RegexScriptEntry, RegexScriptSource, RegexScriptView } from '@dsc/contracts'
import { REGEX_PLACEMENT } from '@dsc/contracts'
import type { RegexScriptIR } from '@dsh-soulmojito/format'
import {
  listRegexScriptEntries,
  parseRegexScript,
  parseRegexScripts,
  serializeRegexScript,
} from '@dsh-soulmojito/format'
import type { Decoder } from '../protocol/decode.js'
import {
  array,
  boolean,
  integer,
  literal,
  nonEmptyString,
  nullable,
  object,
  rawObject,
  string,
  union,
} from '../protocol/decode.js'
import { readCharacter, readPresetRaw, readRegexScripts, writeRegexScripts } from './store.js'
import type { TavernContext } from './store.js'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export const toRegexScriptView = (script: RegexScriptIR): RegexScriptView => ({
  ...script,
  trimStrings: [...script.trimStrings],
  placement: [...script.placement],
  extra: script.extra === undefined ? {} : { ...script.extra },
})

const PLACEMENT_LABEL = `a regex placement id (${Object.values(REGEX_PLACEMENT)
  .map((value) => String(value))
  .join(', ')})`

/** One wire script; every declared field is required and unknown keys travel in `extra`. */
export const regexScriptSchema: Decoder<RegexScriptView> = object({
  id: string,
  scriptName: nonEmptyString,
  findRegex: nonEmptyString,
  replaceString: string,
  trimStrings: array(string),
  placement: array(union(Object.values(REGEX_PLACEMENT).map((value) => literal(value)), PLACEMENT_LABEL)),
  disabled: boolean,
  markdownOnly: boolean,
  promptOnly: boolean,
  runOnEdit: boolean,
  substituteRegex: boolean,
  minDepth: nullable(integer(0, null)),
  maxDepth: nullable(integer(0, null)),
  extra: rawObject,
})

/** The global table as stored, validated as a whole; an unreadable table is an error, never an empty list. */
export const readGlobalRegexScripts = async (ctx: TavernContext): Promise<readonly RegexScriptIR[]> =>
  parseRegexScripts(await readRegexScripts(ctx))

export const writeGlobalRegexScripts = async (
  ctx: TavernContext,
  scripts: readonly RegexScriptIR[]
): Promise<void> => {
  await writeRegexScripts(ctx, scripts.map(serializeRegexScript))
}

const toRegexScriptEntries = (
  scripts: readonly RegexScriptIR[],
  source: RegexScriptSource,
  sourceName: string | null
): readonly RegexScriptEntry[] =>
  scripts.map((script) => ({ script: toRegexScriptView(script), source, sourceName }))
/**
 * Turns a wire script back into IR. The `extra` bag is spread first so a stale
 * copy of a known field inside it can never shadow the named value.
 */
export const toRegexScriptIr = (view: RegexScriptView, index: number): RegexScriptIR => {
  const { extra, ...fields } = view
  try {
    return parseRegexScript({ ...extra, ...fields }, index)
  } catch (cause) {
    throw new Error(`Regex script "${view.scriptName}" is invalid: ${errorText(cause)}`, { cause })
  }
}

export interface RejectedRegexScript {
  /** Position in the embedded list; null when the whole extension was unusable. */
  readonly index: number | null
  readonly scriptName: string | null
  readonly message: string
}

export interface ParsedEmbeddedRegexScripts {
  readonly scripts: readonly RegexScriptIR[]
  readonly rejected: readonly RejectedRegexScript[]
}

const embeddedNameOf = (raw: unknown): string | null => {
  if (!isRecord(raw)) {
    return null
  }
  for (const key of ['scriptName', 'script_name']) {
    const value = raw[key]
    if (typeof value === 'string' && value !== '') {
      return value
    }
  }
  return null
}

/** How a rejected entry is pointed at: by name and index, or as the whole extension. */
const rejectedLabel = (rejected: RejectedRegexScript): string => {
  if (rejected.index === null) {
    return 'the whole extension'
  }
  const at = `index ${String(rejected.index)}`
  return rejected.scriptName === null ? `the script at ${at}` : `the script "${rejected.scriptName}" (${at})`
}

/**
 * Parses the scripts embedded in a card or preset one by one: an invalid entry
 * is rejected on its own and reported, never failing its valid neighbours.
 */
export const parseEmbeddedRegexScripts = (raw: unknown): ParsedEmbeddedRegexScripts => {
  let entries: unknown[]
  try {
    entries = listRegexScriptEntries(raw)
  } catch (cause) {
    return {
      scripts: [],
      rejected: [{ index: null, scriptName: null, message: errorText(cause) }],
    }
  }
  const scripts: RegexScriptIR[] = []
  const rejected: RejectedRegexScript[] = []
  entries.forEach((entry, index) => {
    try {
      scripts.push(parseRegexScript(entry, index))
    } catch (cause) {
      rejected.push({ index, scriptName: embeddedNameOf(entry), message: errorText(cause) })
    }
  })
  return { scripts, rejected }
}

/** A human-readable rejection that names the owner and the script. */
export const regexRejectionMessage = (
  rejected: RejectedRegexScript,
  source: RegexScriptSource,
  sourceName: string
): string =>
  `Skipped an invalid regex script embedded in ${source} "${sourceName}": ${rejectedLabel(rejected)}: ${rejected.message}`

const embeddedRegexScriptsOf = (extensions: unknown): unknown | undefined => {
  if (!isRecord(extensions)) {
    return undefined
  }
  const raw = extensions['regex_scripts']
  return raw === undefined || raw === null ? undefined : raw
}

/** A collected script together with the asset it came from. */
export interface CollectedRegexScript {
  readonly script: RegexScriptIR
  readonly source: RegexScriptSource
  /** Owning character or preset name; null for global scripts. */
  readonly sourceName: string | null
}

const collectRegexScriptsFrom = async (
  ctx: TavernContext,
  character: string | null,
  presetName: string | null,
  onWarning: (message: string) => void
): Promise<readonly CollectedRegexScript[]> => {
  const seen = new Set<string>()
  const collected: CollectedRegexScript[] = []
  const add = (scripts: readonly RegexScriptIR[], source: RegexScriptSource, owner: string | null): void => {
    for (const script of scripts) {
      if (seen.has(script.scriptName)) {
        continue
      }
      seen.add(script.scriptName)
      collected.push({ script, source, sourceName: owner })
    }
  }
  const addEmbedded = (embedded: unknown, source: RegexScriptSource, owner: string): void => {
    if (embedded === undefined) {
      return
    }
    const parsed = parseEmbeddedRegexScripts(embedded)
    for (const rejected of parsed.rejected) {
      onWarning(regexRejectionMessage(rejected, source, owner))
    }
    add(parsed.scripts, source, owner)
  }
  add(await readGlobalRegexScripts(ctx), 'global', null)
  if (character !== null) {
    const { card } = await readCharacter(ctx, character)
    addEmbedded(embeddedRegexScriptsOf(card.data.extensions), 'character', character)
  }
  if (presetName !== null && presetName !== '') {
    // The raw object is read because a non chat-completion preset can embed scripts too.
    const preset = await readPresetRaw(ctx, presetName)
    addEmbedded(embeddedRegexScriptsOf(preset['extensions']), 'preset', presetName)
  }
  return collected
}

/**
 * Every script that applies to a chat, in application order: the global table,
 * then the scripts embedded in the character card, then those embedded in the
 * preset. `character` and `presetName` select the embedded sources; null skips
 * that source. A script name seen earlier wins, as in DSH. Invalid embedded
 * entries are skipped and reported through `onWarning`.
 */
export const collectRegexScripts = async (
  ctx: TavernContext,
  character: string | null,
  presetName: string | null,
  onWarning: (message: string) => void
): Promise<readonly RegexScriptIR[]> =>
  (await collectRegexScriptsFrom(ctx, character, presetName, onWarning)).map((entry) => entry.script)

/** The same collection as wire views, each tagged with the asset it came from. */
export const collectRegexScriptEntries = async (
  ctx: TavernContext,
  character: string | null,
  presetName: string | null,
  onWarning: (message: string) => void
): Promise<readonly RegexScriptEntry[]> =>
  (await collectRegexScriptsFrom(ctx, character, presetName, onWarning)).map((entry) => ({
    script: toRegexScriptView(entry.script),
    source: entry.source,
    sourceName: entry.sourceName,
  }))

/** Overlay by script name: a script replaces the same-name entry in place, a new name is appended. */
export const mergeRegexScriptsByName = (
  base: readonly RegexScriptIR[],
  overlay: readonly RegexScriptIR[]
): readonly RegexScriptIR[] => {
  const merged = [...base]
  for (const script of overlay) {
    const index = merged.findIndex((candidate) => candidate.scriptName === script.scriptName)
    if (index === -1) {
      merged.push(script)
    } else {
      merged[index] = script
    }
  }
  return merged
}

const assertUniqueRegexScripts = (scripts: readonly RegexScriptIR[]): void => {
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const script of scripts) {
    if (ids.has(script.id)) {
      throw new Error(`Two regex scripts share the id "${script.id}"`)
    }
    if (names.has(script.scriptName)) {
      throw new Error(`Two regex scripts share the name "${script.scriptName}"`)
    }
    ids.add(script.id)
    names.add(script.scriptName)
  }
}

/** Replaces the global table with the given scripts after validating them as a whole. */
export const replaceGlobalRegexScripts = async (
  ctx: TavernContext,
  views: readonly RegexScriptView[]
): Promise<readonly RegexScriptEntry[]> => {
  const scripts = views.map(toRegexScriptIr)
  assertUniqueRegexScripts(scripts)
  await writeGlobalRegexScripts(ctx, scripts)
  return toRegexScriptEntries(scripts, 'global', null)
}

/** Parses an ST regex export of any accepted shape; one invalid script rejects the whole import. */
export const parseImportedRegexScripts = (input: unknown): readonly RegexScriptIR[] => {
  let entries: unknown[]
  try {
    entries = listRegexScriptEntries(input)
  } catch (cause) {
    throw new Error(`Regex import failed: ${errorText(cause)}`, { cause })
  }
  return entries.map((entry, index) => {
    try {
      return parseRegexScript(entry, index)
    } catch (cause) {
      const which = rejectedLabel({ index, scriptName: embeddedNameOf(entry), message: errorText(cause) })
      throw new Error(`Regex import rejected: ${which} is invalid: ${errorText(cause)}`, { cause })
    }
  })
}

/** Merges an ST regex export into the global table by script name and returns the table. */
export const importGlobalRegexScripts = async (
  ctx: TavernContext,
  input: unknown
): Promise<readonly RegexScriptEntry[]> => {
  const imported = parseImportedRegexScripts(input)
  const merged = mergeRegexScriptsByName(await readGlobalRegexScripts(ctx), imported)
  await writeGlobalRegexScripts(ctx, merged)
  return toRegexScriptEntries(merged, 'global', null)
}

export const exportGlobalRegexScripts = async (
  ctx: TavernContext
): Promise<{ readonly fileName: string; readonly json: readonly unknown[] }> => ({
  fileName: 'regex-scripts.json',
  json: (await readGlobalRegexScripts(ctx)).map(serializeRegexScript),
})

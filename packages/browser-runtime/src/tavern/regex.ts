/**
 * Regex scripts. The global table lives in `regex-scripts.json`; character cards
 * and presets embed their own in `extensions.regex_scripts`. A chat sees the
 * global scripts plus the embedded ones of its card and active preset, in that
 * order, keeping the first script of each name.
 */

import type {
  RegexScriptEntry,
  RegexScriptOwner,
  RegexScriptSource,
  RegexScriptView,
} from '@dsc/contracts'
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
import {
  listCharacterFiles,
  listPresets,
  readCharacter,
  readPresetRaw,
  readRegexScripts,
  writeRegexScripts,
} from './store.js'
import type { TavernContext } from './store.js'
import { readTavernState, updateTavernState } from './state.js'
import type { TavernState } from './state.js'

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

/** The two ownership tables; a script id appears in at most one of them. */
interface RegexOwnerMaps {
  readonly cards: Readonly<Record<string, string>>
  readonly presets: Readonly<Record<string, string>>
}

const ownerMapsOf = (state: TavernState): RegexOwnerMaps => ({
  cards: state.regexScriptOwners,
  presets: state.regexScriptPresetOwners,
})

/** The owning asset of a script id; a card entry wins if both tables name the id. */
const ownerOf = (maps: RegexOwnerMaps, id: string): RegexScriptOwner | null => {
  const card = maps.cards[id]
  if (card !== undefined) {
    return { kind: 'character', name: card }
  }
  const preset = maps.presets[id]
  return preset === undefined ? null : { kind: 'preset', name: preset }
}

/** True when the script is unowned or its owner is the active character/preset. */
const ownerMatches = (
  owner: RegexScriptOwner | null,
  character: string | null,
  presetName: string | null
): boolean => {
  if (owner === null) {
    return true
  }
  return owner.kind === 'character' ? owner.name === character : owner.name === presetName
}

const toRegexScriptEntry = (
  script: RegexScriptIR,
  source: RegexScriptSource,
  owner: RegexScriptOwner | null,
  active: boolean
): RegexScriptEntry => ({
  script: toRegexScriptView(script),
  source,
  sourceName: owner === null ? null : owner.name,
  owner,
  active,
})

/** Drops ownership of scripts that no longer exist in the table. */
const pruneOwners = (
  maps: RegexOwnerMaps,
  scripts: readonly RegexScriptIR[]
): RegexOwnerMaps => {
  const ids = new Set(scripts.map((script) => script.id))
  const cards = Object.fromEntries(Object.entries(maps.cards).filter(([id]) => ids.has(id)))
  const presets = Object.fromEntries(Object.entries(maps.presets).filter(([id]) => ids.has(id)))
  return { cards, presets }
}

const sameOwnerMaps = (left: RegexOwnerMaps, right: RegexOwnerMaps): boolean =>
  JSON.stringify(left.cards) === JSON.stringify(right.cards) &&
  JSON.stringify(left.presets) === JSON.stringify(right.presets)

/** Writes the ownership tables back when the prune changed anything. */
const saveOwners = async (ctx: TavernContext, maps: RegexOwnerMaps): Promise<void> => {
  await updateTavernState(ctx, (state) => {
    if (sameOwnerMaps(ownerMapsOf(state), maps)) {
      return state
    }
    return {
      ...state,
      regexScriptOwners: maps.cards,
      regexScriptPresetOwners: maps.presets,
    }
  })
}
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

export const embeddedRegexScriptsOf = (extensions: unknown): unknown | undefined => {
  if (!isRecord(extensions)) {
    return undefined
  }
  const raw = extensions['regex_scripts']
  return raw === undefined || raw === null ? undefined : raw
}

/** A collected script together with the asset whose activation enables it. */
interface CollectedRegexScript {
  readonly script: RegexScriptIR
  readonly source: RegexScriptSource
  /** Owning asset; null for a global script. */
  readonly owner: RegexScriptOwner | null
}

const OWNERSHIP_VERSION = 1

/**
 * One-time scan for workspaces written before ownership existed: a global
 * script whose body still matches an embedded card/preset script is attached
 * to that source. Edited copies and genuinely global scripts stay unowned.
 */
const ensureRegexOwnership = async (ctx: TavernContext): Promise<TavernState> => {
  const state = await readTavernState(ctx)
  if (state.regexOwnershipVersion >= OWNERSHIP_VERSION) {
    return state
  }
  const scripts = [...(await readGlobalRegexScripts(ctx))]
  const cards: Record<string, string> = { ...state.regexScriptOwners }
  const presets: Record<string, string> = { ...state.regexScriptPresetOwners }
  const claimed = new Set([...Object.keys(cards), ...Object.keys(presets)])
  let changed = false
  const assign = (id: string, kind: RegexScriptOwner['kind'], name: string): void => {
    claimed.add(id)
    if (kind === 'character') {
      cards[id] = name
      Reflect.deleteProperty(presets, id)
      return
    }
    presets[id] = name
    Reflect.deleteProperty(cards, id)
  }
  const apply = (incoming: readonly RegexScriptIR[], kind: RegexScriptOwner['kind'], name: string): void => {
    for (const script of incoming) {
      const match = scripts.find(
        (candidate) =>
          !claimed.has(candidate.id) &&
          candidate.scriptName === script.scriptName &&
          sameRegexContent(candidate, script)
      )
      if (match !== undefined) {
        assign(match.id, kind, name)
        continue
      }
      const alreadyOwned = scripts.some((candidate) =>
        candidate.scriptName === script.scriptName &&
        (kind === 'character' ? cards[candidate.id] === name : presets[candidate.id] === name)
      )
      if (alreadyOwned) {
        continue
      }
      // Old imports merged same-name scripts away or never materialized presets:
      // give this source its own entity instead of taking someone else's switch.
      const id = uniqueRegexScriptId(script.id, scripts)
      scripts.push({ ...script, id })
      assign(id, kind, name)
      changed = true
    }
  }
  for (const file of await listCharacterFiles(ctx)) {
    const embedded = embeddedRegexScriptsOf(file.card.data.extensions)
    if (embedded !== undefined) {
      apply(parseEmbeddedRegexScripts(embedded).scripts, 'character', file.card.data.name)
    }
  }
  for (const summary of await listPresets(ctx)) {
    const raw = await readPresetRaw(ctx, summary.name)
    const embedded = embeddedRegexScriptsOf(raw['extensions'])
    if (embedded !== undefined) {
      apply(parseEmbeddedRegexScripts(embedded).scripts, 'preset', summary.name)
    }
  }
  if (changed) {
    await writeGlobalRegexScripts(ctx, scripts)
  }
  const owners = pruneOwners({ cards, presets }, scripts)
  return updateTavernState(ctx, (current) =>
    current.regexOwnershipVersion >= OWNERSHIP_VERSION
      ? current
      : {
          ...current,
          regexScriptOwners: owners.cards,
          regexScriptPresetOwners: owners.presets,
          regexOwnershipVersion: OWNERSHIP_VERSION,
        }
  )
}

const collectRegexScriptsFrom = async (
  ctx: TavernContext,
  character: string | null,
  presetName: string | null,
  onWarning: (message: string) => void
): Promise<readonly CollectedRegexScript[]> => {
  const state = await ensureRegexOwnership(ctx)
  const owners = ownerMapsOf(state)
  const seen = new Set<string>()
  const collected: CollectedRegexScript[] = []
  const add = (
    scripts: readonly RegexScriptIR[],
    source: RegexScriptSource,
    owner: RegexScriptOwner | null
  ): void => {
    for (const script of scripts) {
      if (seen.has(script.scriptName)) {
        continue
      }
      seen.add(script.scriptName)
      collected.push({ script, source, owner })
    }
  }
  const addEmbedded = (embedded: unknown, source: RegexScriptSource, owner: RegexScriptOwner): void => {
    if (embedded === undefined) {
      return
    }
    const parsed = parseEmbeddedRegexScripts(embedded)
    for (const rejected of parsed.rejected) {
      onWarning(regexRejectionMessage(rejected, source, owner.name))
    }
    add(parsed.scripts, source, owner)
  }
  const card = character === null ? null : (await readCharacter(ctx, character)).card
  const cardScripts: RegexScriptIR[] = []
  if (card !== null) {
    const embedded = embeddedRegexScriptsOf(card.data.extensions)
    if (embedded !== undefined) {
      const parsed = parseEmbeddedRegexScripts(embedded)
      for (const rejected of parsed.rejected) {
        onWarning(regexRejectionMessage(rejected, 'character', character ?? ''))
      }
      cardScripts.push(...parsed.scripts)
    }
  }
  const cardOrder = new Map<string, number>()
  cardScripts.forEach((script, index) => {
    if (!cardOrder.has(script.scriptName)) {
      cardOrder.set(script.scriptName, index)
    }
  })
  const globals = (await readGlobalRegexScripts(ctx))
    .map((script, index) => ({ script, index, owner: ownerOf(owners, script.id) }))
    .filter((entry) => ownerMatches(entry.owner, character, presetName))
    .sort((left, right) => {
      const leftCard = left.owner?.kind === 'character'
      const rightCard = right.owner?.kind === 'character'
      if (leftCard !== rightCard) {
        return leftCard ? 1 : -1
      }
      if (leftCard) {
        const leftOrder = cardOrder.get(left.script.scriptName)
        const rightOrder = cardOrder.get(right.script.scriptName)
        if (leftOrder !== undefined && rightOrder !== undefined && leftOrder !== rightOrder) {
          return leftOrder - rightOrder
        }
        if (leftOrder !== undefined && rightOrder === undefined) {
          return -1
        }
        if (leftOrder === undefined && rightOrder !== undefined) {
          return 1
        }
      }
      return left.index - right.index
    })
  for (const entry of globals) {
    add([entry.script], 'global', entry.owner)
  }
  if (character !== null) {
    add(cardScripts, 'character', { kind: 'character', name: character })
  }
  if (presetName !== null && presetName !== '') {
    // The raw object is read because a non chat-completion preset can embed scripts too.
    const preset = await readPresetRaw(ctx, presetName)
    addEmbedded(embeddedRegexScriptsOf(preset['extensions']), 'preset', {
      kind: 'preset',
      name: presetName,
    })
  }
  return collected
}

/**
 * Every script that applies to a chat, in application order: global scripts
 * (unowned plus those owned by the current card/preset), then the card's
 * embedded scripts, then the preset's. `character` and `presetName` select the
 * sources; null skips that source. A script name seen earlier wins. Invalid
 * embedded entries are skipped and reported through `onWarning`.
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
  (await collectRegexScriptsFrom(ctx, character, presetName, onWarning)).map((entry) =>
    toRegexScriptEntry(entry.script, entry.source, entry.owner, true)
  )

/**
 * The whole stored table with ownership annotations, for the library panel.
 * `active` says whether the script would run for the given card and preset.
 */
export const listGlobalRegexScriptEntries = async (
  ctx: TavernContext,
  character: string | null,
  presetName: string | null
): Promise<readonly RegexScriptEntry[]> => {
  const state = await ensureRegexOwnership(ctx)
  const owners = ownerMapsOf(state)
  return (await readGlobalRegexScripts(ctx)).map((script) => {
    const owner = ownerOf(owners, script.id)
    return toRegexScriptEntry(script, 'global', owner, ownerMatches(owner, character, presetName))
  })
}

/** Whether two scripts would do the same thing; used to recognize an old unowned copy. */
function sameRegexContent(left: RegexScriptIR, right: RegexScriptIR): boolean {
  return (
    left.findRegex === right.findRegex &&
    left.replaceString === right.replaceString &&
    JSON.stringify(left.trimStrings) === JSON.stringify(right.trimStrings)
  )
}

function uniqueRegexScriptId(base: string, scripts: readonly RegexScriptIR[]): string {
  const used = new Set(scripts.map((script) => script.id))
  const seed = base.trim() !== '' ? base : 'regex'
  if (!used.has(seed)) {
    return seed
  }
  let counter = 2
  while (used.has(`${seed}#${String(counter)}`)) {
    counter += 1
  }
  return `${seed}#${String(counter)}`
}

interface AppliedSourceRegexScripts {
  readonly scripts: readonly RegexScriptIR[]
  readonly cards: Readonly<Record<string, string>>
  readonly presets: Readonly<Record<string, string>>
}

/**
 * Merges one asset's embedded scripts into the global table. Same-name scripts
 * owned by the same asset are updated in place; same-name scripts of another
 * source get their own entry, so two cards never fight over one switch.
 */
const applySourceRegexScripts = (
  current: readonly RegexScriptIR[],
  owners: RegexOwnerMaps,
  source: RegexScriptOwner,
  incoming: readonly RegexScriptIR[]
): AppliedSourceRegexScripts => {
  const scripts = [...current]
  const cards: Record<string, string> = { ...owners.cards }
  const presets: Record<string, string> = { ...owners.presets }
  const ownerName = (id: string): string | undefined => cards[id] ?? presets[id]
  const ownedBySource = (entry: RegexScriptIR): boolean =>
    source.kind === 'character' ? cards[entry.id] === source.name : presets[entry.id] === source.name
  const assign = (id: string): void => {
    if (source.kind === 'character') {
      cards[id] = source.name
      Reflect.deleteProperty(presets, id)
      return
    }
    presets[id] = source.name
    Reflect.deleteProperty(cards, id)
  }
  for (const script of incoming) {
    let index = scripts.findIndex((entry) => entry.scriptName === script.scriptName && ownedBySource(entry))
    if (index < 0) {
      // Re-import of the same source usually keeps the id; claim an unowned copy by id and name.
      index = scripts.findIndex(
        (entry) =>
          entry.id === script.id &&
          entry.scriptName === script.scriptName &&
          ownerName(entry.id) === undefined
      )
    }
    if (index >= 0) {
      const id = scripts[index]!.id
      scripts[index] = { ...script, id }
      assign(id)
      continue
    }
    const id = uniqueRegexScriptId(script.id, scripts)
    scripts.push({ ...script, id })
    assign(id)
  }
  return { scripts, cards, presets }
}

/**
 * Imports the `extensions.regex_scripts` of a card or preset: invalid entries
 * are reported and skipped, the valid ones are materialized with an owner so
 * they apply only while that asset is active. Returns the valid script count.
 */
export const importEmbeddedRegexScripts = async (
  ctx: TavernContext,
  source: RegexScriptOwner,
  embedded: unknown,
  onWarning: (message: string) => void
): Promise<number> => {
  if (embedded === undefined || embedded === null) {
    return 0
  }
  const parsed = parseEmbeddedRegexScripts(embedded)
  for (const rejected of parsed.rejected) {
    onWarning(regexRejectionMessage(rejected, source.kind, source.name))
  }
  if (parsed.scripts.length === 0) {
    return 0
  }
  const state = await readTavernState(ctx)
  const applied = applySourceRegexScripts(
    await readGlobalRegexScripts(ctx),
    ownerMapsOf(state),
    source,
    parsed.scripts
  )
  await writeGlobalRegexScripts(ctx, applied.scripts)
  await saveOwners(
    ctx,
    pruneOwners({ cards: applied.cards, presets: applied.presets }, applied.scripts)
  )
  return parsed.scripts.length
}

/** Removes the materialized scripts of a deleted character; the caller owns the file lifecycle. */
export const removeRegexScriptsOwnedBy = async (
  ctx: TavernContext,
  source: RegexScriptOwner
): Promise<number> => {
  const state = await readTavernState(ctx)
  const owners = ownerMapsOf(state)
  const table = source.kind === 'character' ? owners.cards : owners.presets
  const removed = new Set(
    Object.entries(table)
      .filter(([, name]) => name === source.name)
      .map(([id]) => id)
  )
  const scripts = await readGlobalRegexScripts(ctx)
  const remaining = scripts.filter((script) => !removed.has(script.id))
  if (remaining.length === scripts.length) {
    return 0
  }
  await writeGlobalRegexScripts(ctx, remaining)
  await saveOwners(ctx, pruneOwners(owners, remaining))
  return scripts.length - remaining.length
}

const assertUniqueRegexScripts = (scripts: readonly RegexScriptIR[]): void => {
  const ids = new Set<string>()
  for (const script of scripts) {
    if (ids.has(script.id)) {
      throw new Error(`Two regex scripts share the id "${script.id}"`)
    }
    ids.add(script.id)
  }
}

/**
 * Replaces the scripts materialized for one card or preset. The asset's own
 * `extensions.regex_scripts` is written by the caller; this only owns the
 * global table and its ownership maps.
 */
export const saveSourceRegexScripts = async (
  ctx: TavernContext,
  source: RegexScriptOwner,
  scripts: readonly RegexScriptIR[]
): Promise<readonly RegexScriptIR[]> => {
  assertUniqueRegexScripts(scripts)
  const state = await readTavernState(ctx)
  const owners = ownerMapsOf(state)
  const ownedBySource = (id: string): boolean =>
    source.kind === 'character' ? owners.cards[id] === source.name : owners.presets[id] === source.name
  const current = await readGlobalRegexScripts(ctx)
  const base = current.filter((script) => !ownedBySource(script.id))
  const cards = Object.fromEntries(Object.entries(owners.cards).filter(([id]) => !ownedBySource(id)))
  const presets = Object.fromEntries(Object.entries(owners.presets).filter(([id]) => !ownedBySource(id)))
  const applied = applySourceRegexScripts(base, { cards, presets }, source, scripts)
  await writeGlobalRegexScripts(ctx, applied.scripts)
  await saveOwners(ctx, pruneOwners({ cards: applied.cards, presets: applied.presets }, applied.scripts))
  return applied.scripts.filter((script) =>
    source.kind === 'character'
      ? applied.cards[script.id] === source.name
      : applied.presets[script.id] === source.name
  )
}

/** Replaces the global table with the given scripts after validating them as a whole. */
export const replaceGlobalRegexScripts = async (
  ctx: TavernContext,
  views: readonly RegexScriptView[]
): Promise<readonly RegexScriptEntry[]> => {
  const scripts = views.map(toRegexScriptIr)
  assertUniqueRegexScripts(scripts)
  const state = await readTavernState(ctx)
  const owners = pruneOwners(ownerMapsOf(state), scripts)
  await writeGlobalRegexScripts(ctx, scripts)
  await saveOwners(ctx, owners)
  return scripts.map((script) => {
    const owner = ownerOf(owners, script.id)
    return toRegexScriptEntry(
      script,
      'global',
      owner,
      ownerMatches(owner, state.activeCharacter, state.activePreset)
    )
  })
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
  const current = await readGlobalRegexScripts(ctx)
  const importedNames = new Set(imported.map((script) => script.scriptName))
  const cleared = new Set([
    ...imported.map((script) => script.id),
    ...current.filter((script) => importedNames.has(script.scriptName)).map((script) => script.id),
  ])
  const merged = [
    ...current.filter((script) => !importedNames.has(script.scriptName)),
    ...imported,
  ]
  const state = await readTavernState(ctx)
  const owners = ownerMapsOf(state)
  const released: RegexOwnerMaps = {
    cards: Object.fromEntries(Object.entries(owners.cards).filter(([id]) => !cleared.has(id))),
    presets: Object.fromEntries(Object.entries(owners.presets).filter(([id]) => !cleared.has(id))),
  }
  const pruned = pruneOwners(released, merged)
  await writeGlobalRegexScripts(ctx, merged)
  await saveOwners(ctx, pruned)
  return merged.map((script) => {
    const owner = ownerOf(pruned, script.id)
    return toRegexScriptEntry(
      script,
      'global',
      owner,
      ownerMatches(owner, state.activeCharacter, state.activePreset)
    )
  })
}

export const exportGlobalRegexScripts = async (
  ctx: TavernContext
): Promise<{ readonly fileName: string; readonly json: readonly unknown[] }> => ({
  fileName: 'regex-scripts.json',
  json: (await readGlobalRegexScripts(ctx)).map(serializeRegexScript),
})

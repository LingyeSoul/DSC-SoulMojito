/**
 * Deterministic MVU settlement for the browser chat runtime.
 *
 * Ported from upstream DSH-SoulMojito `agent-tavern/mvu-compat.ts` (block
 * detection, tolerant JSON parsing and the lenient JSON Patch used by imported
 * MVU cards) plus the receipt core of `mvu.ts` (leaf diff, bounded ring). Every
 * function here is pure: it takes values and returns new values, so the
 * generation handler can run it while building the single chat CAS write.
 *
 * Display policy mirrors upstream: the stored reply keeps the
 * `<UpdateVariable>` block (and gains `<StatusPlaceHolderImpl/>` when the card
 * declares that pipeline), while the transcript display strips the control
 * block. `stripMvuDisplayControl` is the display half.
 *
 * Settlement triggers on the block itself, not on the card declaration. The
 * browser runtime does not run card scripts, so a preset or prompt may be the
 * source of the protocol; a declared card still gets upstream's seed
 * (`initialized_lorebooks` + stat skeleton), an undeclared card is settled as
 * written.
 *
 * The settlement runs the card-declared guard and rule phase before the diff:
 * `$schema` structure/type/enum/range/step/read-only checks live in
 * `mvu-guard.ts`, and `$rules` conditional writes live in `mvu-rules.ts`.
 * Receipts keep the leaf diff, guard/rule notes and failures; the newest valid
 * receipt can be undone, and a stored reply's patch can be retried, both through
 * the RPC layer.
 *
 * Still out of scope:
 * - Card script execution: detection only looks for the declarations
 *   (MagVarUpdate / registerMvuSchema / `<UpdateVariable>`), it does not run
 *   the card's MVU runtime.
 * - Swipe re-settlement: undo/retry act on the stored receipt and message text;
 *   switching a swipe does not re-run a settlement.
 */

import type { CharacterCardIR } from '@dsh-soulmojito/format'
import {
  type MvuJsonObject,
  getMvuTreePath,
  guardMvuWrite,
  isMvuPlainObject,
  mvuGuardSchemaFor,
  mvuValuesEqual,
  readMvuSchema,
  stripMvuControl,
} from './mvu-guard.js'
import { applyMvuRules, mergeMvuRuleNotes } from './mvu-rules.js'

export type { MvuJsonObject }
export { mvuValuesEqual }

/** One leaf-level change; an absent side means the path was added or removed. */
export interface MvuVariableChange {
  readonly name: string
  readonly before?: unknown
  readonly after?: unknown
  readonly reason?: string
}

/**
 * - `updated`: the patch changed the variable tree and nothing failed;
 * - `unchanged`: the patch applied without changing a value;
 * - `failed`: parsing or at least one operation failed (the rest still applied).
 */
export type MvuReceiptStatus = 'updated' | 'unchanged' | 'failed'

export interface MvuReceipt {
  readonly at: string
  readonly turnKey: string
  readonly status: MvuReceiptStatus
  readonly changes: readonly MvuVariableChange[]
  readonly failures: readonly string[]
  /** Set when the settlement was undone; the receipt stays in the ring as history. */
  readonly undoneAt?: string
}

export interface MvuPatchParse {
  readonly found: boolean
  /** Operations in document order; empty when the body is missing or unreadable. */
  readonly ops: readonly unknown[]
  /** Why the body could not be read, or null when it parsed. */
  readonly error: string | null
}

export interface MvuPatchApplication {
  readonly value: MvuJsonObject
  readonly applied: number
  readonly failures: readonly string[]
}

export interface MvuSettlementInput {
  readonly text: string
  readonly variables: unknown
  readonly card: CharacterCardIR | undefined
  readonly turnKey: string
  readonly at: string
  readonly receipts: readonly MvuReceipt[]
  /** `chat_metadata.initial_variables`: the world-book `[InitialVariables]` fallback for `$schema` / `$rules`. */
  readonly initialVariables?: unknown
  /** True only when the workspace trust switch allows arbitrary JS in `$rules`. */
  readonly allowRuleScripts: boolean
}

export interface MvuSettlement {
  readonly variables: MvuJsonObject
  readonly receipts: readonly MvuReceipt[]
  /** The receipt this settlement appended; null when the reply carried no patch. */
  readonly receipt: MvuReceipt | null
  readonly failures: readonly string[]
}

/** Bounded ring size, matching upstream `MVU_RECEIPTS_LIMIT`. */
export const MVU_RECEIPTS_LIMIT = 20

export const MVU_STATUS_PLACEHOLDER = '<StatusPlaceHolderImpl/>'

const UPDATE_BLOCK = /<UpdateVariable(?:Variable)?\b[^>]*>([\s\S]*?)<\/UpdateVariable(?:Variable)?\s*>/i
const JSON_PATCH_BLOCK = /<JSONPatch\b[^>]*>([\s\S]*?)<\/JSONPatch\s*>/i
const UPDATE_BLOCK_PRESENCE = /<UpdateVariable(?:Variable)?\b/i
const MVU_DECLARATION = /MagVarUpdate|registerMvuSchema|mvu_zod/
const DISPLAY_CONTROL = /<UpdateVariable|<\/UpdateVariable|<StatusPlaceHolder/i
const DISPLAY_BLOCK = /<UpdateVariable(?:Variable)?\b[^>]*>[\s\S]*?<\/UpdateVariable(?:Variable)?\s*>/gi
const DISPLAY_STRAY_CLOSE = /<\/UpdateVariable(?:Variable)?\s*>/gi
const DISPLAY_PLACEHOLDER = /<StatusPlaceHolder(?:Impl|READY)\s*\/?>/gi

const isRecord = (value: unknown): value is MvuJsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const plainObject = (value: unknown): MvuJsonObject | undefined => (isRecord(value) ? value : undefined)

/* ----------------------------- card declarations ---------------------------- */

/** Collect `content` strings from a (possibly nested) tavern_helper script tree. */
const scriptContentsOf = (scripts: readonly unknown[]): string[] => {
  const contents: string[] = []
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item)
      }
      return
    }
    if (!isRecord(value)) {
      return
    }
    if (typeof value['content'] === 'string') {
      contents.push(value['content'])
    }
    if (Array.isArray(value['scripts'])) {
      walk(value['scripts'])
    }
  }
  walk(scripts)
  return contents
}

const regexSourcesOf = (card: CharacterCardIR | undefined): string[] => {
  const raw = card?.data.extensions?.['regex_scripts']
  if (!Array.isArray(raw)) {
    return []
  }
  return raw.flatMap((script) => {
    const entry = plainObject(script)
    if (entry === undefined) {
      return []
    }
    return [`${String(entry['findRegex'] ?? '')}\n${String(entry['replaceString'] ?? '')}`]
  })
}

/**
 * Whether the card declares the MVU output protocol. Mirrors upstream
 * `cardUsesJsrMvu`: tavern_helper scripts (now including nested folders),
 * regex scripts and character-book entries are the three declaration sites.
 */
export const cardDeclaresMvu = (card: CharacterCardIR | undefined): boolean => {
  if (card === undefined) {
    return false
  }
  const helper = plainObject(card.data.extensions?.['tavern_helper'])
  const scripts = Array.isArray(helper?.['scripts']) ? helper['scripts'] : []
  if (scriptContentsOf(scripts).some((content) => MVU_DECLARATION.test(content))) {
    return true
  }
  if (regexSourcesOf(card).some((source) => source.includes('StatusPlaceHolderImpl') || UPDATE_BLOCK_PRESENCE.test(source))) {
    return true
  }
  const entries = card.data.characterBook?.entries ?? []
  return entries.some((entry) => {
    if (typeof entry.content !== 'string') {
      return false
    }
    return UPDATE_BLOCK_PRESENCE.test(entry.content) || /getvar\(['"]stat_data['"]\)/.test(entry.content)
  })
}

/** Whether the card has the `<StatusPlaceHolderImpl/>` display pipeline. */
export const cardUsesStatusPlaceholder = (card: CharacterCardIR | undefined): boolean =>
  regexSourcesOf(card).some((source) => source.includes('StatusPlaceHolderImpl'))

/* --------------------------------- parsing --------------------------------- */

export const hasMvuUpdateBlock = (text: string): boolean => UPDATE_BLOCK_PRESENCE.test(text)

/** Remove `//` and `/* *\/` comments outside JSON strings; models write them in patch arrays. */
const stripJsonComments = (source: string): string => {
  let out = ''
  let inString = false
  let escaped = false
  for (let index = 0; index < source.length; index += 1) {
    const ch = source[index]!
    const next = source[index + 1]
    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        index += 1
      }
      out += '\n'
      continue
    }
    if (ch === '/' && next === '*') {
      index += 2
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        index += 1
      }
      index += 1
      continue
    }
    out += ch
  }
  return out
}

/** Tolerant JSON read: fences, prose around the value, smart quotes, trailing commas, single quotes. */
const parseLooseJson = (source: string): unknown => {
  try {
    return JSON.parse(source)
  } catch {
    // Fall through to the cleanup passes.
  }
  let cleaned = source.trim()
  const fence = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/)
  if (fence !== null) {
    cleaned = fence[1]!.trim()
  }
  const first = cleaned.search(/[[{]/)
  if (first > 0) {
    cleaned = cleaned.slice(first)
  }
  const last = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'))
  if (last >= 0 && last < cleaned.length - 1) {
    cleaned = cleaned.slice(0, last + 1)
  }
  cleaned = cleaned
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/,\s*([}\]])/g, '$1')
  try {
    return JSON.parse(cleaned)
  } catch {
    // Fall through to the single-quote pass.
  }
  if (!cleaned.includes('"')) {
    try {
      return JSON.parse(cleaned.replace(/'([^']*)'/g, '"$1"'))
    } catch {
      // Fall through to the shared failure.
    }
  }
  throw new Error('not valid JSON even after cleanup')
}

/** Detect the first `<UpdateVariable>` block and read its `<JSONPatch>` array. */
export const parseMvuPatch = (text: string): MvuPatchParse => {
  const block = UPDATE_BLOCK.exec(text)
  if (block === null) {
    return { found: false, ops: [], error: null }
  }
  const patch = JSON_PATCH_BLOCK.exec(block[1] ?? '')
  if (patch === null) {
    return { found: true, ops: [], error: 'UpdateVariable block has no JSONPatch body' }
  }
  try {
    const parsed = parseLooseJson(stripJsonComments(patch[1] ?? ''))
    if (!Array.isArray(parsed)) {
      return { found: true, ops: [], error: 'JSONPatch body is not an array' }
    }
    return { found: true, ops: parsed, error: null }
  } catch (cause) {
    return {
      found: true,
      ops: [],
      error: `JSONPatch parse failed: ${cause instanceof Error ? cause.message : String(cause)}`,
    }
  }
}

/* ------------------------------- JSON Patch -------------------------------- */

interface PatchOp {
  readonly op?: unknown
  readonly path?: unknown
  readonly from?: unknown
  readonly value?: unknown
}

interface PatchTarget {
  readonly parent: MvuJsonObject | unknown[]
  readonly key: string
}

const decodePointer = (pointer: unknown): string[] | undefined => {
  if (typeof pointer !== 'string') {
    return undefined
  }
  if (pointer === '') {
    return []
  }
  if (!pointer.startsWith('/')) {
    return undefined
  }
  return pointer
    .slice(1)
    .split('/')
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
}

const segmentsOf = (op: string, pointer: unknown, failures: string[]): string[] | undefined => {
  const segments = decodePointer(pointer)
  if (segments === undefined) {
    failures.push(`${op}: invalid path ${String(pointer)}`)
    return undefined
  }
  if (
    segments.some(
      (segment) => segment === '__proto__' || segment === 'prototype' || segment === 'constructor'
    )
  ) {
    failures.push(`${op}: forbidden path segment in ${String(pointer)}`)
    return undefined
  }
  return segments
}

const readPath = (root: unknown, segments: readonly string[]): unknown => {
  let cursor: unknown = root
  for (const segment of segments) {
    if (Array.isArray(cursor)) {
      const index = Number(segment)
      if (!Number.isInteger(index)) {
        return undefined
      }
      cursor = cursor[index]
    } else if (isRecord(cursor)) {
      cursor = cursor[segment]
    } else {
      return undefined
    }
  }
  return cursor
}

/** Values that land on a numeric field may arrive as strings (`z.coerce.number()` output). */
const coercePatchValue = (next: unknown, current: unknown): unknown => {
  if (typeof next !== 'string' || next.trim() === '') {
    return next
  }
  if (typeof current !== 'number') {
    return next
  }
  const numeric = Number(next)
  return Number.isFinite(numeric) ? numeric : next
}

const resolveParent = (root: MvuJsonObject, segments: readonly string[]): PatchTarget | undefined => {
  if (segments.length === 0) {
    return undefined
  }
  let cursor: MvuJsonObject | unknown[] = root
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index]!
    if (Array.isArray(cursor)) {
      const arrayIndex = Number(segment)
      if (!Number.isInteger(arrayIndex) || arrayIndex < 0) {
        return undefined
      }
      const existing = cursor[arrayIndex]
      if (existing === null || typeof existing !== 'object') {
        return undefined
      }
      cursor = existing as MvuJsonObject | unknown[]
    } else {
      const existing = cursor[segment]
      if (existing === null || typeof existing !== 'object') {
        return undefined
      }
      cursor = existing as MvuJsonObject | unknown[]
    }
  }
  return { parent: cursor, key: segments[segments.length - 1]! }
}

/** Resolve the parent, creating missing intermediate objects (or arrays for numeric keys). */
const ensureParent = (root: MvuJsonObject, segments: readonly string[]): PatchTarget | undefined => {
  if (segments.length === 0) {
    return undefined
  }
  let cursor: MvuJsonObject | unknown[] = root
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index]!
    const next = segments[index + 1]!
    const wantsArray = next === '-' || /^\d+$/.test(next)
    if (Array.isArray(cursor)) {
      const arrayIndex = Number(segment)
      if (!Number.isInteger(arrayIndex) || arrayIndex < 0) {
        return undefined
      }
      const existing = cursor[arrayIndex]
      if (existing === null || typeof existing !== 'object') {
        cursor[arrayIndex] = wantsArray ? [] : {}
      }
      cursor = cursor[arrayIndex] as MvuJsonObject | unknown[]
    } else {
      const existing = cursor[segment]
      if (existing === null || typeof existing !== 'object') {
        cursor[segment] = wantsArray ? [] : {}
      }
      cursor = cursor[segment] as MvuJsonObject | unknown[]
    }
  }
  return { parent: cursor, key: segments[segments.length - 1]! }
}

const cloneValue = (value: unknown): unknown => (value === undefined ? undefined : structuredClone(value))

/**
 * Apply the loose RFC6902 dialect MVU cards emit:
 *
 * - `replace` / `insert` / `add` create missing intermediate objects;
 * - `delta` adds a number (string numbers accepted, `当前` clamped by `最大`);
 * - `remove` of a missing path is an idempotent success, not a failure;
 * - `copy` / `move` / `test` are supported.
 *
 * Failures are collected per operation; the operations before and after a
 * failure still apply, so one bad op never discards the rest of the patch.
 */
export const applyMvuPatch = (root: MvuJsonObject, ops: readonly unknown[]): MvuPatchApplication => {
  let value = structuredClone(root)
  let applied = 0
  const failures: string[] = []
  for (const raw of ops) {
    const op = plainObject(raw) as PatchOp | undefined
    if (op === undefined || typeof op['op'] !== 'string') {
      failures.push('patch entry is not an object with an op')
      continue
    }
    const kind = op['op']
    if (kind === 'test') {
      const segments = segmentsOf('test', op['path'], failures)
      if (segments === undefined) {
        continue
      }
      if (!mvuValuesEqual(readPath(value, segments), op['value'])) {
        failures.push(`test failed at ${String(op['path'])}`)
        continue
      }
      applied += 1
      continue
    }
    if (kind === 'remove') {
      const segments = segmentsOf('remove', op['path'], failures)
      if (segments === undefined) {
        continue
      }
      const target = resolveParent(value, segments)
      if (target === undefined) {
        // Cards routinely clean up keys that no longer exist; that is success.
        applied += 1
        continue
      }
      if (Array.isArray(target.parent)) {
        const index = Number(target.key)
        if (Number.isInteger(index) && index >= 0 && index < target.parent.length) {
          target.parent.splice(index, 1)
        }
      } else {
        delete target.parent[target.key]
      }
      applied += 1
      continue
    }
    if (kind === 'replace' || kind === 'insert' || kind === 'add') {
      const segments = segmentsOf(kind, op['path'], failures)
      if (segments === undefined) {
        continue
      }
      if (segments.length === 0) {
        const replacement = plainObject(op['value'])
        if (replacement === undefined) {
          failures.push(`${kind}: root replacement must be an object`)
          continue
        }
        value = structuredClone(replacement)
        applied += 1
        continue
      }
      const target = ensureParent(value, segments)
      if (target === undefined) {
        failures.push(`${kind}: cannot resolve parent of ${String(op['path'])}`)
        continue
      }
      const currentValue = readPath(value, segments)
      const nextValue = coercePatchValue(op['value'], currentValue)
      if (Array.isArray(target.parent)) {
        if (target.key === '-') {
          target.parent.push(cloneValue(nextValue))
        } else {
          const index = Number(target.key)
          if (!Number.isInteger(index) || index < 0) {
            failures.push(`${kind}: invalid array index ${target.key}`)
            continue
          }
          if (kind === 'replace') {
            target.parent[index] = cloneValue(nextValue)
          } else {
            target.parent.splice(index, 0, cloneValue(nextValue))
          }
        }
      } else {
        target.parent[target.key] = cloneValue(nextValue)
      }
      applied += 1
      continue
    }
    if (kind === 'delta') {
      const segments = segmentsOf('delta', op['path'], failures)
      if (segments === undefined) {
        continue
      }
      const rawValue = op['value']
      const deltaValue =
        typeof rawValue === 'number'
          ? rawValue
          : typeof rawValue === 'string' && rawValue.trim() !== '' && Number.isFinite(Number(rawValue))
            ? Number(rawValue)
            : undefined
      if (deltaValue === undefined) {
        failures.push(`delta: value at ${String(op['path'])} must be a finite number`)
        continue
      }
      const current = readPath(value, segments)
      const numericCurrent =
        typeof current === 'number'
          ? current
          : typeof current === 'string' && current.trim() !== '' && Number.isFinite(Number(current))
            ? Number(current)
            : current
      if (numericCurrent !== undefined && typeof numericCurrent !== 'number') {
        failures.push(`delta: current value at ${String(op['path'])} is not a number`)
        continue
      }
      let next = (numericCurrent ?? 0) + deltaValue
      const parent = segments.length > 1 ? readPath(value, segments.slice(0, -1)) : undefined
      if (segments[segments.length - 1] === '当前' && parent !== null && typeof parent === 'object') {
        const max = (parent as MvuJsonObject)['最大']
        if (typeof max === 'number' && Number.isFinite(max)) {
          next = Math.min(Math.max(next, 0), max)
        }
      }
      const target = ensureParent(value, segments)
      if (target === undefined) {
        failures.push(`delta: cannot resolve parent of ${String(op['path'])}`)
        continue
      }
      if (Array.isArray(target.parent)) {
        const index = Number(target.key)
        if (!Number.isInteger(index) || index < 0) {
          failures.push(`delta: invalid array index ${target.key}`)
          continue
        }
        target.parent[index] = next
      } else {
        target.parent[target.key] = next
      }
      applied += 1
      continue
    }
    if (kind === 'copy' || kind === 'move') {
      const from = segmentsOf(`${kind}.from`, op['from'], failures)
      if (from === undefined) {
        continue
      }
      const to = segmentsOf(kind, op['path'], failures)
      if (to === undefined) {
        continue
      }
      const sourceValue = readPath(value, from)
      if (sourceValue === undefined) {
        failures.push(`${kind}: source missing ${String(op['from'])}`)
        continue
      }
      if (kind === 'move') {
        const fromTarget = resolveParent(value, from)
        if (fromTarget !== undefined) {
          if (Array.isArray(fromTarget.parent)) {
            const index = Number(fromTarget.key)
            if (Number.isInteger(index) && index >= 0 && index < fromTarget.parent.length) {
              fromTarget.parent.splice(index, 1)
            }
          } else {
            delete fromTarget.parent[fromTarget.key]
          }
        }
      }
      const target = ensureParent(value, to)
      if (target === undefined) {
        failures.push(`${kind}: cannot resolve parent of ${String(op['path'])}`)
        continue
      }
      if (Array.isArray(target.parent)) {
        if (target.key === '-') {
          target.parent.push(cloneValue(sourceValue))
        } else {
          target.parent.splice(Number(target.key), 0, cloneValue(sourceValue))
        }
      } else {
        target.parent[target.key] = cloneValue(sourceValue)
      }
      applied += 1
      continue
    }
    failures.push(`unsupported op ${kind}`)
  }
  return { value, applied, failures }
}

/* ----------------------------- diff and receipts ---------------------------- */

/**
 * Leaf-level diff: both sides plain objects recurse, arrays compare as whole
 * values, and a change is `{ name, before?, after? }` with the absent side
 * marking an addition or removal. Sorted by path so receipts are stable.
 */
export const diffMvuVariables = (
  before: MvuJsonObject,
  after: MvuJsonObject
): MvuVariableChange[] => {
  const changes: MvuVariableChange[] = []
  const walk = (path: string, left: unknown, right: unknown): void => {
    const leftObject = plainObject(left)
    const rightObject = plainObject(right)
    const recursible =
      (leftObject !== undefined && rightObject !== undefined) ||
      (left === undefined && rightObject !== undefined) ||
      (right === undefined && leftObject !== undefined)
    if (recursible) {
      const leftNext = leftObject ?? {}
      const rightNext = rightObject ?? {}
      for (const key of new Set([...Object.keys(leftNext), ...Object.keys(rightNext)])) {
        walk(path === '' ? key : `${path}.${key}`, leftNext[key], rightNext[key])
      }
      return
    }
    if (!mvuValuesEqual(left, right)) {
      const change: MvuVariableChange = {
        name: path,
        ...(left !== undefined ? { before: left } : {}),
        ...(right !== undefined ? { after: right } : {}),
      }
      changes.push(change)
    }
  }
  walk('', stripMvuControl(before), stripMvuControl(after))
  return changes.sort((left, right) => left.name.localeCompare(right.name))
}

const readReceipt = (record: MvuJsonObject): MvuReceipt | undefined => {
  const { at, turnKey, status, changes, failures } = record
  if (typeof at !== 'string' || typeof turnKey !== 'string') {
    return undefined
  }
  if (status !== 'updated' && status !== 'unchanged' && status !== 'failed') {
    return undefined
  }
  const parsedChanges = Array.isArray(changes)
    ? changes.flatMap((item): MvuVariableChange[] => {
        const change = plainObject(item)
        if (change === undefined || typeof change['name'] !== 'string') {
          return []
        }
        return [
          {
            name: change['name'],
            ...('before' in change ? { before: change['before'] } : {}),
            ...('after' in change ? { after: change['after'] } : {}),
            ...(typeof change['reason'] === 'string' ? { reason: change['reason'] } : {}),
          },
        ]
      })
    : []
  return {
    at,
    turnKey,
    status,
    changes: parsedChanges,
    failures: Array.isArray(failures) ? failures.filter((item): item is string => typeof item === 'string') : [],
    ...(typeof record['undoneAt'] === 'string' ? { undoneAt: record['undoneAt'] } : {}),
  }
}

/** Read `chat_metadata.mvu.receipts`, skipping malformed entries (hand-edited JSONL). */
export const mvuReceiptsOf = (metadata: Readonly<MvuJsonObject>): MvuReceipt[] => {
  const mvu = plainObject(metadata['mvu'])
  const raw = mvu?.['receipts']
  if (!Array.isArray(raw)) {
    return []
  }
  const receipts: MvuReceipt[] = []
  for (const entry of raw) {
    const record = plainObject(entry)
    if (record === undefined) {
      continue
    }
    const receipt = readReceipt(record)
    if (receipt !== undefined) {
      receipts.push(receipt)
    }
  }
  return receipts
}

/** Newest-first bounded ring. */
export const appendMvuReceipt = (
  receipts: readonly MvuReceipt[],
  receipt: MvuReceipt
): readonly MvuReceipt[] => [receipt, ...receipts].slice(0, MVU_RECEIPTS_LIMIT)

/** The `chat_metadata.mvu` value with the receipt ring replaced, keeping other fields. */
export const withMvuReceipts = (
  metadata: Readonly<MvuJsonObject>,
  receipts: readonly MvuReceipt[]
): MvuJsonObject => {
  const mvu = plainObject(metadata['mvu']) ?? {}
  return { ...mvu, receipts }
}

/** Attach a guard/rule note to the diff entries it explains. */
const withMvuNotes = (
  changes: readonly MvuVariableChange[],
  notes: Readonly<Record<string, string>>
): MvuVariableChange[] =>
  changes.map((change) => {
    const note = notes[change.name]
    return note === undefined ? change : { ...change, reason: note }
  })

/* ------------------------------- settlement -------------------------------- */

const setMvuTreePath = (tree: MvuJsonObject, path: string, value: unknown): void => {
  const segments = path.split('.')
  const leaf = segments.pop()!
  // A prototype segment resolves to Object.prototype instead of a node in the
  // tree, so every path consumer must refuse it, not only the rule writer.
  for (const segment of [...segments, leaf]) {
    if (forbiddenSegment(segment)) {
      throw new Error(`the path segment "${segment}" cannot be settled`)
    }
  }
  let cursor: MvuJsonObject = tree
  for (const segment of segments) {
    const next = cursor[segment]
    if (next === null || typeof next !== 'object' || Array.isArray(next)) {
      cursor[segment] = {}
    }
    cursor = cursor[segment] as MvuJsonObject
  }
  cursor[leaf] = value
}

/** Roll one rejected write back to the baseline, pruning intermediates the baseline did not have. */
const revertMvuTreePath = (tree: MvuJsonObject, path: string, before: MvuJsonObject): void => {
  const beforeValue = getMvuTreePath(before, path)
  if (beforeValue !== undefined) {
    setMvuTreePath(tree, path, structuredClone(beforeValue))
    return
  }
  const segments = path.split('.')
  const leaf = segments.pop()!
  const parent = getMvuTreePath(tree, segments.join('.'))
  if (isMvuPlainObject(parent)) {
    delete parent[leaf]
  }
  while (segments.length > 0) {
    const pathSoFar = segments.join('.')
    const node = getMvuTreePath(tree, pathSoFar)
    if (!isMvuPlainObject(node) || Object.keys(node).length > 0) {
      break
    }
    if (getMvuTreePath(before, pathSoFar) !== undefined) {
      break
    }
    const popped = segments.pop()!
    const upper: unknown = segments.length > 0 ? getMvuTreePath(tree, segments.join('.')) : tree
    if (!isMvuPlainObject(upper)) {
      break
    }
    delete upper[popped]
  }
}

export interface MvuGuardPassResult {
  readonly variables: MvuJsonObject
  readonly failures: readonly string[]
  readonly notes: Readonly<Record<string, string>>
}

/**
 * The `$schema` guard pass shared by settlement and direct `Mvu.replaceMvuData`.
 * The schema comes from the baseline, so one patch can never rewrite the guard
 * it is judged by. Rejected writes roll back to the baseline; clamp/step writes
 * land with a note the receipt carries as `reason`.
 */
export const applyMvuGuardPass = (input: {
  readonly before: MvuJsonObject
  readonly after: MvuJsonObject
  readonly card: unknown
  readonly initialVariables: unknown
}): MvuGuardPassResult => {
  const variables = structuredClone(input.after)
  const failures: string[] = []
  const notes: Record<string, string> = {}
  const schema = mvuGuardSchemaFor(readMvuSchema(input.before, input.card, input.initialVariables))
  if (schema === undefined) {
    return { variables, failures, notes }
  }
  if (!mvuValuesEqual(input.before['$schema'], variables['$schema'])) {
    if (input.before['$schema'] !== undefined) {
      variables['$schema'] = structuredClone(input.before['$schema'])
    } else {
      delete variables['$schema']
    }
    failures.push('$schema: guard readonly: the schema subtree is card-declared and cannot be settled')
  }
  for (const change of diffMvuVariables(input.before, variables)) {
    // A card-authored key such as `__proto__` reaches here as an own delta key;
    // writing it would resolve to Object.prototype rather than a tree node.
    if (change.name.split('.').some((segment) => forbiddenSegment(segment))) {
      failures.push(`${change.name}: guard readonly: a prototype segment cannot be settled`)
      continue
    }
    const current = getMvuTreePath(input.before, change.name)
    const value = 'after' in change ? change.after : undefined
    const result = guardMvuWrite(schema, change.name, value, current)
    if (!result.ok) {
      revertMvuTreePath(variables, change.name, input.before)
      failures.push(`${change.name}: guard ${result.kind}: ${result.reason}`)
      continue
    }
    if (result.note !== undefined) {
      notes[change.name] = result.note
    }
    if (value !== undefined && !mvuValuesEqual(result.value, value)) {
      setMvuTreePath(variables, change.name, result.value)
    }
  }
  return { variables, failures, notes }
}

/** Upstream seed: mark the lorebooks initialized and give the stat tree a skeleton. */
export const seedMvuVariables = (variables: MvuJsonObject): MvuJsonObject => {
  const next: MvuJsonObject = { ...variables }
  if (!Object.hasOwn(next, 'initialized_lorebooks')) {
    next['initialized_lorebooks'] = true
  }
  const stat = plainObject(next['stat_data'])
  if (stat === undefined) {
    next['stat_data'] = { 系统状态: { 主角创建完毕: false } }
  } else if (Object.keys(stat).length === 0) {
    next['stat_data'] = { ...stat, 系统状态: { 主角创建完毕: false } }
  }
  return next
}

/**
 * Apply one assistant reply's `<UpdateVariable>` patch to the chat variables.
 *
 * The return value is everything the caller writes in the same CAS: the new
 * variable tree, the receipt ring, and the receipt (null when the reply
 * carries no block). Application and parsing never throw; a malformed patch
 * produces a `failed` receipt and leaves `stat_data` untouched. A declared
 * card's seeded tree is the diff baseline, matching upstream's "snapshot after
 * seed, before patch" ordering, so seeding is not reported as story changes.
 */
export const settleMvuReply = (input: MvuSettlementInput): MvuSettlement => {
  const variables = plainObject(input.variables) ?? {}
  const parse = parseMvuPatch(input.text)
  if (!parse.found) {
    return { variables, receipts: input.receipts, receipt: null, failures: [] }
  }
  try {
    // A declared card gets upstream's seed (`initialized_lorebooks` + skeleton).
    // The block itself is the settlement signal: the browser runtime does not
    // run card scripts, so a preset may be the source of the protocol. An
    // undeclared card is settled as written, without inventing MVU bookkeeping.
    const declared = cardDeclaresMvu(input.card)
    const seeded = declared ? seedMvuVariables(structuredClone(variables)) : structuredClone(variables)
    const previous = plainObject(seeded['stat_data']) ?? {}
    let stat = structuredClone(previous)
    const failures: string[] = []
    if (parse.error !== null) {
      failures.push(parse.error)
    } else {
      const application = applyMvuPatch(stat, parse.ops)
      stat = application.value
      failures.push(...application.failures)
    }
    // Guard and rules judge the tree exactly as the patch left it; the
    // bookkeeping keys are added afterward so they never look like story writes.
    const candidate: MvuJsonObject = {
      ...seeded,
      stat_data: stat,
      ...(declared ? { initialized_lorebooks: true } : {}),
    }
    const guarded = applyMvuGuardPass({
      before: seeded,
      after: candidate,
      card: input.card,
      initialVariables: input.initialVariables ?? null,
    })
    failures.push(...guarded.failures)
    const ruled = applyMvuRules({
      before: seeded,
      after: guarded.variables,
      card: input.card,
      initialVariables: input.initialVariables ?? null,
      allowScript: input.allowRuleScripts,
    })
    failures.push(...ruled.failures)
    const notes = mergeMvuRuleNotes(guarded.notes, ruled.notes)
    const next: MvuJsonObject = {
      ...ruled.variables,
      previous_stat_data: structuredClone(previous),
      ...(declared ? { initialized_lorebooks: true } : {}),
    }
    const changes = withMvuNotes(diffMvuVariables(seeded, next), notes)
    const receipt: MvuReceipt = {
      at: input.at,
      turnKey: input.turnKey,
      status: failures.length > 0 ? 'failed' : changes.length > 0 ? 'updated' : 'unchanged',
      changes,
      failures,
    }
    return {
      variables: next,
      receipts: appendMvuReceipt(input.receipts, receipt),
      receipt,
      failures,
    }
  } catch {
    // A settlement mishap must never cost the reply or overwrite the stored tree.
    return { variables, receipts: input.receipts, receipt: null, failures: [] }
  }
}

/* ------------------------------ undo / retry ------------------------------- */

export type MvuUndoErrorCode = 'no-valid-receipt' | 'incomplete-receipt' | 'undo-rejected' | 'no-patch'

/** A refused undo/retry; the message lists every path that failed screening. */
export class MvuUndoError extends Error {
  readonly code: MvuUndoErrorCode

  constructor(code: MvuUndoErrorCode, message: string) {
    super(message)
    this.name = 'MvuUndoError'
    this.code = code
  }
}

export interface MvuUndoRestore {
  readonly path: string
  /** Absent means the key was added by the settlement and undo deletes it. */
  readonly value?: unknown
}

export interface MvuUndoTarget {
  readonly index: number
  readonly receipt: MvuReceipt
}

/** Newest receipt that has not been undone; the undo chain is strictly newest-first. */
export const latestValidMvuReceipt = (receipts: readonly MvuReceipt[]): MvuUndoTarget | undefined => {
  // The browser ring is stored newest-first (appendMvuReceipt prepends).
  for (let index = 0; index < receipts.length; index += 1) {
    const receipt = receipts[index]!
    if (receipt.undoneAt === undefined) {
      return { index, receipt }
    }
  }
  return undefined
}

const refuseUndo = (target: MvuUndoTarget | undefined, receipts: readonly MvuReceipt[]): MvuUndoTarget => {
  if (target !== undefined) {
    return target
  }
  if (receipts.length > 0) {
    throw new MvuUndoError(
      'no-valid-receipt',
      `all ${receipts.length} settlement receipts in this chat have been undone; nothing valid is left to undo`
    )
  }
  throw new MvuUndoError('no-valid-receipt', 'no MVU settlement receipt in this chat to undo')
}

/** Receipt → restore plan; incomplete change data is refused instead of guessed. */
export const planMvuUndoRestores = (receipt: MvuReceipt): MvuUndoRestore[] => {
  if (receipt.status === 'updated' && receipt.changes.length === 0) {
    throw new MvuUndoError(
      'incomplete-receipt',
      `receipt ${receipt.turnKey} claims status 'updated' but records no change data; the receipt data is incomplete and cannot be undone`
    )
  }
  const restores: MvuUndoRestore[] = []
  for (const change of receipt.changes) {
    if (!('before' in change) && !('after' in change)) {
      throw new MvuUndoError(
        'incomplete-receipt',
        `receipt change '${change.name}' records neither a before nor an after value; the receipt data is incomplete and cannot be undone`
      )
    }
    restores.push({ path: change.name, ...('before' in change ? { value: change.before } : {}) })
  }
  return restores
}

const formatRestoreValue = (value: unknown): string => {
  const text = (() => {
    try {
      return JSON.stringify(value) ?? String(value)
    } catch {
      return String(value)
    }
  })()
  return text.length > 80 ? `${text.slice(0, 79)}…` : text
}

const forbiddenSegment = (segment: string): boolean =>
  segment === '__proto__' || segment === 'prototype' || segment === 'constructor'

/**
 * Screen the restore plan against the current schema. A restored history value
 * must pass unchanged; a schema that now clamps or rejects it fails the whole
 * undo instead of writing an adjusted value.
 */
export const screenMvuUndoRestores = (
  schema: unknown,
  restores: readonly MvuUndoRestore[],
  currentOf: (path: string) => unknown
): void => {
  const failures: string[] = []
  for (const restore of restores) {
    const segments = restore.path.split('.')
    if (segments.some(forbiddenSegment)) {
      failures.push(`${restore.path}: forbidden segment`)
      continue
    }
    if (segments.some((segment) => segment === '$schema' || segment === '$rules')) {
      failures.push(`${restore.path}: guard readonly: the control subtrees cannot be restored into`)
      continue
    }
    if (schema === undefined) {
      continue
    }
    const value = 'value' in restore ? restore.value : undefined
    const result = guardMvuWrite(schema, restore.path, value, currentOf(restore.path))
    if (!result.ok) {
      failures.push(`${restore.path}: guard ${result.kind}: ${result.reason}`)
      continue
    }
    if (!mvuValuesEqual(result.value, value)) {
      failures.push(
        `${restore.path}: guard would adjust the restored value ${formatRestoreValue(value)} to ${formatRestoreValue(result.value)} ($schema changed since the settlement); refusing to undo with anything other than the recorded before value`
      )
    }
  }
  if (failures.length > 0) {
    throw new MvuUndoError('undo-rejected', failures.join('; '))
  }
}

/** Write the restore plan into a tree, using a pseudo-baseline for absent values. */
export const applyMvuUndoRestores = (tree: MvuJsonObject, restores: readonly MvuUndoRestore[]): void => {
  const before: MvuJsonObject = {}
  for (const restore of restores) {
    if ('value' in restore) {
      setMvuTreePath(before, restore.path, structuredClone(restore.value))
    }
  }
  for (const restore of restores) {
    revertMvuTreePath(tree, restore.path, before)
  }
}

export interface MvuUndoSettlement {
  readonly variables: MvuJsonObject
  readonly receipts: readonly MvuReceipt[]
  readonly receipt: MvuReceipt
  readonly restored: readonly MvuUndoRestore[]
}

/**
 * Undo the newest valid settlement. Every change is restored to its before
 * value (a key the settlement added is deleted); the receipt stays in the ring
 * marked `undoneAt` so the next-newest becomes the chain head.
 */
export const undoMvuSettlement = (input: {
  readonly variables: unknown
  readonly receipts: readonly MvuReceipt[]
  readonly card: CharacterCardIR | undefined
  readonly initialVariables?: unknown
  readonly at: string
}): MvuUndoSettlement => {
  const target = refuseUndo(latestValidMvuReceipt(input.receipts), input.receipts)
  const restores = planMvuUndoRestores(target.receipt)
  const variables = structuredClone(plainObject(input.variables) ?? {})
  const schema = mvuGuardSchemaFor(
    readMvuSchema(variables, input.card, input.initialVariables ?? null)
  )
  screenMvuUndoRestores(schema, restores, (path) => getMvuTreePath(variables, path))
  applyMvuUndoRestores(variables, restores)
  const receipts = input.receipts.map((receipt, index) =>
    index === target.index ? { ...receipt, undoneAt: input.at } : receipt
  )
  return {
    variables,
    receipts,
    receipt: receipts[target.index]!,
    restored: restores,
  }
}

export interface MvuRetryInput extends MvuSettlementInput {
  /** Message index whose stored text is re-settled; the caller resolves defaults. */
  readonly messageIndex: number
}

/**
 * Re-run one stored reply's patch against the current variables. Retry is a new
 * settlement (a new receipt with the message's turn key), not an in-place edit
 * of the old one.
 */
export const retryMvuSettlement = (input: MvuRetryInput): MvuSettlement => {
  const settlement = settleMvuReply(input)
  if (settlement.receipt === null) {
    throw new MvuUndoError(
      'no-patch',
      `message ${input.messageIndex} carries no readable <UpdateVariable> patch to retry`
    )
  }
  return settlement
}

/* ---------------------------- direct replacement --------------------------- */

export interface MvuReplacement {
  readonly variables: MvuJsonObject
  readonly receipts: readonly MvuReceipt[]
  readonly receipt: MvuReceipt
  readonly failures: readonly string[]
}

/**
 * Apply a whole `stat_data` replacement (the JSR `Mvu.replaceMvuData` path).
 * The direct write goes through the same guard and rule phases as a patch, so a
 * card frontend cannot bypass the schema.
 */
export const replaceMvuVariables = (input: {
  readonly statData: unknown
  readonly variables: unknown
  readonly receipts: readonly MvuReceipt[]
  readonly card: CharacterCardIR | undefined
  readonly initialVariables?: unknown
  /** True only when the workspace trust switch allows arbitrary JS in `$rules`. */
  readonly allowRuleScripts: boolean
  readonly turnKey: string
  readonly at: string
}): MvuReplacement => {
  const statData = plainObject(input.statData)
  if (statData === undefined) {
    throw new Error('Mvu.replaceMvuData expects stat_data to be an object')
  }
  const before = structuredClone(plainObject(input.variables) ?? {})
  const previous = plainObject(before['stat_data']) ?? {}
  const candidate: MvuJsonObject = {
    ...before,
    stat_data: structuredClone(statData),
  }
  const guarded = applyMvuGuardPass({
    before,
    after: candidate,
    card: input.card,
    initialVariables: input.initialVariables ?? null,
  })
  const failures = [...guarded.failures]
  const ruled = applyMvuRules({
    before,
    after: guarded.variables,
    card: input.card,
    initialVariables: input.initialVariables ?? null,
    allowScript: input.allowRuleScripts,
  })
  failures.push(...ruled.failures)
  const notes = mergeMvuRuleNotes(guarded.notes, ruled.notes)
  const variables: MvuJsonObject = {
    ...ruled.variables,
    previous_stat_data: structuredClone(previous),
  }
  const changes = withMvuNotes(diffMvuVariables(before, variables), notes)
  const receipt: MvuReceipt = {
    at: input.at,
    turnKey: input.turnKey,
    status: failures.length > 0 ? 'failed' : changes.length > 0 ? 'updated' : 'unchanged',
    changes,
    failures,
  }
  return {
    variables,
    receipts: appendMvuReceipt(input.receipts, receipt),
    receipt,
    failures,
  }
}

/* ------------------------------- display text ------------------------------- */

/** Upstream stored-text policy: keep the block; add the status placeholder when the card needs it. */
export const mvuStoredText = (text: string, card: CharacterCardIR | undefined): string => {
  if (
    !cardDeclaresMvu(card) ||
    !cardUsesStatusPlaceholder(card) ||
    text.includes(MVU_STATUS_PLACEHOLDER)
  ) {
    return text
  }
  return `${text.replace(/\s+$/, '')}\n${MVU_STATUS_PLACEHOLDER}`
}

/**
 * Display policy: the transcript hides the control block and its placeholder,
 * as upstream's frontend document projection does. Ordinary messages are
 * returned untouched (no whitespace normalization when no marker exists).
 */
export const stripMvuDisplayControl = (text: string): string => {
  if (!DISPLAY_CONTROL.test(text)) {
    return text
  }
  return text
    .replace(DISPLAY_BLOCK, '')
    .replace(DISPLAY_STRAY_CLOSE, '')
    .replace(DISPLAY_PLACEHOLDER, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
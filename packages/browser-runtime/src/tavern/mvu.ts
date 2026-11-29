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
 * Deliberately out of this first slice:
 * - `$schema` / `$rules` guard and rule passes (`mvu-guard.ts` / `mvu-rules.ts`):
 *   the patch is applied as written, without clamping readonly fields, enum
 *   checks or card-declared rules. `diffMvuVariables` still excludes the two
 *   control subtrees, so receipts never present them as story variables.
 * - Card script execution: detection only looks for the declarations
 *   (MagVarUpdate / registerMvuSchema / `<UpdateVariable>`), it does not run
 *   the card's MVU runtime.
 * - Receipt undo / swipe re-settlement / retry endpoints: receipts are recorded
 *   for inspection, not yet replayed.
 */

import type { CharacterCardIR } from '@dsh-soulmojito/format'

export type MvuJsonObject = Record<string, unknown>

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

/** JSON deep equality with the same semantics as upstream `mvuValuesEqual`. */
export const mvuValuesEqual = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => mvuValuesEqual(item, right[index]))
  }
  if (isRecord(left) && isRecord(right)) {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)])
    for (const key of keys) {
      if (!mvuValuesEqual(left[key], right[key])) {
        return false
      }
    }
    return true
  }
  return false
}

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

/** Root control subtrees are contracts, not story variables; receipts exclude them. */
const stripControl = (tree: MvuJsonObject): MvuJsonObject => {
  if (!('$schema' in tree || '$rules' in tree)) {
    return tree
  }
  const out: MvuJsonObject = {}
  for (const [key, value] of Object.entries(tree)) {
    if (key === '$schema' && isRecord(value)) {
      continue
    }
    if (key === '$rules' && Array.isArray(value)) {
      continue
    }
    out[key] = value
  }
  return out
}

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
  walk('', stripControl(before), stripControl(after))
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

/* ------------------------------- settlement -------------------------------- */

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
    const before = structuredClone(seeded)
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
    const next: MvuJsonObject = {
      ...seeded,
      previous_stat_data: structuredClone(previous),
      stat_data: stat,
      ...(declared ? { initialized_lorebooks: true } : {}),
    }
    const changes = diffMvuVariables(before, next)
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
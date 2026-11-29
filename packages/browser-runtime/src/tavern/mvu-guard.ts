/**
 * MVU `$schema` write guard for the browser runtime.
 *
 * Ported from the upstream DSH-SoulMojito `mvu-guard.ts` semantics: the schema
 * template is a write guard, not a prompt suggestion. Structure and type locks,
 * `$range` clamp, `$step` delta capping, `$enum` rejection and `$ro` read-only
 * fields are applied deterministically to every settled write.
 *
 * Template grammar lives at the variables root (`$schema`):
 *
 *     "$schema": {
 *       "stat_data": {
 *         "favor":  { "$range": [0, 100], "$step": 10 },
 *         "mood":   { "$enum": ["calm", "tense"] },
 *         "name":   { "$ro": true },
 *         "stats":  { "hp": 0, "mp": 0 },
 *         "allies": { "*": { "hp": 0 } },
 *         "notes":  {},
 *         "bag":    [ { "item": "", "count": 0 } ]
 *       }
 *     }
 *
 * Primitive literals set the type; `$range` / `$step` / `$enum` / `$ro` /
 * `$type` are directives on the node. A node with only directives infers its
 * type from them. The root is a namespace map: undeclared top-level names are
 * not guarded, so non-MVU chat variables keep working. A declared object node
 * locks its key set.
 *
 * The browser MVU patch operates on `stat_data`, so `guardMvuPatchPath` prefixes
 * patch paths with `stat_data`; a schema written without the `stat_data`
 * namespace is accepted as the stat_data template itself.
 */

export type MvuGuardRejectKind = 'type-mismatch' | 'enum-violation' | 'readonly' | 'structure'

export interface MvuGuardOk {
  readonly ok: true
  /** The value to write after clamping/capping (the input value when untouched). */
  readonly value: unknown
  /** Human-readable clamp/step note for the receipt `reason`. */
  readonly note?: string
}

export interface MvuGuardReject {
  readonly ok: false
  readonly kind: MvuGuardRejectKind
  readonly reason: string
}

export type MvuGuardResult = MvuGuardOk | MvuGuardReject

export type MvuJsonObject = Record<string, unknown>

interface GuardNode {
  readonly typeLock?: 'number' | 'string' | 'boolean' | 'object' | 'array'
  readonly objectMode?: 'locked' | 'wildcard' | 'open'
  readonly children?: ReadonlyMap<string, GuardNode>
  readonly wildcard?: GuardNode
  readonly item?: GuardNode
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly enumValues?: readonly unknown[]
  readonly ro?: boolean
}

const DIRECTIVE_KEYS = ['$range', '$step', '$enum', '$ro', '$type'] as const
const TYPE_LOCKS = ['number', 'string', 'boolean', 'object', 'array'] as const

export const isMvuPlainObject = (value: unknown): value is MvuJsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** JSON deep equality; the single equality semantic shared by settlement and undo. */
export const mvuValuesEqual = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => mvuValuesEqual(item, right[index]))
  }
  if (isMvuPlainObject(left) && isMvuPlainObject(right)) {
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

const parseRange = (raw: unknown): { readonly min: number; readonly max: number } | undefined => {
  if (!Array.isArray(raw) || raw.length < 2) {
    return undefined
  }
  const min = raw[0]
  const max = raw[1]
  if (
    typeof min !== 'number' ||
    !Number.isFinite(min) ||
    typeof max !== 'number' ||
    !Number.isFinite(max)
  ) {
    return undefined
  }
  return { min: Math.min(min, max), max: Math.max(min, max) }
}

const resolveTemplateNode = (raw: unknown): GuardNode | undefined => {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { typeLock: 'number' }
  }
  if (typeof raw === 'string') {
    return { typeLock: 'string' }
  }
  if (typeof raw === 'boolean') {
    return { typeLock: 'boolean' }
  }
  if (Array.isArray(raw)) {
    const item = raw.length > 0 ? resolveTemplateNode(raw[0]) : undefined
    return { typeLock: 'array', ...(item !== undefined ? { item } : {}) }
  }
  if (!isMvuPlainObject(raw)) {
    return undefined
  }
  const range = parseRange(raw['$range'])
  const step =
    typeof raw['$step'] === 'number' && Number.isFinite(raw['$step']) && raw['$step'] > 0
      ? raw['$step']
      : undefined
  const enumValues = Array.isArray(raw['$enum']) && raw['$enum'].length > 0 ? raw['$enum'] : undefined
  const ro = raw['$ro'] === true ? true : undefined
  const typeLockDirect =
    typeof raw['$type'] === 'string' && (TYPE_LOCKS as readonly string[]).includes(raw['$type'])
      ? (raw['$type'] as GuardNode['typeLock'])
      : undefined
  const directives = {
    ...(range !== undefined ? { min: range.min, max: range.max } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(enumValues !== undefined ? { enumValues } : {}),
    ...(ro !== undefined ? { ro } : {}),
  }
  const childKeys = Object.keys(raw).filter(
    (key) => !DIRECTIVE_KEYS.includes(key as (typeof DIRECTIVE_KEYS)[number])
  )
  if (childKeys.length === 0) {
    // A constraint-only node; the type comes from `$type` or the directives.
    const typeLock =
      typeLockDirect ??
      (range !== undefined || step !== undefined
        ? 'number'
        : enumValues !== undefined
          ? 'string'
          : undefined)
    if (typeLock === undefined && Object.keys(directives).length === 0) {
      return { typeLock: 'object', objectMode: 'open' }
    }
    if (typeLock === 'object') {
      return { typeLock, objectMode: 'open', ...directives }
    }
    if (typeLock === 'array') {
      return { typeLock, ...directives }
    }
    return { ...(typeLock !== undefined ? { typeLock } : {}), ...directives }
  }
  const wildcardRaw = childKeys.includes('*') ? raw['*'] : undefined
  const children = new Map<string, GuardNode>()
  for (const key of childKeys) {
    if (key === '*') {
      continue
    }
    const child = resolveTemplateNode(raw[key])
    if (child !== undefined) {
      children.set(key, child)
    }
  }
  const wildcard = wildcardRaw !== undefined ? resolveTemplateNode(wildcardRaw) : undefined
  return {
    typeLock: 'object',
    objectMode: wildcardRaw !== undefined ? 'wildcard' : 'locked',
    ...(children.size > 0 ? { children } : {}),
    ...(wildcard !== undefined ? { wildcard } : {}),
    ...directives,
  }
}

const schemaCache = new WeakMap<object, GuardNode | undefined>()

/** Parse the `$schema` tree into a guard node; the root is a namespace map (open). */
const resolveMvuSchema = (raw: unknown): GuardNode | undefined => {
  if (!isMvuPlainObject(raw)) {
    return undefined
  }
  const cached = schemaCache.get(raw)
  if (cached !== undefined || schemaCache.has(raw)) {
    return cached
  }
  const resolved = resolveTemplateNode(raw)
  const root: GuardNode | undefined =
    resolved !== undefined && resolved.objectMode === 'locked' ? { ...resolved, objectMode: 'open' } : resolved
  schemaCache.set(raw, root)
  return root
}

/** The `$schema` subtree of a variables tree; only that key is special-cased. */
export const stripMvuSchema = <T extends MvuJsonObject>(tree: T): MvuJsonObject => {
  if (!('$schema' in tree) || !isMvuPlainObject(tree['$schema'])) {
    return tree
  }
  const out: MvuJsonObject = {}
  for (const [key, value] of Object.entries(tree)) {
    if (key !== '$schema') {
      out[key] = value
    }
  }
  return out
}

/** Strip both MVU control subtrees (`$schema` and `$rules`) from a projection. */
export const stripMvuControl = <T extends MvuJsonObject>(tree: T): MvuJsonObject => {
  if (!('$schema' in tree || '$rules' in tree)) {
    return tree
  }
  const out: MvuJsonObject = {}
  for (const [key, value] of Object.entries(tree)) {
    if (key === '$schema' && isMvuPlainObject(value)) {
      continue
    }
    if (key === '$rules' && Array.isArray(value)) {
      continue
    }
    out[key] = value
  }
  return out
}

const cardInitialVariables = (card: unknown): MvuJsonObject | undefined => {
  if (!isMvuPlainObject(card)) {
    return undefined
  }
  const data = card['data']
  if (!isMvuPlainObject(data)) {
    return undefined
  }
  const extensions = data['extensions']
  if (!isMvuPlainObject(extensions)) {
    return undefined
  }
  const holder = extensions['agentTavern']
  if (!isMvuPlainObject(holder)) {
    return undefined
  }
  const initial = holder['initialVariables']
  return isMvuPlainObject(initial) ? initial : undefined
}

const treeSchema = (tree: unknown): unknown => (isMvuPlainObject(tree) ? tree['$schema'] : undefined)

/** Cards may keep `$schema` under `stat_data`; the guard accepts both roots. */
const statSchema = (tree: unknown): unknown => {
  if (!isMvuPlainObject(tree)) {
    return undefined
  }
  const stat = tree['stat_data']
  return isMvuPlainObject(stat) ? stat['$schema'] : undefined
}

/**
 * Schema source (first non-empty wins):
 * 1. the baseline variables tree root `$schema` (or `stat_data.$schema`);
 * 2. the card's `extensions.agentTavern.initialVariables.$schema` (same nesting);
 * 3. `chat_metadata.initial_variables.$schema` (world-book InitialVariables).
 */
export const readMvuSchema = (
  variables: unknown,
  card: unknown,
  initialVariables: unknown
): MvuJsonObject | undefined => {
  const cardInitial = cardInitialVariables(card)
  const candidates = [
    treeSchema(variables),
    statSchema(variables),
    cardInitial === undefined ? undefined : treeSchema(cardInitial),
    cardInitial === undefined ? undefined : statSchema(cardInitial),
    treeSchema(initialVariables),
    statSchema(initialVariables),
  ]
  for (const candidate of candidates) {
    if (isMvuPlainObject(candidate) && Object.keys(candidate).length > 0) {
      return candidate
    }
  }
  return undefined
}

const typeName = (value: unknown): string => {
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'array'
  }
  return typeof value
}

const clampNumber = (value: number, min: number | undefined, max: number | undefined): number => {
  let out = value
  if (min !== undefined && out < min) {
    out = min
  }
  if (max !== undefined && out > max) {
    out = max
  }
  return out
}

interface ValidateOk {
  readonly ok: true
  readonly value: unknown
  readonly notes: readonly string[]
}

type ValidateResult = ValidateOk | MvuGuardReject

const validateValue = (
  node: GuardNode,
  value: unknown,
  current: unknown,
  path: string,
  notes: string[]
): ValidateResult => {
  if (node.ro === true && !mvuValuesEqual(value, current)) {
    return { ok: false, kind: 'readonly', reason: 'read-only field' }
  }
  if (Array.isArray(value)) {
    if (node.typeLock !== undefined && node.typeLock !== 'array') {
      return { ok: false, kind: 'type-mismatch', reason: `expected ${node.typeLock}, got array` }
    }
    if (node.item === undefined) {
      return { ok: true, value, notes }
    }
    const currentItems = Array.isArray(current) ? current : []
    const out: unknown[] = []
    for (let index = 0; index < value.length; index += 1) {
      const result = validateValue(node.item, value[index], currentItems[index], `${path}[${index}]`, notes)
      if (!result.ok) {
        return result
      }
      out.push(result.value)
    }
    return { ok: true, value: out, notes }
  }
  if (isMvuPlainObject(value)) {
    if (node.typeLock !== undefined && node.typeLock !== 'object') {
      return { ok: false, kind: 'type-mismatch', reason: `expected ${node.typeLock}, got object` }
    }
    if (node.objectMode !== 'locked' && node.objectMode !== 'wildcard') {
      return { ok: true, value, notes }
    }
    const currentObject = isMvuPlainObject(current) ? current : {}
    const next: MvuJsonObject = {}
    for (const key of Object.keys(value)) {
      const child = node.children?.get(key) ?? node.wildcard
      if (child === undefined) {
        return { ok: false, kind: 'structure', reason: `key '${key}' is not in the schema template` }
      }
      const result = validateValue(child, value[key], currentObject[key], path === '' ? key : `${path}.${key}`, notes)
      if (!result.ok) {
        return result
      }
      next[key] = result.value
    }
    if (node.objectMode === 'locked') {
      for (const key of node.children?.keys() ?? []) {
        if (!(key in value) && key in currentObject) {
          return {
            ok: false,
            kind: 'structure',
            reason: `template field '${key}' would be deleted by this write`,
          }
        }
      }
    }
    return { ok: true, value: next, notes }
  }
  if (node.typeLock !== undefined && typeName(value) !== node.typeLock) {
    return { ok: false, kind: 'type-mismatch', reason: `expected ${node.typeLock}, got ${typeName(value)}` }
  }
  if (node.enumValues !== undefined && !node.enumValues.some((allowed) => mvuValuesEqual(allowed, value))) {
    return {
      ok: false,
      kind: 'enum-violation',
      reason: `value ${JSON.stringify(value)} is not one of [${node.enumValues
        .map((entry) => JSON.stringify(entry))
        .join(', ')}]`,
    }
  }
  if (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (node.min !== undefined || node.max !== undefined || node.step !== undefined)
  ) {
    let out = value
    // `$step` caps one write's delta; a first write has no previous number to cap against.
    if (node.step !== undefined && typeof current === 'number' && Number.isFinite(current)) {
      const delta = out - current
      const capped = Math.max(-node.step, Math.min(node.step, delta))
      if (capped !== delta) {
        notes.push(
          `${path}: guard step: delta ${delta > 0 ? '+' : ''}${delta} capped to ${capped > 0 ? '+' : ''}${capped}`
        )
        out = current + capped
      }
    }
    const clamped = clampNumber(out, node.min, node.max)
    if (clamped !== out) {
      notes.push(`${path}: guard clamp: ${out} -> ${clamped}`)
      out = clamped
    }
    return { ok: true, value: out, notes }
  }
  return { ok: true, value, notes }
}

/**
 * Guard one write at a dotted path. `value === undefined` means deletion.
 * `current` is the value before the write (used by `$ro` and `$step`).
 */
export const guardMvuWrite = (
  schema: unknown,
  path: string,
  value: unknown,
  current: unknown
): MvuGuardResult => {
  const segments = path.split('.').filter((segment) => segment !== '')
  if (segments.length === 0) {
    return { ok: true, value }
  }
  if (segments.some((segment) => segment === '$schema' || segment === '$rules')) {
    return {
      ok: false,
      kind: 'readonly',
      reason: 'the $schema/$rules subtree is the declared guard contract and cannot be settled',
    }
  }
  const root = resolveMvuSchema(schema)
  if (root === undefined) {
    return { ok: true, value }
  }
  let cursor: GuardNode | undefined = root
  let parent: GuardNode | undefined
  let roChain = root.ro === true
  let violation: string | undefined
  for (let index = 0; index < segments.length && cursor !== undefined; index += 1) {
    const segment = segments[index]!
    if (cursor.typeLock === 'array') {
      parent = cursor
      if (!/^\d+$/.test(segment)) {
        violation ??= `'${segments.slice(0, index + 1).join('.')}' expects an array index, not '${segment}'`
        cursor = undefined
      } else {
        cursor = cursor.item
      }
    } else if (cursor.objectMode !== undefined) {
      parent = cursor
      const named = cursor.children?.get(segment)
      if (named !== undefined) {
        cursor = named
      } else if (cursor.objectMode === 'wildcard' && cursor.wildcard !== undefined) {
        cursor = cursor.wildcard
      } else if (cursor.objectMode === 'locked') {
        violation ??= `'${segments.slice(0, index + 1).join('.')}' is not in the schema template`
        cursor = undefined
      } else {
        cursor = undefined
      }
    } else {
      if (cursor.typeLock !== undefined && cursor.objectMode === undefined) {
        violation ??= `'${segments.slice(0, index + 1).join('.')}' expects ${cursor.typeLock}, not a nested path`
      }
      parent = cursor
      cursor = undefined
    }
    if (cursor !== undefined && cursor.ro === true) {
      roChain = true
    }
  }
  if (violation !== undefined) {
    return { ok: false, kind: 'structure', reason: violation }
  }
  const lastSegment = segments[segments.length - 1]!
  if (value === undefined) {
    if (roChain) {
      return { ok: false, kind: 'readonly', reason: 'read-only field' }
    }
    if (parent?.objectMode === 'locked' && parent.children?.has(lastSegment)) {
      return { ok: false, kind: 'structure', reason: `template field '${lastSegment}' cannot be deleted` }
    }
    return { ok: true, value: undefined }
  }
  if (roChain && !mvuValuesEqual(value, current)) {
    return { ok: false, kind: 'readonly', reason: 'read-only field' }
  }
  if (cursor === undefined) {
    return { ok: true, value }
  }
  const result = validateValue(cursor, value, current, segments.join('.'), [])
  if (!result.ok) {
    return result
  }
  return {
    ok: true,
    value: result.value,
    ...(result.notes.length > 0 ? { note: result.notes.join('; ') } : {}),
  }
}

/**
 * The schema a patch path is guarded against. MVU patches write inside
 * `stat_data`; a schema that declares `stat_data` is used as-is, and one written
 * as the stat_data template itself is wrapped once so both card styles work.
 */
export const mvuGuardSchemaFor = (
  schema: MvuJsonObject | undefined
): MvuJsonObject | undefined => {
  if (schema === undefined) {
    return undefined
  }
  return Object.hasOwn(schema, 'stat_data') ? schema : { stat_data: schema }
}

/** Read a dotted path from a plain tree. */
export const getMvuTreePath = (tree: MvuJsonObject | undefined, path: string): unknown => {
  let cursor: unknown = tree
  for (const segment of path.split('.')) {
    if (!isMvuPlainObject(cursor)) {
      return undefined
    }
    cursor = cursor[segment]
  }
  return cursor
}
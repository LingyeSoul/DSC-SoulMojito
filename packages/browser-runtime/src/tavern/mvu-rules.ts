/**
 * MVU `$rules` condition engine for the browser runtime.
 *
 * Ported from the upstream DSH-SoulMojito `mvu-rules.ts` observable semantics:
 * cards declare deterministic post-settlement rules under the variables root
 * `$rules`, and the settlement phase runs them after the `$schema` guard pass.
 *
 *     "$rules": [
 *       {
 *         "name": "favor-unlock",
 *         "when": "getvar('stat_data.关系.好感') >= 80",
 *         "then": {
 *           "stat_data.flags.trusted": "true",
 *           "stat_data.mood": "'calm'"
 *         }
 *       }
 *     ]
 *
 * - `when` is an expression evaluated truthy.
 * - `then` maps a dotted path to an expression string or a JSON literal.
 * - Expressions see `vars` (a deep-copied working tree without `$schema` /
 *   `$rules`) and `getvar('<dotted.path>')`.
 * - Determinism: `Math` is a frozen view without `random`, and `Date` / timers
 *   are shadowed with `undefined`; a rule that reaches for them fails that rule
 *   instead of corrupting the settlement.
 * - Evaluation is synchronous (the browser has no `node:vm`); the compiled
 *   function still runs the expression as an expression, never as statements.
 *
 * Cardinality is bounded: 32 rules per card, 16 `then` writes per rule, and 3
 * fixed-point rounds. Shape errors disable all rules with one receipt warning
 * instead of failing the settlement.
 */

import {
  type MvuJsonObject,
  getMvuTreePath,
  guardMvuWrite,
  mvuValuesEqual,
  readMvuSchema,
  stripMvuControl,
} from './mvu-guard.js'

export interface MvuSettlementRule {
  readonly name: string
  readonly when: string
  /** Path → expression string or JSON literal (non-string values are literals). */
  readonly then: Readonly<Record<string, unknown>>
}

export type MvuRulesSource = { readonly rules: readonly MvuSettlementRule[] } | { readonly invalid: string }

export const MVU_RULE_ROUNDS = 3
export const MVU_RULES_LIMIT = 32
export const MVU_RULE_THEN_LIMIT = 16

const isPlainObject = (value: unknown): value is MvuJsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const cardInitial = (card: unknown): MvuJsonObject | undefined => {
  if (!isPlainObject(card)) {
    return undefined
  }
  const data = card['data']
  if (!isPlainObject(data)) {
    return undefined
  }
  const extensions = data['extensions']
  if (!isPlainObject(extensions)) {
    return undefined
  }
  const holder = extensions['agentTavern']
  if (!isPlainObject(holder)) {
    return undefined
  }
  const initial = holder['initialVariables']
  return isPlainObject(initial) ? initial : undefined
}

const treeRules = (tree: unknown): unknown => (isPlainObject(tree) ? tree['$rules'] : undefined)

/** Cards may keep `$rules` under `stat_data`; both roots are accepted. */
const statRules = (tree: unknown): unknown => {
  if (!isPlainObject(tree)) {
    return undefined
  }
  const stat = tree['stat_data']
  return isPlainObject(stat) ? stat['$rules'] : undefined
}

const validateMvuRules = (raw: unknown): MvuSettlementRule[] => {
  if (!Array.isArray(raw)) {
    throw new Error('$rules must be an array of rule objects')
  }
  if (raw.length === 0) {
    return []
  }
  if (raw.length > MVU_RULES_LIMIT) {
    throw new Error(`$rules declares ${raw.length} rules, over the cap of ${MVU_RULES_LIMIT}`)
  }
  return raw.map((entry, index) => {
    if (!isPlainObject(entry)) {
      throw new Error(`rule #${index} is not an object`)
    }
    const name = entry['name']
    const when = entry['when']
    const then = entry['then']
    if (typeof name !== 'string' || name.trim() === '' || name.length > 64) {
      throw new Error(`rule #${index} requires a non-empty name of at most 64 characters`)
    }
    if (typeof when !== 'string' || when.trim() === '') {
      throw new Error(`rule '${name}' requires a non-empty when expression`)
    }
    if (!isPlainObject(then) || Object.keys(then).length === 0) {
      throw new Error(`rule '${name}' requires a non-empty then map`)
    }
    if (Object.keys(then).length > MVU_RULE_THEN_LIMIT) {
      throw new Error(
        `rule '${name}' declares ${Object.keys(then).length} then writes, over the cap of ${MVU_RULE_THEN_LIMIT}`
      )
    }
    for (const [path, value] of Object.entries(then)) {
      if (path.trim() === '') {
        throw new Error(`rule '${name}' has an empty then path`)
      }
      if (typeof value === 'string') {
        if (value.trim() === '') {
          throw new Error(`rule '${name}' has an empty then expression for '${path}'`)
        }
      } else if (
        value === undefined ||
        typeof value === 'function' ||
        typeof value === 'symbol' ||
        typeof value === 'bigint'
      ) {
        throw new Error(`rule '${name}' then value for '${path}' is not a JSON literal`)
      }
    }
    return { name: name.trim(), when, then }
  })
}

/**
 * Rule source (same chain as the schema):
 * 1. baseline variables tree root `$rules`;
 * 2. card `extensions.agentTavern.initialVariables.$rules`;
 * 3. `chat_metadata.initial_variables.$rules`.
 * Empty arrays fall through to the next source; an invalid shape disables the card's rules.
 */
export const readMvuRules = (
  variables: unknown,
  card: unknown,
  initialVariables: unknown
): MvuRulesSource | undefined => {
  const initial = cardInitial(card)
  const candidates = [
    treeRules(variables),
    statRules(variables),
    treeRules(initial),
    statRules(initial),
    treeRules(initialVariables),
    statRules(initialVariables),
  ]
  for (const candidate of candidates) {
    if (candidate === undefined) {
      continue
    }
    try {
      const rules = validateMvuRules(candidate)
      if (rules.length === 0) {
        continue
      }
      return { rules }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { invalid: `$rules: ${message}; all card rules are disabled for this settlement` }
    }
  }
  return undefined
}

const SAFE_MATH_KEYS = [
  'E',
  'LN2',
  'LN10',
  'LOG2E',
  'LOG10E',
  'PI',
  'SQRT1_2',
  'SQRT2',
  'abs',
  'acos',
  'acosh',
  'asin',
  'asinh',
  'atan',
  'atan2',
  'atanh',
  'cbrt',
  'ceil',
  'cos',
  'cosh',
  'exp',
  'expm1',
  'floor',
  'fround',
  'hypot',
  'imul',
  'log',
  'log1p',
  'log2',
  'log10',
  'max',
  'min',
  'pow',
  'round',
  'sign',
  'sin',
  'sinh',
  'sqrt',
  'tan',
  'tanh',
  'trunc',
] as const

const SAFE_MATH: Readonly<Record<string, unknown>> = Object.freeze(
  Object.fromEntries(SAFE_MATH_KEYS.map((key) => [key, (Math as unknown as Record<string, unknown>)[key]]))
)

type RuleExpression = (vars: unknown, getvar: (path: unknown) => unknown, math: unknown) => unknown

const expressionCache = new Map<string, RuleExpression>()

/**
 * Compile one rule expression. Parameter names shadow the globals the expression
 * could reach (`Math`, `Date`, timers); `Math` is the deterministic view.
 */
const compileRuleExpression = (expression: string): RuleExpression => {
  const cached = expressionCache.get(expression)
  if (cached !== undefined) {
    return cached
  }
  let compiled: RuleExpression
  try {
    // The browser counterpart of the upstream sync vm context. The expression
    // stays inside `return (…)`, so injected statements cannot run.
    compiled = new Function(
      'vars',
      'getvar',
      'Math',
      'Date',
      'setTimeout',
      'setInterval',
      'setImmediate',
      'queueMicrotask',
      `return (${expression});`
    ) as RuleExpression
  } catch (error) {
    throw new Error(`the expression could not be compiled: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (expressionCache.size >= 256) {
    expressionCache.clear()
  }
  expressionCache.set(expression, compiled)
  return compiled
}

const evaluateRuleExpression = (expression: string, vars: MvuJsonObject): unknown => {
  const fn = compileRuleExpression(expression)
  const result = fn(
    vars,
    (path: unknown) => (typeof path === 'string' ? getMvuTreePath(vars, path) : undefined),
    SAFE_MATH
  )
  if (typeof result === 'function' || typeof result === 'symbol') {
    throw new Error(`the expression returned a ${typeof result}; only JSON values can be written`)
  }
  return result
}

const cloneJson = (value: unknown): unknown => (value === undefined ? undefined : structuredClone(value))

const setTreePath = (tree: MvuJsonObject, path: string, value: unknown): void => {
  const segments = path.split('.')
  const leaf = segments.pop()!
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

export interface MvuRuleWrite {
  readonly path: string
  readonly value: unknown
  readonly rule: string
  readonly guardNote?: string
}

export interface MvuRuleRunResult {
  readonly failures: readonly string[]
  /** Actual value-changing writes, in application order. */
  readonly writes: readonly MvuRuleWrite[]
  /** Path → `rule:<name>` (plus guard notes), repeated triggers merged in order. */
  readonly notes: Readonly<Record<string, string>>
}

const errorText = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)

/**
 * Run the rules against `tree` in place. Each rule evaluates against the working
 * tree (earlier rules are visible to later ones); a round that produced a real
 * change triggers another round, capped at {@link MVU_RULE_ROUNDS}. Every write
 * passes the `$schema` guard again; a rejected write becomes a failure and the
 * rule keeps going.
 */
export const runMvuRules = (input: {
  readonly rules: readonly MvuSettlementRule[]
  readonly schema: MvuJsonObject | undefined
  readonly tree: MvuJsonObject
}): MvuRuleRunResult => {
  const failures = new Set<string>()
  const writes: MvuRuleWrite[] = []
  const noteParts = new Map<string, string[]>()
  const { rules, schema, tree } = input
  for (let round = 1; round <= MVU_RULE_ROUNDS; round += 1) {
    let progressed = false
    for (const rule of rules) {
      // Rules cannot read the control subtrees; a shared view would also let an
      // expression mutate the working tree outside the guard.
      const env = cloneJson(stripMvuControl(tree)) as MvuJsonObject
      let active = false
      try {
        active = Boolean(evaluateRuleExpression(rule.when, env))
      } catch (error) {
        failures.add(`rule '${rule.name}': when evaluation failed: ${errorText(error)}`)
        continue
      }
      if (!active) {
        continue
      }
      // All `then` values are evaluated before any write: one bad value skips the whole rule.
      const pending: { readonly path: string; readonly value: unknown }[] = []
      let failed = false
      for (const [path, raw] of Object.entries(rule.then)) {
        try {
          const value = typeof raw === 'string' ? evaluateRuleExpression(raw, env) : cloneJson(raw)
          if (value === undefined) {
            throw new Error('the expression evaluated to undefined')
          }
          pending.push({ path, value })
        } catch (error) {
          failures.add(`rule '${rule.name}': then evaluation failed for '${path}': ${errorText(error)}`)
          failed = true
          break
        }
      }
      if (failed) {
        continue
      }
      for (const { path, value } of pending) {
        const segments = path.split('.')
        if (segments.some((segment) => segment === '$schema' || segment === '$rules')) {
          failures.add(
            `${path}: rule '${rule.name}': guard readonly: the $schema/$rules subtrees are card-declared and cannot be settled`
          )
          continue
        }
        const current = getMvuTreePath(tree, path)
        const guarded = schema === undefined ? undefined : guardMvuWrite(schema, path, value, current)
        if (guarded !== undefined && !guarded.ok) {
          failures.add(`${path}: rule '${rule.name}': guard ${guarded.kind}: ${guarded.reason}`)
          continue
        }
        const finalValue = guarded === undefined ? value : guarded.value
        if (mvuValuesEqual(finalValue, current)) {
          continue
        }
        setTreePath(tree, path, cloneJson(finalValue))
        progressed = true
        const note = ['rule:' + rule.name, guarded?.note]
          .filter((part): part is string => part !== undefined)
          .join('; ')
        const parts = noteParts.get(path) ?? []
        if (!parts.includes(note)) {
          parts.push(note)
        }
        noteParts.set(path, parts)
        writes.push({
          path,
          value: cloneJson(finalValue),
          rule: rule.name,
          ...(guarded?.note !== undefined ? { guardNote: guarded.note } : {}),
        })
      }
    }
    if (!progressed) {
      break
    }
    if (round === MVU_RULE_ROUNDS) {
      failures.add(
        `$rules: fixed-point iteration hit the ${MVU_RULE_ROUNDS}-round cap; rules were still producing changes in the last round (narrow the when conditions or reorder the rules)`
      )
    }
  }
  const notes = Object.fromEntries([...noteParts].map(([path, parts]) => [path, parts.join('; ')]))
  return { failures: [...failures], writes, notes }
}

export interface MvuRulePassResult {
  readonly variables: MvuJsonObject
  readonly failures: readonly string[]
  readonly notes: Readonly<Record<string, string>>
}

/**
 * Apply the rule phase to a working variables tree. The rule source is the
 * baseline tree (a patch cannot rewrite the rules it is judged by); a patch that
 * changed `$rules` itself is rolled back and reported.
 */
export const applyMvuRules = (input: {
  readonly before: MvuJsonObject
  readonly after: MvuJsonObject
  readonly card: unknown
  readonly initialVariables: unknown
}): MvuRulePassResult => {
  const variables = structuredClone(input.after)
  const failures: string[] = []
  const source = readMvuRules(input.before, input.card, input.initialVariables)
  if (source === undefined && input.before['$rules'] === undefined && variables['$rules'] === undefined) {
    return { variables, failures, notes: {} }
  }
  if (!mvuValuesEqual(variables['$rules'], input.before['$rules'])) {
    if (input.before['$rules'] !== undefined) {
      variables['$rules'] = structuredClone(input.before['$rules'])
    } else {
      delete variables['$rules']
    }
    failures.push('$rules: guard readonly: the rules subtree is card-declared and cannot be settled')
  }
  if (source === undefined) {
    return { variables, failures, notes: {} }
  }
  if ('invalid' in source) {
    return { variables, failures: [...failures, source.invalid], notes: {} }
  }
  const schema = readMvuSchema(input.before, input.card, input.initialVariables)
  const run = runMvuRules({
    rules: source.rules,
    schema: schema === undefined ? undefined : { ...schema },
    tree: variables,
  })
  return { variables, failures: [...failures, ...run.failures], notes: run.notes }
}

/** Merge guard notes and rule notes per path; the guard note comes first. */
export const mergeMvuRuleNotes = (
  guardNotes: Readonly<Record<string, string>>,
  ruleNotes: Readonly<Record<string, string>>
): Record<string, string> => {
  const merged: Record<string, string> = { ...guardNotes }
  for (const [path, note] of Object.entries(ruleNotes)) {
    merged[path] = merged[path] === undefined ? note : `${merged[path]}; ${note}`
  }
  return merged
}
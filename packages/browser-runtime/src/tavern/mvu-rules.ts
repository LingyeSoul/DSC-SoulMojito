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

type RuleTokenKind = 'number' | 'string' | 'identifier' | 'punctuation' | 'end'

interface RuleToken {
  readonly kind: RuleTokenKind
  readonly value: string | number
}

type RuleNode =
  | { readonly kind: 'literal'; readonly value: unknown }
  | { readonly kind: 'path'; readonly segments: readonly (string | number)[] }
  | { readonly kind: 'getvar'; readonly argument: RuleNode }
  | { readonly kind: 'math'; readonly name: string; readonly args: readonly RuleNode[] }
  | { readonly kind: 'unary'; readonly op: '!' | '-' | '+'; readonly operand: RuleNode }
  | { readonly kind: 'binary'; readonly op: string; readonly left: RuleNode; readonly right: RuleNode }

const UNSAFE_PATH_SEGMENTS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor'])
const BINARY_PRECEDENCE: Readonly<Record<string, number>> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '===': 3,
  '!==': 3,
  '>': 4,
  '>=': 4,
  '<': 4,
  '<=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
}

const assertSafePathSegment = (segment: string): void => {
  if (segment === '' || UNSAFE_PATH_SEGMENTS.has(segment)) {
    throw new Error(`the path segment "${segment}" is not readable from a rule`)
  }
}

const readNumberToken = (source: string, start: number): { readonly value: number; readonly end: number } => {
  let index = start
  while (index < source.length && /[0-9]/.test(source[index]!)) index += 1
  if (source[index] === '.') {
    index += 1
    while (index < source.length && /[0-9]/.test(source[index]!)) index += 1
  }
  if (source[index] === 'e' || source[index] === 'E') {
    index += 1
    if (source[index] === '+' || source[index] === '-') index += 1
    const exponentStart = index
    while (index < source.length && /[0-9]/.test(source[index]!)) index += 1
    if (index === exponentStart) throw new Error(`invalid number exponent at offset ${start}`)
  }
  const value = Number(source.slice(start, index))
  if (!Number.isFinite(value)) throw new Error(`invalid number at offset ${start}`)
  return { value, end: index }
}

const tokenizeRuleExpression = (source: string): readonly RuleToken[] => {
  const tokens: RuleToken[] = []
  let index = 0
  while (index < source.length) {
    const char = source[index]!
    if (/\s/.test(char)) {
      index += 1
      continue
    }
    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(source[index + 1] ?? ''))) {
      const number = readNumberToken(source, index)
      tokens.push({ kind: 'number', value: number.value })
      index = number.end
      continue
    }
    if (char === '"' || char === "'") {
      const quote = char
      index += 1
      let text = ''
      let closed = false
      while (index < source.length) {
        const current = source[index]!
        if (current === '\\') {
          const next = source[index + 1]
          if (next === undefined) throw new Error(`unterminated escape at offset ${index}`)
          text += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next
          index += 2
          continue
        }
        if (current === quote) {
          index += 1
          closed = true
          break
        }
        text += current
        index += 1
      }
      if (!closed) throw new Error(`unterminated string at offset ${index}`)
      tokens.push({ kind: 'string', value: text })
      continue
    }
    if (/[A-Za-z_$]/.test(char)) {
      const start = index
      index += 1
      while (index < source.length && /[A-Za-z0-9_$]/.test(source[index]!)) index += 1
      tokens.push({ kind: 'identifier', value: source.slice(start, index) })
      continue
    }
    const three = source.slice(index, index + 3)
    if (three === '===' || three === '!==') {
      tokens.push({ kind: 'punctuation', value: three })
      index += 3
      continue
    }
    const two = source.slice(index, index + 2)
    if (two === '==' || two === '!=' || two === '>=' || two === '<=' || two === '&&' || two === '||') {
      tokens.push({ kind: 'punctuation', value: two })
      index += 2
      continue
    }
    if ('+-*/%<>!()[].,'.includes(char)) {
      tokens.push({ kind: 'punctuation', value: char })
      index += 1
      continue
    }
    throw new Error(`the character "${char}" at offset ${index} is not allowed in a rule expression`)
  }
  tokens.push({ kind: 'end', value: '' })
  return tokens
}

/** Parse the documented `$rules` expression subset; no statements, calls or globals. */
const parseRuleExpression = (source: string): RuleNode => {
  const tokens = tokenizeRuleExpression(source)
  let index = 0

  const current = (): RuleToken => tokens[index]!
  const take = (): RuleToken => {
    const token = tokens[index]!
    index += 1
    return token
  }
  const isPunctuation = (value: string): boolean =>
    current().kind === 'punctuation' && current().value === value
  const expectPunctuation = (value: string): void => {
    if (!isPunctuation(value)) throw new Error(`expected "${value}" at token ${String(index)}`)
    index += 1
  }

  const parsePath = (): RuleNode => {
    const segments: (string | number)[] = []
    for (;;) {
      if (isPunctuation('.')) {
        index += 1
        const token = take()
        if (token.kind !== 'identifier') throw new Error(`expected a property name after "."`)
        const name = String(token.value)
        assertSafePathSegment(name)
        segments.push(name)
        continue
      }
      if (isPunctuation('[')) {
        index += 1
        const token = take()
        if (token.kind === 'number' && Number.isInteger(token.value) && Number(token.value) >= 0) {
          segments.push(Number(token.value))
        } else if (token.kind === 'string') {
          const name = String(token.value)
          assertSafePathSegment(name)
          segments.push(name)
        } else {
          throw new Error('a path index must be a non-negative integer or a string')
        }
        expectPunctuation(']')
        continue
      }
      break
    }
    return { kind: 'path', segments }
  }

  const parsePrimary = (): RuleNode => {
    const token = take()
    if (token.kind === 'number' || token.kind === 'string') {
      return { kind: 'literal', value: token.value }
    }
    if (token.kind === 'identifier') {
      const name = String(token.value)
      if (name === 'true') return { kind: 'literal', value: true }
      if (name === 'false') return { kind: 'literal', value: false }
      if (name === 'null') return { kind: 'literal', value: null }
      if (name === 'vars') return parsePath()
      if (name === 'getvar') {
        expectPunctuation('(')
        const argument = parseBinary(0)
        expectPunctuation(')')
        return { kind: 'getvar', argument }
      }
      if (name === 'Math') {
        expectPunctuation('.')
        const member = take()
        if (member.kind !== 'identifier') throw new Error('expected a Math member after "Math."')
        const memberName = String(member.value)
        if (!Object.prototype.hasOwnProperty.call(SAFE_MATH, memberName)) {
          throw new Error(`Math.${memberName} is not available to a rule`)
        }
        const entry = SAFE_MATH[memberName]
        if (typeof entry !== 'function') {
          return { kind: 'literal', value: entry }
        }
        expectPunctuation('(')
        const args: RuleNode[] = []
        if (!isPunctuation(')')) {
          args.push(parseBinary(0))
          while (isPunctuation(',')) {
            index += 1
            args.push(parseBinary(0))
          }
        }
        expectPunctuation(')')
        return { kind: 'math', name: memberName, args }
      }
      throw new Error(`the identifier "${name}" is not available to a rule`)
    }
    if (token.kind === 'punctuation' && token.value === '(') {
      const inner = parseBinary(0)
      expectPunctuation(')')
      return inner
    }
    throw new Error(`unexpected token "${String(token.value)}" at token ${String(index - 1)}`)
  }

  const parseUnary = (): RuleNode => {
    const token = current()
    if (token.kind === 'punctuation' && (token.value === '!' || token.value === '-' || token.value === '+')) {
      index += 1
      return { kind: 'unary', op: token.value, operand: parseUnary() }
    }
    return parsePrimary()
  }

  const parseBinary = (minimum: number): RuleNode => {
    let left = parseUnary()
    for (;;) {
      const token = current()
      if (token.kind !== 'punctuation') break
      const precedence = BINARY_PRECEDENCE[String(token.value)]
      if (precedence === undefined || precedence < minimum) break
      index += 1
      const right = parseBinary(precedence + 1)
      left = { kind: 'binary', op: String(token.value), left, right }
    }
    return left
  }

  const node = parseBinary(0)
  if (current().kind !== 'end') {
    throw new Error(`unexpected token "${String(current().value)}" after the expression`)
  }
  return node
}

const expressionCache = new Map<string, RuleNode>()

const compileRuleExpression = (expression: string): RuleNode => {
  const cached = expressionCache.get(expression)
  if (cached !== undefined) {
    return cached
  }
  let parsed: RuleNode
  try {
    parsed = parseRuleExpression(expression)
  } catch (error) {
    throw new Error(
      `the expression could not be parsed: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (expressionCache.size >= 256) {
    expressionCache.clear()
  }
  expressionCache.set(expression, parsed)
  return parsed
}

const scalarRuleValue = (value: unknown): value is string | number | boolean | null =>
  value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

const compareRuleValues = (
  left: string | number | boolean | null,
  right: string | number | boolean | null,
  op: '>' | '>=' | '<' | '<='
): boolean => {
  if (typeof left === 'string' && typeof right === 'string') {
    if (op === '>') return left > right
    if (op === '>=') return left >= right
    if (op === '<') return left < right
    return left <= right
  }
  const a = Number(left)
  const b = Number(right)
  if (op === '>') return a > b
  if (op === '>=') return a >= b
  if (op === '<') return a < b
  return a <= b
}

const evaluateRuleNode = (node: RuleNode, vars: MvuJsonObject): unknown => {
  switch (node.kind) {
    case 'literal':
      return node.value
    case 'path': {
      let cursor: unknown = vars
      for (const segment of node.segments) {
        if (cursor === null || typeof cursor !== 'object') {
          return undefined
        }
        if (typeof segment === 'number') {
          if (!Array.isArray(cursor)) return undefined
          cursor = cursor[segment]
          continue
        }
        assertSafePathSegment(segment)
        if (!Object.prototype.hasOwnProperty.call(cursor, segment)) return undefined
        cursor = (cursor as Record<string, unknown>)[segment]
      }
      return cursor
    }
    case 'getvar':
      return readRuleVariable(vars, evaluateRuleNode(node.argument, vars))
    case 'math': {
      const entry = SAFE_MATH[node.name]
      if (typeof entry !== 'function') {
        return entry
      }
      const args = node.args.map((argument) => evaluateRuleNode(argument, vars))
      return (entry as (...values: unknown[]) => unknown)(...args)
    }
    case 'unary': {
      const value = evaluateRuleNode(node.operand, vars)
      if (node.op === '!') {
        return !value
      }
      if (typeof value !== 'number' && !(typeof value === 'string' && value.trim() !== '')) {
        throw new Error(`unary ${node.op} needs a number`)
      }
      const number = Number(value)
      if (!Number.isFinite(number)) throw new Error(`unary ${node.op} needs a finite number`)
      return node.op === '-' ? -number : number
    }
    case 'binary': {
      if (node.op === '&&') {
        const left = evaluateRuleNode(node.left, vars)
        return left ? evaluateRuleNode(node.right, vars) : left
      }
      if (node.op === '||') {
        const left = evaluateRuleNode(node.left, vars)
        return left ? left : evaluateRuleNode(node.right, vars)
      }
      const left = evaluateRuleNode(node.left, vars)
      const right = evaluateRuleNode(node.right, vars)
      if (!scalarRuleValue(left) || !scalarRuleValue(right)) {
        throw new Error(`operator ${node.op} needs scalar operands`)
      }
      switch (node.op) {
        case '+':
          return typeof left === 'string' || typeof right === 'string'
            ? `${String(left)}${String(right)}`
            : Number(left) + Number(right)
        case '-':
          return Number(left) - Number(right)
        case '*':
          return Number(left) * Number(right)
        case '/':
          return Number(left) / Number(right)
        case '%':
          return Number(left) % Number(right)
        case '==':
          return left === right
        case '!=':
          return left !== right
        case '===':
          return left === right
        case '!==':
          return left !== right
        case '>':
        case '>=':
        case '<':
        case '<=':
          return compareRuleValues(left, right, node.op)
        default:
          throw new Error(`unsupported operator ${node.op}`)
      }
    }
  }
}

const screenRuleValue = (result: unknown): unknown => {
  if (typeof result === 'function' || typeof result === 'symbol' || typeof result === 'bigint') {
    throw new Error(`the expression returned a ${typeof result}; only JSON values can be written`)
  }
  if (typeof result === 'number' && !Number.isFinite(result)) {
    throw new Error('the expression returned a non-finite number')
  }
  return result
}

const readRuleVariable = (vars: MvuJsonObject, rawPath: unknown): unknown => {
  if (typeof rawPath !== 'string' || rawPath === '') {
    throw new Error('getvar needs a non-empty string path')
  }
  for (const segment of rawPath.split('.')) {
    assertSafePathSegment(segment)
  }
  return getMvuTreePath(vars, rawPath)
}

const evaluateRuleExpression = (expression: string, vars: MvuJsonObject): unknown =>
  screenRuleValue(evaluateRuleNode(compileRuleExpression(expression), vars))

type RuleScript = (vars: MvuJsonObject, getvar: (path: unknown) => unknown) => unknown

const scriptCache = new Map<string, RuleScript>()
const SCRIPT_CACHE_MAX = 256

/**
 * Compile an arbitrary JavaScript expression for an opted-in card. This is not
 * a security boundary: the script runs in the runtime worker and can reach
 * worker globals, so the setting stays off until the user trusts the card.
 */
const compileRuleScript = (expression: string): RuleScript => {
  const cached = scriptCache.get(expression)
  if (cached !== undefined) {
    return cached
  }
  let script: RuleScript
  try {
    script = new Function('vars', 'getvar', `"use strict"; return (${expression}\n);`) as RuleScript
  } catch (error) {
    throw new Error(
      `the expression could not be parsed: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (scriptCache.size >= SCRIPT_CACHE_MAX) {
    const oldest = scriptCache.keys().next().value
    if (oldest !== undefined) {
      scriptCache.delete(oldest)
    }
  }
  scriptCache.set(expression, script)
  return script
}

const evaluateRuleScript = (expression: string, vars: MvuJsonObject): unknown => {
  const script = compileRuleScript(expression)
  return screenRuleValue(script(vars, (path: unknown): unknown => readRuleVariable(vars, path)))
}

const evaluateRuleSource = (expression: string, vars: MvuJsonObject, allowScript: boolean): unknown =>
  allowScript ? evaluateRuleScript(expression, vars) : evaluateRuleExpression(expression, vars)

const cloneJson = (value: unknown): unknown => (value === undefined ? undefined : structuredClone(value))

const setTreePath = (tree: MvuJsonObject, path: string, value: unknown): void => {
  const segments = path.split('.')
  const leaf = segments.pop()!
  // Defence in depth: callers screen this first, but a prototype segment here
  // would silently write onto Object.prototype, so it must fail loudly.
  for (const segment of [...segments, leaf]) {
    if (UNSAFE_PATH_SEGMENTS.has(segment)) {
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
  /** Evaluate when/then as arbitrary JS; the caller reads the workspace trust switch. */
  readonly allowScript: boolean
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
        active = Boolean(evaluateRuleSource(rule.when, env, input.allowScript))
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
          const value =
            typeof raw === 'string' ? evaluateRuleSource(raw, env, input.allowScript) : cloneJson(raw)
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
        // A prototype segment would reach Object.prototype instead of the
        // variable tree, so it is screened before the path is even read.
        if (segments.some((segment) => UNSAFE_PATH_SEGMENTS.has(segment))) {
          failures.add(
            `${path}: rule '${rule.name}': guard readonly: a prototype segment cannot be settled`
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
  /** Evaluate when/then as arbitrary JS; the caller reads the workspace trust switch. */
  readonly allowScript: boolean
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
    allowScript: input.allowScript,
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
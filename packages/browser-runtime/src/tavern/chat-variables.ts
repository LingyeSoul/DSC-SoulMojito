/**
 * Chat variables after a script or a prompt ran: which keys changed, and how
 * the stored map looks once those changes are applied. Keys that hold no scalar
 * (arrays, objects written by other tools) are carried along untouched.
 */

import type { VariableMap } from '@dsh-soulmojito/macros'

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** True when two variable maps hold the same keys with the same values. Values are primitives. */
export const sameVariables = (left: VariableMap, right: VariableMap): boolean => {
  const leftKeys = Object.keys(left)
  return (
    leftKeys.length === Object.keys(right).length && leftKeys.every((key) => left[key] === right[key])
  )
}

/**
 * The stored variables once the changes between `before` and `after` are
 * applied: a key the run deleted is dropped, every key it still has takes the
 * new value, and keys outside `before` are kept as they are.
 */
export const withVariableChanges = (
  stored: unknown,
  before: VariableMap,
  after: VariableMap
): Record<string, unknown> => {
  const next: Record<string, unknown> = isRecord(stored) ? { ...stored } : {}
  for (const name of Object.keys(before)) {
    if (!(name in after)) {
      Reflect.deleteProperty(next, name)
    }
  }
  return { ...next, ...after }
}

/**
 * The metadata with the scalar chat variables replaced; an empty scalar map
 * drops `variables` when nothing else remains. Nested trees (`stat_data`,
 * `previous_stat_data`, …) are written by other owners, so the scalar editor
 * carries them along instead of erasing them. A key the editor submits wins.
 */
export const withChatVariables = (
  metadata: Readonly<Record<string, unknown>>,
  variables: Record<string, unknown>
): Record<string, unknown> => {
  const existing = isRecord(metadata['variables']) ? metadata['variables'] : {}
  const merged: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(existing)) {
    if (typeof value === 'object' && value !== null) {
      merged[key] = value
    }
  }
  Object.assign(merged, variables)
  const next: Record<string, unknown> = { ...metadata }
  if (Object.keys(merged).length === 0) {
    Reflect.deleteProperty(next, 'variables')
  } else {
    next['variables'] = merged
  }
  return next
}

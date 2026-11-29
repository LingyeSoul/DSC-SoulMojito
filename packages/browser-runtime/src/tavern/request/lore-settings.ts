/**
 * World info settings as the lore engine takes them, and the scan trigger of a
 * generation mode.
 */

import type { WorldInfoSettings } from '@dsc/contracts'
import type { GenerationTrigger, GlobalSettings } from '@dsh-soulmojito/lore'

/** Why a request is being generated; ST filters lore entries by it through their `triggers` list. */
export type GenerationMode = 'send' | 'regenerate' | 'continue' | 'impersonate'

/** Upper bounds of the count settings, the same ones the DSH settings reader clamps to. */
const MAX_SCAN_DEPTH = 100
const MAX_BUDGET_PERCENT = 100
const MAX_BUDGET_CAP = 1_000_000
const MAX_RECURSION_STEPS = 100
const MAX_MIN_ACTIVATIONS = 100
const MAX_MIN_ACTIVATIONS_DEPTH = 1000

const clampCount = (value: number, max: number): number => Math.max(0, Math.min(max, Math.round(value)))

/**
 * The workspace world info settings, field by field. Count settings arrive as
 * whole non-negative numbers inside their bounds; the flags pass through.
 */
export const toLoreSettings = (settings: WorldInfoSettings): GlobalSettings => ({
  scanDepth: clampCount(settings.scanDepth, MAX_SCAN_DEPTH),
  budgetPercent: clampCount(settings.budgetPercent, MAX_BUDGET_PERCENT),
  budgetCap: clampCount(settings.budgetCap, MAX_BUDGET_CAP),
  maxRecursionSteps: clampCount(settings.maxRecursionSteps, MAX_RECURSION_STEPS),
  minActivations: clampCount(settings.minActivations, MAX_MIN_ACTIVATIONS),
  minActivationsDepthMax: clampCount(settings.minActivationsDepthMax, MAX_MIN_ACTIVATIONS_DEPTH),
  recursive: settings.recursive,
  caseSensitive: settings.caseSensitive,
  matchWholeWords: settings.matchWholeWords,
  useGroupScoring: settings.useGroupScoring,
  includeNames: settings.includeNames,
})

/** The lore scan trigger of a generation mode. */
export const loreTriggerOf = (mode: GenerationMode): GenerationTrigger => {
  switch (mode) {
    case 'regenerate':
      return 'regenerate'
    case 'continue':
      return 'continue'
    case 'impersonate':
      return 'impersonate'
    default:
      return 'normal'
  }
}

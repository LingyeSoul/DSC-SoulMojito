import type { ReasoningEffort } from '@dsc/contracts'
import type { TranslationKey } from '../../i18n/index.js'

/** Display names for the four reasoning levels; the slider and the settings card share them. */
export const REASONING_LABEL: Readonly<Record<ReasoningEffort, TranslationKey>> = {
  off: 'reasoningEffortOff',
  minimal: 'reasoningEffortMinimal',
  low: 'reasoningEffortLow',
  medium: 'reasoningEffortMedium',
  high: 'reasoningEffortHigh',
  xhigh: 'reasoningEffortXhigh',
  max: 'reasoningEffortMax',
}
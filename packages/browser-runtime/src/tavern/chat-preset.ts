/**
 * The preset a chat generates with.
 */

import { DEFAULT_PRESET_NAME } from './default-preset.js'

/** The chat's own preset when it names one, else the workspace selection, else the default preset. */
export const resolveChatPresetName = (metadata: Readonly<Record<string, unknown>>, activePreset: string): string => {
  const pinned = typeof metadata.preset === 'string' ? metadata.preset : ''
  const selected = pinned !== '' ? pinned : activePreset
  return selected === '' ? DEFAULT_PRESET_NAME : selected
}

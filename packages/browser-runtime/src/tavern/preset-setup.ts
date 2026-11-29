/**
 * Ensures the synthetic default preset exists so a fresh workspace always has a
 * prompt order to generate with.
 */

import type { PresetIR } from '@dsh-soulmojito/format'
import { serializePreset } from '@dsh-soulmojito/format'
import { createDefaultPreset, DEFAULT_PRESET_NAME } from './default-preset.js'
import { importPreset, listPresets } from './store.js'
import type { TavernContext } from './store.js'

export const ensurePresetExists = async (
  ctx: TavernContext,
  name: string,
  preset: PresetIR
): Promise<void> => {
  const presets = await listPresets(ctx)
  if (!presets.some((entry) => entry.name === name)) {
    await importPreset(ctx, name, serializePreset(preset))
  }
}

/** Creates the synthetic default preset on a workspace that has none. */
export const ensureDefaultPreset = async (ctx: TavernContext): Promise<void> =>
  ensurePresetExists(ctx, DEFAULT_PRESET_NAME, createDefaultPreset())

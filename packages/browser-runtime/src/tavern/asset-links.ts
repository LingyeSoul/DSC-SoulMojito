/**
 * References that follow a renamed world info file or preset: the pinned lists
 * of the settings file and the links stored in a chat header.
 */

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/** The list with every `from` replaced by `to`, in place; null when it does not hold `from`. */
export const replaceName = (names: readonly string[], from: string, to: string): readonly string[] | null =>
  names.includes(from) ? names.map((name) => (name === from ? to : name)) : null

/**
 * The chat header with the renamed world pinned: the `worlds` list and the
 * single `world` older builds wrote. Null when the chat does not name the world.
 */
export const renamePinnedWorld = (
  metadata: Readonly<Record<string, unknown>>,
  from: string,
  to: string
): Record<string, unknown> | null => {
  const worlds = metadata['worlds']
  const next: Record<string, unknown> = { ...metadata }
  let renamed = false
  if (isStringList(worlds) && worlds.includes(from)) {
    next['worlds'] = worlds.map((world) => (world === from ? to : world))
    renamed = true
  }
  if (metadata['world'] === from) {
    next['world'] = to
    renamed = true
  }
  return renamed ? next : null
}

/** The chat header with the renamed preset selected; null when the chat uses another preset. */
export const renamePreset = (
  metadata: Readonly<Record<string, unknown>>,
  from: string,
  to: string
): Record<string, unknown> | null => (metadata['preset'] === from ? { ...metadata, preset: to } : null)

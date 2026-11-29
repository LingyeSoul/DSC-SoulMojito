/**
 * Card script generations in flight (`script.generate`), keyed by generation id,
 * so that `script.abort` and the `/stop` command can reach them.
 */

const active = new Map<string, AbortController>()

/** Registers a generation about to start; a generation id may only run once at a time. */
export const registerScriptGeneration = (generationId: string): AbortController => {
  if (active.has(generationId)) {
    throw new Error(`Script generation already running: ${generationId}`)
  }
  const controller = new AbortController()
  active.set(generationId, controller)
  return controller
}

export const releaseScriptGeneration = (generationId: string): void => {
  active.delete(generationId)
}

/** Aborts one generation; false when none of that id is running. */
export const abortScriptGeneration = (generationId: string): boolean => {
  const controller = active.get(generationId)
  if (controller === undefined) {
    return false
  }
  controller.abort()
  return true
}

/** Aborts every running script generation and reports how many there were. */
export const abortAllScriptGenerations = (): number => {
  const controllers = [...active.values()]
  for (const controller of controllers) {
    controller.abort()
  }
  return controllers.length
}

/**
 * Generations in flight, keyed by run id. The RPC layer registers a run when it
 * accepts a generation request and releases it when the stream ends, so an abort
 * that arrives at any point reaches the right controller.
 */

const active = new Map<string, AbortController>()

export const registerGeneration = (runId: string): AbortController => {
  const controller = new AbortController()
  active.set(runId, controller)
  return controller
}

export const releaseGeneration = (runId: string): void => {
  active.delete(runId)
}

export const abortGeneration = (runId: string): boolean => {
  const controller = active.get(runId)
  if (controller === undefined) {
    return false
  }
  controller.abort()
  return true
}

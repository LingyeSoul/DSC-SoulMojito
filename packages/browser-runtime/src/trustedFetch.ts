/**
 * The fetch the worker was started with, captured at module evaluation.
 *
 * Preset templates run through `new Function` inside this worker (see
 * `template/runtime.ts`), so imported content can replace `globalThis.fetch`.
 * Every request that carries the API key is sent through this function instead,
 * which a replaced global cannot reach.
 */

type FetchLike = typeof globalThis.fetch

const captured: FetchLike = globalThis.fetch

/**
 * Bound to the global on purpose: a bare `fetch(...)` call has `this` undefined,
 * and browsers reject that with "Illegal invocation". Calling the bound form
 * restores the behaviour of a global call.
 */
export const trustedFetch: FetchLike = captured.bind(globalThis)

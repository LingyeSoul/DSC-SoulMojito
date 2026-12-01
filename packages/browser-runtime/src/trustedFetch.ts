/**
 * The fetch the worker was started with, captured at module evaluation.
 *
 * Opted-in MVU `$rules` scripts still run through `new Function` inside this
 * worker (see `tavern/mvu-rules.ts`), so imported card content can replace
 * `globalThis.fetch` before the next generation. Preset EJS no longer runs
 * here, but the MVU path keeps the same defence. Every request that carries
 * the API key goes through this function instead, which a replaced global
 * cannot reach.
 */

type FetchLike = typeof globalThis.fetch

const captured: FetchLike = globalThis.fetch

/**
 * Bound to the global on purpose: a bare `fetch(...)` call has `this` undefined,
 * and browsers reject that with "Illegal invocation". Calling the bound form
 * restores the behaviour of a global call.
 */
export const trustedFetch: FetchLike = captured.bind(globalThis)

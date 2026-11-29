/**
 * The page's one console outlet. The lint config forbids `console` everywhere
 * else so a warning always carries structured fields instead of a formatted
 * string, and so the runtime's log events and the page's stay distinguishable.
 */
export interface LogFields {
  readonly [key: string]: string | number | boolean | null
}

/** Reports a condition the user should know about but that does not fail an action. */
export const logWarn = (event: string, fields: LogFields): void => {
  // eslint-disable-next-line no-console
  console.warn(`[web] ${event}`, fields)
}

/** Reports a condition that is the user's to act on; `error` is kept as the console's cause. */
export const logError = (event: string, fields: LogFields, error: unknown): void => {
  // eslint-disable-next-line no-console
  console.error(`[web] ${event}`, fields, error)
}

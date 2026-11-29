/** True for a plain record; null and arrays are not records. Fields stay `unknown`. */
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A shallow copy of the record without the keys `drop` accepts. The input is never mutated. */
export const omit = <T>(
  record: Readonly<Record<string, T>>,
  drop: (key: string) => boolean
): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([key]) => !drop(key)))

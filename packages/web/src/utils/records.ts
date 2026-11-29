/** A shallow copy of the record without the keys `drop` accepts. The input is never mutated. */
export const omit = <T>(
  record: Readonly<Record<string, T>>,
  drop: (key: string) => boolean
): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([key]) => !drop(key)))

/** Keys that step forward and backward in a roving-tabindex group. */
export type RovingKeys = {
  readonly next: ReadonlyArray<string>
  readonly previous: ReadonlyArray<string>
}

/** Left and Right only, as in a horizontal tab list. */
export const HORIZONTAL_KEYS: RovingKeys = { next: ['ArrowRight'], previous: ['ArrowLeft'] }
/** All four arrows, as in a radio group. */
export const ALL_ARROW_KEYS: RovingKeys = {
  next: ['ArrowRight', 'ArrowDown'],
  previous: ['ArrowLeft', 'ArrowUp'],
}

/**
 * Index a navigation key moves to; -1 for any other key. The list wraps at both ends.
 */
export const rovingIndex = (
  key: string,
  current: number,
  count: number,
  keys: RovingKeys
): number => {
  if (keys.next.includes(key)) {
    return (current + 1) % count
  }
  if (keys.previous.includes(key)) {
    return (current - 1 + count) % count
  }
  if (key === 'Home') {
    return 0
  }
  if (key === 'End') {
    return count - 1
  }
  return -1
}

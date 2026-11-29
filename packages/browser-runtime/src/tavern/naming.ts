/**
 * Names derived from another name: `base`, or `base 2`, `base 3`, ... once the
 * earlier ones are taken. Used for copies ("<name> copy") and for names that
 * must not collide with an existing file.
 */

/** The first of `base`, `base 2`, `base 3`, ... that `isTaken` rejects. */
export const freeNumberedName = (base: string, isTaken: (candidate: string) => boolean): string => {
  if (!isTaken(base)) {
    return base
  }
  let counter = 2
  while (isTaken(`${base} ${String(counter)}`)) {
    counter += 1
  }
  return `${base} ${String(counter)}`
}

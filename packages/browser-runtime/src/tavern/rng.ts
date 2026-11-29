/**
 * Random numbers for scripts and macros, drawn from the platform crypto source.
 */

/** A uniform number in `[0, 1)`, the shape the macro engine and the STscript interpreter expect. */
export const cryptoRandom = (): number => {
  const buffer = new Uint32Array(1)
  crypto.getRandomValues(buffer)
  return (buffer[0] ?? 0) / 0x1_0000_0000
}

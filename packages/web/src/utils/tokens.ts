/**
 * The shell's one token estimate. Providers count differently and report their
 * own numbers only when a reply finishes, so the context ring and the live
 * generation speed share this rule instead of drifting apart.
 */
const CHARACTERS_PER_TOKEN = 3.5

/** Estimated tokens of a text of `characters` characters. */
export const estimateTokens = (characters: number): number =>
  Math.ceil(characters / CHARACTERS_PER_TOKEN)
